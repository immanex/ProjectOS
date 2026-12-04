BEGIN;

CREATE OR REPLACE FUNCTION public.create_google_gmail_oauth_state(p_workspace_id uuid, p_state_hash text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_workspace_member(p_workspace_id)
     OR p_state_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Google Calendar authorization denied' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  INSERT INTO public.oauth_states(state_hash, user_id, workspace_id, provider, expires_at)
  VALUES (p_state_hash, auth.uid(), p_workspace_id, 'gmail', clock_timestamp() + interval '10 minutes');
  PERFORM private.record_audit_event(p_workspace_id, 'integration.google_gmail.oauth.start', 'integration', NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_google_gmail_oauth_state(p_state_hash text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_workspace_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_state_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Google Calendar authorization state invalid' USING ERRCODE = '42501';
  END IF;
  SELECT workspace_id INTO v_workspace_id FROM public.oauth_states
  WHERE state_hash = p_state_hash AND user_id = auth.uid()
    AND provider = 'gmail' AND consumed_at IS NULL
    AND expires_at > clock_timestamp() FOR UPDATE;
  IF v_workspace_id IS NULL OR NOT private.is_workspace_member(v_workspace_id) THEN
    RAISE EXCEPTION 'Google Calendar authorization state expired' USING ERRCODE = '42501';
  END IF;
  UPDATE public.oauth_states SET consumed_at = clock_timestamp()
    WHERE state_hash = p_state_hash AND consumed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Google Calendar authorization state reused' USING ERRCODE = '42501'; END IF;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.google_gmail.oauth.complete', 'integration', NULL);
  RETURN v_workspace_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.store_google_gmail_connection(
  p_workspace_id uuid, p_provider_account_id text, p_account_name text,
  p_ciphertext bytea, p_nonce bytea, p_authentication_tag bytea,
  p_key_version text, p_expires_at timestamptz
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_owner uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_workspace_member(p_workspace_id)
     OR length(btrim(COALESCE(p_provider_account_id, ''))) NOT BETWEEN 1 AND 200
     OR length(btrim(COALESCE(p_account_name, ''))) NOT BETWEEN 1 AND 200
     OR p_ciphertext IS NULL OR octet_length(p_ciphertext) < 1
     OR p_nonce IS NULL OR octet_length(p_nonce) <> 12
     OR p_authentication_tag IS NULL OR octet_length(p_authentication_tag) <> 16
     OR p_key_version !~ '^v[1-9][0-9]{0,2}$'
     OR p_expires_at IS NULL OR p_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Invalid Google Calendar connection' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  SELECT id, owner_user_id INTO v_id, v_owner FROM public.integration_connections
  WHERE workspace_id = p_workspace_id AND provider = 'gmail'
    AND provider_account_id = btrim(p_provider_account_id) FOR UPDATE;
  IF v_id IS NOT NULL AND v_owner IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Google account already connected by another owner' USING ERRCODE = '42501';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.integration_connections(workspace_id, provider, provider_account_id,
      account_name, status, connected_by, connected_at, updated_at)
    VALUES (p_workspace_id, 'gmail', btrim(p_provider_account_id),
      btrim(p_account_name), 'connected', auth.uid(), clock_timestamp(), clock_timestamp())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.integration_connections SET account_name = btrim(p_account_name),
      status = 'connected', safe_error_code = NULL, connected_by = auth.uid(),
      connected_at = clock_timestamp(), disconnected_at = NULL, updated_at = clock_timestamp()
    WHERE id = v_id;
  END IF;
  INSERT INTO public.integration_credentials(connection_id, ciphertext, nonce,
    authentication_tag, key_version, token_type, expires_at, updated_at)
  VALUES (v_id, p_ciphertext, p_nonce, p_authentication_tag, p_key_version,
    'bearer', p_expires_at, clock_timestamp())
  ON CONFLICT (connection_id) DO UPDATE SET ciphertext = EXCLUDED.ciphertext,
    nonce = EXCLUDED.nonce, authentication_tag = EXCLUDED.authentication_tag,
    key_version = EXCLUDED.key_version, expires_at = EXCLUDED.expires_at,
    updated_at = clock_timestamp();
  PERFORM private.record_audit_event(p_workspace_id, 'integration.google_gmail.connect', 'integration', v_id);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.replace_google_gmail_credentials(
  p_connection_id uuid, p_ciphertext bytea, p_nonce bytea,
  p_authentication_tag bytea, p_key_version text, p_expires_at timestamptz
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_workspace_id uuid;
BEGIN
  SELECT workspace_id INTO v_workspace_id FROM public.integration_connections
  WHERE id = p_connection_id AND provider = 'gmail' AND status = 'connected' FOR UPDATE;
  IF v_workspace_id IS NULL OR p_ciphertext IS NULL OR octet_length(p_ciphertext) < 1
     OR p_nonce IS NULL OR octet_length(p_nonce) <> 12
     OR p_authentication_tag IS NULL OR octet_length(p_authentication_tag) <> 16
     OR p_key_version !~ '^v[1-9][0-9]{0,2}$'
     OR p_expires_at IS NULL OR p_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Google Calendar credential update denied' USING ERRCODE = '42501';
  END IF;
  UPDATE public.integration_credentials SET ciphertext = p_ciphertext,
    nonce = p_nonce, authentication_tag = p_authentication_tag,
    key_version = p_key_version, expires_at = p_expires_at,
    updated_at = clock_timestamp() WHERE connection_id = p_connection_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Google Calendar credential missing' USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.disconnect_google_gmail_connection(p_connection_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_workspace_id uuid; v_owner uuid;
BEGIN
  SELECT workspace_id, owner_user_id INTO v_workspace_id, v_owner
  FROM public.integration_connections WHERE id = p_connection_id
    AND provider = 'gmail' FOR UPDATE;
  IF v_workspace_id IS NULL OR v_owner IS DISTINCT FROM auth.uid()
     OR NOT private.is_workspace_member(v_workspace_id) THEN
    RAISE EXCEPTION 'Google Calendar disconnect denied' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  DELETE FROM public.integration_credentials WHERE connection_id = p_connection_id;
  UPDATE public.integration_connections SET status = 'disconnected',
    disconnected_at = clock_timestamp(), updated_at = clock_timestamp()
  WHERE id = p_connection_id;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.google_gmail.disconnect',
    'integration', p_connection_id);
END;
$$;

REVOKE ALL ON FUNCTION public.create_google_gmail_oauth_state(uuid, text),
  public.consume_google_gmail_oauth_state(text),
  public.store_google_gmail_connection(uuid, text, text, bytea, bytea, bytea, text, timestamptz),
  public.replace_google_gmail_credentials(uuid, bytea, bytea, bytea, text, timestamptz),
  public.disconnect_google_gmail_connection(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_google_gmail_oauth_state(uuid, text),
  public.consume_google_gmail_oauth_state(text),
  public.store_google_gmail_connection(uuid, text, text, bytea, bytea, bytea, text, timestamptz),
  public.disconnect_google_gmail_connection(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.replace_google_gmail_credentials(uuid, bytea, bytea, bytea, text, timestamptz)
  TO service_role;

-- Permit explicit Gmail thread resources in the existing permission-filtered knowledge index.
CREATE OR REPLACE FUNCTION public.begin_knowledge_ingestion(
  p_actor_id uuid,
  p_resource_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_kind text;
  v_status text;
  v_job_id uuid;
BEGIN
  SELECT ir.workspace_id, ir.resource_kind, ir.status
    INTO v_workspace_id, v_kind, v_status
  FROM public.integration_resources ir
  JOIN public.integration_connections ic
    ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
  WHERE ir.id = p_resource_id AND ic.status = 'connected'
  FOR UPDATE OF ir;

  IF p_actor_id IS NULL OR v_workspace_id IS NULL OR v_kind NOT IN ('notion_page','gmail_thread')
     OR v_status <> 'available'
     OR NOT private.user_can_access_integration_resource(p_resource_id, p_actor_id) THEN
    RAISE EXCEPTION 'Resource access is not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT j.id INTO v_job_id FROM public.knowledge_ingestion_jobs j
  WHERE j.resource_id = p_resource_id AND j.status = 'indexing'
  ORDER BY j.started_at DESC LIMIT 1;
  IF v_job_id IS NOT NULL THEN
    RETURN jsonb_build_object('job_id', v_job_id, 'already_running', true);
  END IF;

  INSERT INTO public.knowledge_ingestion_jobs (resource_id, workspace_id, started_by, status)
  VALUES (p_resource_id, v_workspace_id, p_actor_id, 'indexing')
  RETURNING id INTO v_job_id;
  UPDATE public.integration_resources
  SET index_status = 'indexing', safe_index_error_code = NULL, updated_at = clock_timestamp()
  WHERE id = p_resource_id;
  RETURN jsonb_build_object('job_id', v_job_id, 'already_running', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.store_knowledge_document(
  p_actor_id uuid,
  p_job_id uuid,
  p_resource_id uuid,
  p_provider_document_id text,
  p_title text,
  p_canonical_url text,
  p_source_last_edited_at timestamptz,
  p_content_hash text,
  p_chunks jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_job_workspace uuid;
  v_job_actor uuid;
  v_job_status text;
  v_doc_id uuid;
  v_revision_id uuid;
  v_revision integer;
  v_old_hash text;
  v_chunk jsonb;
  v_chunk_id uuid;
  v_ordinal integer := 0;
  v_written integer := 0;
BEGIN
  IF p_actor_id IS NULL OR p_provider_document_id IS NULL
     OR length(btrim(p_provider_document_id)) NOT BETWEEN 1 AND 300
     OR p_title IS NULL OR length(btrim(p_title)) NOT BETWEEN 1 AND 300
     OR p_canonical_url IS NOT NULL AND (p_canonical_url !~ '^https://' OR length(p_canonical_url) > 2048)
     OR p_content_hash IS NULL OR p_content_hash !~ '^[0-9a-f]{64}$'
     OR jsonb_typeof(p_chunks) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_chunks) NOT BETWEEN 0 AND 300
     OR pg_column_size(p_chunks) > 1048576 THEN
    RAISE EXCEPTION 'Invalid knowledge document payload' USING ERRCODE = '22023';
  END IF;

  SELECT ir.workspace_id INTO v_workspace_id
  FROM public.integration_resources ir
  JOIN public.integration_connections ic
    ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
  WHERE ir.id = p_resource_id AND ir.status = 'available' AND ic.status = 'connected'
    AND ir.resource_kind IN ('notion_page','gmail_thread')
    AND ir.provider_resource_id = p_provider_document_id
  FOR UPDATE OF ir;
  IF v_workspace_id IS NULL OR NOT private.user_can_access_integration_resource(p_resource_id, p_actor_id) THEN
    RAISE EXCEPTION 'Resource access is not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT j.workspace_id, j.started_by, j.status
    INTO v_job_workspace, v_job_actor, v_job_status
  FROM public.knowledge_ingestion_jobs j
  WHERE j.id = p_job_id AND j.resource_id = p_resource_id
  FOR UPDATE;
  IF v_job_workspace IS DISTINCT FROM v_workspace_id OR v_job_actor IS DISTINCT FROM p_actor_id
     OR v_job_status IS DISTINCT FROM 'indexing' THEN
    RAISE EXCEPTION 'Knowledge ingestion job is unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT d.id, d.content_revision, d.content_hash
    INTO v_doc_id, v_revision, v_old_hash
  FROM public.knowledge_documents d
  WHERE d.resource_id = p_resource_id AND d.provider_document_id = p_provider_document_id
  FOR UPDATE;

  IF v_doc_id IS NULL THEN
    v_revision := 1;
    INSERT INTO public.knowledge_documents (
      resource_id, workspace_id, provider_document_id, title, canonical_url,
      content_revision, content_hash, source_last_edited_at, indexed_at, updated_at
    ) VALUES (
      p_resource_id, v_workspace_id, p_provider_document_id, btrim(p_title), p_canonical_url,
      v_revision, p_content_hash, p_source_last_edited_at, clock_timestamp(), clock_timestamp()
    ) RETURNING id INTO v_doc_id;
  ELSIF v_old_hash = p_content_hash THEN
    UPDATE public.knowledge_documents SET title = btrim(p_title), canonical_url = p_canonical_url,
      source_last_edited_at = p_source_last_edited_at, indexed_at = clock_timestamp(),
      updated_at = clock_timestamp()
    WHERE id = v_doc_id;
  ELSE
    v_revision := v_revision + 1;
    DELETE FROM public.knowledge_chunks WHERE document_id = v_doc_id;
    UPDATE public.knowledge_documents SET title = btrim(p_title), canonical_url = p_canonical_url,
      content_revision = v_revision, content_hash = p_content_hash,
      source_last_edited_at = p_source_last_edited_at, indexed_at = clock_timestamp(),
      updated_at = clock_timestamp()
    WHERE id = v_doc_id;
  END IF;

  SELECT r.id INTO v_revision_id
  FROM public.knowledge_document_revisions r
  WHERE r.document_id = v_doc_id AND r.revision = v_revision;
  IF v_revision_id IS NULL THEN
    INSERT INTO public.knowledge_document_revisions (
      resource_id, workspace_id, document_id, revision, content_hash,
      source_last_edited_at, indexed_at
    ) VALUES (
      p_resource_id, v_workspace_id, v_doc_id, v_revision, p_content_hash,
      p_source_last_edited_at, clock_timestamp()
    ) RETURNING id INTO v_revision_id;
  END IF;

  IF v_old_hash IS DISTINCT FROM p_content_hash OR v_revision = 1 AND NOT EXISTS (
    SELECT 1 FROM public.knowledge_chunks kc WHERE kc.revision_id = v_revision_id
  ) THEN
    FOR v_chunk IN SELECT value FROM jsonb_array_elements(p_chunks)
    LOOP
      IF jsonb_typeof(v_chunk) IS DISTINCT FROM 'object'
         OR length(btrim(COALESCE(v_chunk ->> 'content', ''))) NOT BETWEEN 1 AND 6000
         OR v_chunk ->> 'ordinal' IS NULL
         OR (v_chunk ->> 'ordinal')::integer <> v_ordinal
         OR v_chunk ->> 'block_id' IS NULL
         OR length(v_chunk ->> 'block_id') > 300
         OR v_chunk ->> 'locator' IS NOT NULL AND length(v_chunk ->> 'locator') > 300 THEN
        RAISE EXCEPTION 'Invalid knowledge chunk' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.knowledge_chunks (
        resource_id, workspace_id, document_id, revision_id, ordinal, content
      ) VALUES (
        p_resource_id, v_workspace_id, v_doc_id, v_revision_id, v_ordinal,
        btrim(v_chunk ->> 'content')
      ) RETURNING id INTO v_chunk_id;
      INSERT INTO public.knowledge_source_references (
        resource_id, workspace_id, document_id, chunk_id,
        provider_document_id, provider_block_id, title, canonical_url, locator
      ) VALUES (
        p_resource_id, v_workspace_id, v_doc_id, v_chunk_id,
        p_provider_document_id, NULLIF(v_chunk ->> 'block_id', ''), btrim(p_title),
        p_canonical_url, NULLIF(v_chunk ->> 'locator', '')
      );
      v_ordinal := v_ordinal + 1;
      v_written := v_written + 1;
    END LOOP;
  ELSE
    SELECT count(*) INTO v_written FROM public.knowledge_chunks kc
    WHERE kc.revision_id = v_revision_id;
  END IF;

  UPDATE public.knowledge_ingestion_jobs SET status = 'completed', documents_seen = 1,
    chunks_written = v_written, completed_at = clock_timestamp(), safe_error_code = NULL
  WHERE id = p_job_id;
  UPDATE public.integration_resources SET index_status = 'indexed',
    last_indexed_at = clock_timestamp(), safe_index_error_code = NULL,
    updated_at = clock_timestamp()
  WHERE id = p_resource_id;
  PERFORM private.record_audit_event(v_workspace_id, 'knowledge.document.indexed', 'integration_resource', p_resource_id,
    jsonb_build_object('revision', v_revision, 'chunks', v_written));
  RETURN jsonb_build_object('document_id', v_doc_id, 'revision', v_revision, 'chunks', v_written);
END;
$$;


COMMIT;

