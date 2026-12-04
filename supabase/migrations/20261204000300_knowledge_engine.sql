BEGIN;

-- OAuth now creates personal connections for any workspace member. A member may
-- refresh only their own personal connection; shared connections remain admin
-- managed. Existing connections are never transferred on a provider-account
-- upsert.
CREATE OR REPLACE FUNCTION public.create_notion_oauth_state(p_workspace_id uuid, p_state_hash text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.is_workspace_member(p_workspace_id)
     OR p_state_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Not authorized to start Notion authorization' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  INSERT INTO public.oauth_states (state_hash, user_id, workspace_id, provider, expires_at)
  VALUES (p_state_hash, auth.uid(), p_workspace_id, 'notion', clock_timestamp() + interval '10 minutes');
  PERFORM private.record_audit_event(p_workspace_id, 'integration.notion.oauth.start', 'integration', NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_notion_oauth_state(p_state_hash text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_state_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid Notion authorization state' USING ERRCODE = '42501';
  END IF;
  SELECT os.workspace_id INTO v_workspace_id
  FROM public.oauth_states os
  WHERE os.state_hash = p_state_hash AND os.user_id = auth.uid()
    AND os.provider = 'notion' AND os.consumed_at IS NULL
    AND os.expires_at > clock_timestamp()
  FOR UPDATE;
  IF v_workspace_id IS NULL OR NOT private.is_workspace_member(v_workspace_id) THEN
    RAISE EXCEPTION 'Invalid or expired Notion authorization state' USING ERRCODE = '42501';
  END IF;
  UPDATE public.oauth_states SET consumed_at = clock_timestamp()
  WHERE state_hash = p_state_hash AND consumed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Notion authorization state already used' USING ERRCODE = '42501'; END IF;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.notion.oauth.complete', 'integration', NULL);
  RETURN v_workspace_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.store_notion_connection(
  p_workspace_id uuid,
  p_provider_account_id text,
  p_account_name text,
  p_ciphertext bytea,
  p_nonce bytea,
  p_authentication_tag bytea,
  p_key_version text,
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_connection_id uuid;
  v_owner_user_id uuid;
  v_scope text;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_workspace_member(p_workspace_id)
     OR length(btrim(COALESCE(p_provider_account_id, ''))) NOT BETWEEN 1 AND 200
     OR p_account_name IS NOT NULL AND length(p_account_name) > 200
     OR p_ciphertext IS NULL OR octet_length(p_ciphertext) < 1
     OR p_nonce IS NULL OR octet_length(p_nonce) <> 12
     OR p_authentication_tag IS NULL OR octet_length(p_authentication_tag) <> 16
     OR p_key_version IS NULL OR p_key_version !~ '^v[1-9][0-9]{0,2}$' THEN
    RAISE EXCEPTION 'Invalid Notion connection details' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();

  SELECT ic.id, ic.owner_user_id, ic.connection_scope
  INTO v_connection_id, v_owner_user_id, v_scope
  FROM public.integration_connections ic
  WHERE ic.workspace_id = p_workspace_id AND ic.provider = 'notion'
    AND ic.provider_account_id = btrim(p_provider_account_id)
  FOR UPDATE;

  IF v_connection_id IS NOT NULL THEN
    IF (v_scope = 'personal' AND v_owner_user_id IS DISTINCT FROM auth.uid())
       OR (v_scope = 'shared'
           AND NOT private.has_workspace_role(p_workspace_id, ARRAY['owner', 'admin'])) THEN
      RAISE EXCEPTION 'This Notion account is already connected by another owner'
        USING ERRCODE = '42501';
    END IF;
    UPDATE public.integration_connections SET
      account_name = NULLIF(btrim(p_account_name), ''), status = 'connected',
      connected_by = auth.uid(), connected_at = clock_timestamp(), disconnected_at = NULL,
      safe_error_code = NULL, updated_at = clock_timestamp()
    WHERE id = v_connection_id;
  ELSE
    INSERT INTO public.integration_connections (
      workspace_id, provider, provider_account_id, account_name, status,
      connected_by, connected_at, disconnected_at, safe_error_code, updated_at
    ) VALUES (
      p_workspace_id, 'notion', btrim(p_provider_account_id), NULLIF(btrim(p_account_name), ''),
      'connected', auth.uid(), clock_timestamp(), NULL, NULL, clock_timestamp()
    ) RETURNING id INTO v_connection_id;
  END IF;

  INSERT INTO public.integration_credentials (
    connection_id, ciphertext, nonce, authentication_tag, key_version,
    token_type, expires_at, updated_at
  ) VALUES (
    v_connection_id, p_ciphertext, p_nonce, p_authentication_tag, p_key_version,
    'bearer', p_expires_at, clock_timestamp()
  )
  ON CONFLICT (connection_id) DO UPDATE SET
    ciphertext = EXCLUDED.ciphertext, nonce = EXCLUDED.nonce,
    authentication_tag = EXCLUDED.authentication_tag, key_version = EXCLUDED.key_version,
    token_type = EXCLUDED.token_type, expires_at = EXCLUDED.expires_at,
    updated_at = clock_timestamp();

  PERFORM private.record_audit_event(p_workspace_id, 'integration.notion.connect', 'integration', v_connection_id);
  RETURN v_connection_id;
END;
$$;

-- Disconnecting an account must make every legacy import unreadable, discard
-- its external snapshots, and cancel queued write-back requests. The current
-- caller is preferred when they are an administrator; otherwise a workspace
-- administrator is used only as the actor for this trusted cleanup routine.
CREATE OR REPLACE FUNCTION private.revoke_notion_task_cache(
  p_connection_id uuid,
  p_preferred_actor_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_mapping_id uuid;
  v_workspace_id uuid;
  v_actor_id uuid;
BEGIN
  SELECT ic.workspace_id INTO v_workspace_id
  FROM public.integration_connections ic
  WHERE ic.id = p_connection_id AND ic.provider = 'notion';
  IF v_workspace_id IS NULL THEN RETURN; END IF;

  FOR v_mapping_id IN
    SELECT pi.id FROM public.project_integrations pi
    WHERE pi.connection_id = p_connection_id AND pi.workspace_id = v_workspace_id
  LOOP
    SELECT wm.user_id INTO v_actor_id
    FROM public.workspace_members wm
    WHERE wm.workspace_id = v_workspace_id AND wm.role IN ('owner', 'admin')
    ORDER BY (wm.user_id = p_preferred_actor_id) DESC,
      CASE wm.role WHEN 'owner' THEN 0 ELSE 1 END
    LIMIT 1;
    IF v_actor_id IS NULL THEN CONTINUE; END IF;

    PERFORM pg_catalog.set_config('projectos.notion_sync', 'on', true);
    PERFORM pg_catalog.set_config('projectos.notion_sync_mapping', v_mapping_id::text, true);
    PERFORM pg_catalog.set_config('projectos.notion_sync_actor', v_actor_id::text, true);
    UPDATE public.tasks SET sync_status = 'disconnected',
      last_synced_snapshot = NULL, remote_conflict_snapshot = NULL
    WHERE project_integration_id = v_mapping_id AND is_external = true;
    DELETE FROM public.integration_sync_operations
    WHERE project_integration_id = v_mapping_id;
  END LOOP;

  PERFORM pg_catalog.set_config('projectos.notion_sync', 'off', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.disconnect_notion_connection(p_connection_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_owner_user_id uuid;
  v_scope text;
BEGIN
  SELECT ic.workspace_id, ic.owner_user_id, ic.connection_scope
    INTO v_workspace_id, v_owner_user_id, v_scope
  FROM public.integration_connections ic
  WHERE ic.id = p_connection_id AND ic.provider = 'notion'
  FOR UPDATE;
  IF v_workspace_id IS NULL OR NOT private.is_workspace_member(v_workspace_id)
     OR (v_scope = 'personal' AND v_owner_user_id IS DISTINCT FROM auth.uid())
     OR (v_scope = 'shared' AND NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin'])) THEN
    RAISE EXCEPTION 'Not authorized to disconnect this Notion connection' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  -- Preserve imported task rows for possible reconnection, but stop exposing
  -- them, erase external snapshots, and cancel any queued remote writes.
  PERFORM private.revoke_notion_task_cache(p_connection_id, auth.uid());
  UPDATE public.project_integrations SET status = 'disconnected',
    safe_error_code = 'disconnected', updated_at = clock_timestamp()
  WHERE connection_id = p_connection_id;
  DELETE FROM public.integration_credentials WHERE connection_id = p_connection_id;
  UPDATE public.integration_connections SET
    status = 'disconnected', disconnected_at = clock_timestamp(), safe_error_code = NULL,
    updated_at = clock_timestamp()
  WHERE id = p_connection_id;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.notion.disconnect', 'integration', p_connection_id);
END;
$$;

-- Shared connection administrators can discover resource metadata and grant
-- access, but content authorization always checks the individual grant.
CREATE OR REPLACE FUNCTION private.user_can_access_integration_resource(
  p_resource_id uuid,
  p_user_id uuid
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.integration_resources ir
    JOIN public.integration_connections ic
      ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
    JOIN public.workspace_members wm
      ON wm.workspace_id = ir.workspace_id AND wm.user_id = p_user_id
    WHERE ir.id = p_resource_id AND ir.status = 'available' AND ic.status = 'connected'
      AND (
        (ic.connection_scope = 'personal' AND ic.owner_user_id = p_user_id)
        OR EXISTS (
          SELECT 1 FROM public.integration_resource_grants rg
          WHERE rg.resource_id = ir.id AND rg.workspace_id = ir.workspace_id
            AND (
              (rg.audience = 'workspace')
              OR (rg.audience = 'project' AND EXISTS (
                SELECT 1 FROM public.projects pr
                JOIN public.workspace_members pmem
                  ON pmem.workspace_id = pr.workspace_id AND pmem.user_id = p_user_id
                WHERE pr.id = rg.project_id AND pr.workspace_id = ir.workspace_id
                  AND pr.status = 'active'
                  AND (pr.visibility = 'workspace-visible' OR EXISTS (
                    SELECT 1 FROM public.project_members pm
                    WHERE pm.project_id = pr.id AND pm.user_id = p_user_id
                  ))
              ))
            )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.authorize_integration_resource(p_resource_id uuid)
RETURNS TABLE (
  id uuid,
  workspace_id uuid,
  connection_id uuid,
  resource_kind text,
  provider_resource_id text,
  status text,
  display_name text,
  canonical_url text,
  index_status text,
  last_indexed_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ir.id, ir.workspace_id, ir.connection_id, ir.resource_kind,
    ir.provider_resource_id, ir.status, ir.display_name, ir.canonical_url,
    ir.index_status, ir.last_indexed_at
  FROM public.integration_resources ir
  WHERE ir.id = p_resource_id
    AND private.user_can_access_integration_resource(ir.id, auth.uid())
$$;

CREATE OR REPLACE FUNCTION public.ai_knowledge_resource_ids(
  p_workspace_id uuid,
  p_project_id uuid DEFAULT NULL
)
RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_workspace_member(p_workspace_id) THEN RETURN; END IF;
  IF p_project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project_id AND pr.workspace_id = p_workspace_id
      AND pr.status = 'active' AND private.can_access_project(pr.id)
  ) THEN RETURN; END IF;

  RETURN QUERY
  SELECT ir.id
  FROM public.integration_resources ir
  JOIN public.integration_connections ic ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
  WHERE ir.workspace_id = p_workspace_id AND ir.status = 'available' AND ic.status = 'connected'
    AND private.user_can_access_integration_resource(ir.id, auth.uid())
    AND (
      (ic.connection_scope = 'personal' AND ic.owner_user_id = auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.integration_resource_grants rg
        WHERE rg.resource_id = ir.id
          AND (rg.audience = 'workspace'
            OR p_project_id IS NOT NULL AND rg.audience = 'project' AND rg.project_id = p_project_id
            OR p_project_id IS NULL AND rg.audience = 'project')
      )
    )
  ORDER BY ir.updated_at DESC
  LIMIT 500;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_ai_workspace_rate_limit(p_workspace_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_window timestamptz := date_trunc('hour', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_workspace_member(p_workspace_id)
     OR EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = p_workspace_id AND w.assistant_disabled) THEN
    RETURN false;
  END IF;
  INSERT INTO private.ai_rate_limits (workspace_id, user_id, window_start, request_count)
  VALUES (p_workspace_id, auth.uid(), v_window, 1)
  ON CONFLICT (workspace_id, user_id, window_start) DO UPDATE
    SET request_count = private.ai_rate_limits.request_count + 1
    WHERE private.ai_rate_limits.request_count < 20
  RETURNING request_count INTO v_count;
  RETURN FOUND;
END;
$$;

CREATE TABLE public.knowledge_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  provider_document_id text NOT NULL CHECK (length(btrim(provider_document_id)) BETWEEN 1 AND 300),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  canonical_url text CHECK (canonical_url IS NULL OR (canonical_url ~ '^https://' AND length(canonical_url) <= 2048)),
  content_revision integer NOT NULL DEFAULT 0 CHECK (content_revision >= 0),
  content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  source_last_edited_at timestamptz,
  indexed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (id, resource_id, workspace_id),
  UNIQUE (resource_id, provider_document_id),
  FOREIGN KEY (resource_id, workspace_id)
    REFERENCES public.integration_resources (id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX knowledge_documents_resource_idx
  ON public.knowledge_documents (resource_id, updated_at DESC);

CREATE TABLE public.knowledge_document_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  source_last_edited_at timestamptz,
  indexed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (id, resource_id, workspace_id),
  UNIQUE (document_id, revision),
  FOREIGN KEY (document_id, resource_id, workspace_id)
    REFERENCES public.knowledge_documents (id, resource_id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (resource_id, workspace_id)
    REFERENCES public.integration_resources (id, workspace_id) ON DELETE CASCADE
);

CREATE TABLE public.knowledge_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  content text NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 6000),
  search_vector tsvector GENERATED ALWAYS AS
    (to_tsvector('english'::regconfig, content)) STORED,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (id, resource_id, workspace_id),
  UNIQUE (revision_id, ordinal),
  FOREIGN KEY (document_id, resource_id, workspace_id)
    REFERENCES public.knowledge_documents (id, resource_id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (revision_id, resource_id, workspace_id)
    REFERENCES public.knowledge_document_revisions (id, resource_id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (resource_id, workspace_id)
    REFERENCES public.integration_resources (id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX knowledge_chunks_search_idx ON public.knowledge_chunks USING gin(search_vector);
CREATE INDEX knowledge_chunks_resource_idx ON public.knowledge_chunks (resource_id, document_id);

CREATE TABLE public.knowledge_source_references (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  chunk_id uuid NOT NULL,
  provider_document_id text NOT NULL CHECK (length(btrim(provider_document_id)) BETWEEN 1 AND 300),
  provider_block_id text CHECK (provider_block_id IS NULL OR length(provider_block_id) <= 300),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  canonical_url text CHECK (canonical_url IS NULL OR (canonical_url ~ '^https://' AND length(canonical_url) <= 2048)),
  locator text CHECK (locator IS NULL OR length(locator) <= 300),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (chunk_id),
  FOREIGN KEY (document_id, resource_id, workspace_id)
    REFERENCES public.knowledge_documents (id, resource_id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (chunk_id, resource_id, workspace_id)
    REFERENCES public.knowledge_chunks (id, resource_id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (resource_id, workspace_id)
    REFERENCES public.integration_resources (id, workspace_id) ON DELETE CASCADE
);

CREATE TABLE public.knowledge_ingestion_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  started_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('indexing', 'completed', 'failed', 'revoked')),
  safe_error_code text CHECK (safe_error_code IS NULL OR length(safe_error_code) <= 80),
  documents_seen integer NOT NULL DEFAULT 0 CHECK (documents_seen BETWEEN 0 AND 1),
  chunks_written integer NOT NULL DEFAULT 0 CHECK (chunks_written >= 0),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  FOREIGN KEY (resource_id, workspace_id)
    REFERENCES public.integration_resources (id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX knowledge_ingestion_jobs_resource_idx
  ON public.knowledge_ingestion_jobs (resource_id, started_at DESC);
CREATE UNIQUE INDEX knowledge_ingestion_jobs_one_active_idx
  ON public.knowledge_ingestion_jobs (resource_id) WHERE status = 'indexing';

CREATE OR REPLACE FUNCTION public.search_knowledge_chunks(
  p_workspace_id uuid,
  p_project_id uuid,
  p_query text,
  p_limit integer DEFAULT 30
)
RETURNS TABLE (
  id uuid,
  document_id uuid,
  content text,
  created_at timestamptz,
  relevance real
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_query tsquery;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_workspace_member(p_workspace_id)
     OR p_query IS NULL OR length(btrim(p_query)) NOT BETWEEN 1 AND 4000 THEN
    RETURN;
  END IF;
  IF p_project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project_id AND pr.workspace_id = p_workspace_id
      AND pr.status = 'active' AND private.can_access_project(pr.id)
  ) THEN
    RETURN;
  END IF;

  v_query := pg_catalog.websearch_to_tsquery('english', btrim(p_query));
  RETURN QUERY
  SELECT kc.id, kc.document_id, kc.content, kc.created_at,
    pg_catalog.ts_rank_cd(kc.search_vector, v_query) AS relevance
  FROM public.knowledge_chunks kc
  JOIN public.integration_resources ir
    ON ir.id = kc.resource_id AND ir.workspace_id = kc.workspace_id
  JOIN public.integration_connections ic
    ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
  WHERE kc.workspace_id = p_workspace_id
    AND ir.status = 'available' AND ic.status = 'connected'
    AND kc.search_vector @@ v_query
    AND private.user_can_access_integration_resource(ir.id, auth.uid())
    AND (
      (ic.connection_scope = 'personal' AND ic.owner_user_id = auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.integration_resource_grants rg
        WHERE rg.resource_id = ir.id
          AND (rg.audience = 'workspace'
            OR p_project_id IS NOT NULL AND rg.audience = 'project' AND rg.project_id = p_project_id
            OR p_project_id IS NULL AND rg.audience = 'project')
      )
    )
  ORDER BY relevance DESC, kc.created_at DESC, kc.id
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 50);
END;
$$;

ALTER TABLE public.knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_document_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_source_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_ingestion_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY knowledge_documents_select ON public.knowledge_documents FOR SELECT TO authenticated
  USING (private.can_access_integration_resource(resource_id));
CREATE POLICY knowledge_document_revisions_select ON public.knowledge_document_revisions FOR SELECT TO authenticated
  USING (private.can_access_integration_resource(resource_id));
CREATE POLICY knowledge_chunks_select ON public.knowledge_chunks FOR SELECT TO authenticated
  USING (private.can_access_integration_resource(resource_id));
CREATE POLICY knowledge_source_references_select ON public.knowledge_source_references FOR SELECT TO authenticated
  USING (private.can_access_integration_resource(resource_id));
CREATE POLICY knowledge_ingestion_jobs_select ON public.knowledge_ingestion_jobs FOR SELECT TO authenticated
  USING (private.can_access_integration_resource(resource_id));

REVOKE ALL ON public.knowledge_documents, public.knowledge_document_revisions,
  public.knowledge_chunks, public.knowledge_source_references,
  public.knowledge_ingestion_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.knowledge_documents, public.knowledge_document_revisions,
  public.knowledge_chunks, public.knowledge_source_references,
  public.knowledge_ingestion_jobs TO authenticated;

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

  IF p_actor_id IS NULL OR v_workspace_id IS NULL OR v_kind <> 'notion_page'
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
    AND ir.resource_kind = 'notion_page'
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

CREATE OR REPLACE FUNCTION public.fail_knowledge_ingestion(
  p_actor_id uuid,
  p_job_id uuid,
  p_safe_error_code text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_resource_id uuid;
BEGIN
  IF p_actor_id IS NULL OR p_safe_error_code IS NULL OR length(p_safe_error_code) > 80 THEN
    RAISE EXCEPTION 'Invalid ingestion failure' USING ERRCODE = '22023';
  END IF;
  UPDATE public.knowledge_ingestion_jobs SET status = 'failed',
    safe_error_code = p_safe_error_code, completed_at = clock_timestamp()
  WHERE id = p_job_id AND started_by = p_actor_id AND status = 'indexing'
  RETURNING resource_id INTO v_resource_id;
  IF v_resource_id IS NULL THEN RETURN; END IF;
  UPDATE public.integration_resources SET index_status = 'failed',
    safe_index_error_code = p_safe_error_code, updated_at = clock_timestamp()
  WHERE id = v_resource_id AND status = 'available';
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_integration_resource_provider(
  p_resource_id uuid,
  p_safe_error_code text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid;
BEGIN
  IF p_safe_error_code NOT IN ('provider_permission_denied', 'provider_resource_missing') THEN
    RAISE EXCEPTION 'Invalid provider revocation reason' USING ERRCODE = '22023';
  END IF;
  SELECT ir.workspace_id INTO v_workspace_id
  FROM public.integration_resources ir
  WHERE ir.id = p_resource_id
  FOR UPDATE;
  IF v_workspace_id IS NULL THEN RETURN; END IF;
  UPDATE public.integration_resources SET status = 'revoked', updated_at = clock_timestamp()
  WHERE id = p_resource_id AND status <> 'revoked';
  DELETE FROM public.integration_resource_grants WHERE resource_id = p_resource_id;
  PERFORM private.record_audit_event(
    v_workspace_id, 'integration.resource.provider_revoked', 'integration_resource', p_resource_id,
    jsonb_build_object('reason', p_safe_error_code)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_notion_connection_unavailable(
  p_connection_id uuid,
  p_safe_error_code text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid;
BEGIN
  IF p_safe_error_code NOT IN ('provider_access_revoked', 'reauthentication_required') THEN
    RAISE EXCEPTION 'Invalid provider connection status' USING ERRCODE = '22023';
  END IF;
  SELECT ic.workspace_id INTO v_workspace_id
  FROM public.integration_connections ic
  WHERE ic.id = p_connection_id AND ic.provider = 'notion' AND ic.status = 'connected'
  FOR UPDATE;
  IF v_workspace_id IS NULL THEN RETURN; END IF;
  PERFORM private.revoke_notion_task_cache(p_connection_id, NULL);
  UPDATE public.project_integrations SET status = 'disconnected', safe_error_code = p_safe_error_code,
    updated_at = clock_timestamp() WHERE connection_id = p_connection_id;
  DELETE FROM public.integration_credentials WHERE connection_id = p_connection_id;
  UPDATE public.integration_connections SET status = 'error', safe_error_code = p_safe_error_code,
    updated_at = clock_timestamp() WHERE id = p_connection_id;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.notion.provider_revoked', 'integration', p_connection_id);
END;
$$;

CREATE OR REPLACE FUNCTION private.external_task_connection_is_available(p_mapping_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.project_integrations pi
    JOIN public.integration_connections ic ON ic.id = pi.connection_id
    WHERE pi.id = p_mapping_id AND pi.status = 'connected' AND ic.status = 'connected'
  );
$$;

DROP POLICY tasks_select ON public.tasks;
CREATE POLICY tasks_select ON public.tasks FOR SELECT TO authenticated
  USING (
    private.can_access_project(project_id) AND deleted_at IS NULL
    AND (NOT is_external OR private.external_task_connection_is_available(project_integration_id))
  );

CREATE OR REPLACE FUNCTION private.purge_knowledge_on_resource_revoke()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IN ('revoked', 'deleted') AND NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE public.knowledge_ingestion_jobs SET status = 'revoked',
      safe_error_code = 'resource_revoked', completed_at = clock_timestamp()
    WHERE resource_id = NEW.id AND status = 'indexing';
    DELETE FROM public.knowledge_documents WHERE resource_id = NEW.id;
    UPDATE public.integration_resources SET index_status = 'revoked',
      safe_index_error_code = 'resource_revoked', updated_at = clock_timestamp()
    WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER integration_resources_purge_knowledge
  AFTER UPDATE OF status ON public.integration_resources
  FOR EACH ROW EXECUTE FUNCTION private.purge_knowledge_on_resource_revoke();

CREATE OR REPLACE FUNCTION private.revoke_connection_knowledge_resources()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'connected' THEN
    UPDATE public.integration_resources SET status = 'revoked', updated_at = clock_timestamp()
    WHERE connection_id = NEW.id AND status = 'available';
    DELETE FROM public.integration_resource_grants rg
    USING public.integration_resources ir
    WHERE rg.resource_id = ir.id AND ir.connection_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER integration_connections_revoke_knowledge
  AFTER UPDATE OF status ON public.integration_connections
  FOR EACH ROW EXECUTE FUNCTION private.revoke_connection_knowledge_resources();

CREATE OR REPLACE FUNCTION private.purge_unshared_knowledge_resource()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.integration_resource_grants rg WHERE rg.resource_id = OLD.resource_id
  ) AND EXISTS (
    SELECT 1 FROM public.integration_resources ir
    JOIN public.integration_connections ic ON ic.id = ir.connection_id
    WHERE ir.id = OLD.resource_id AND ic.connection_scope = 'shared'
  ) THEN
    UPDATE public.knowledge_ingestion_jobs SET status = 'revoked',
      safe_error_code = 'resource_access_revoked', completed_at = clock_timestamp()
    WHERE resource_id = OLD.resource_id AND status = 'indexing';
    DELETE FROM public.knowledge_documents WHERE resource_id = OLD.resource_id;
    UPDATE public.integration_resources SET index_status = 'not_indexed',
      last_indexed_at = NULL, safe_index_error_code = 'resource_access_revoked',
      updated_at = clock_timestamp()
    WHERE id = OLD.resource_id AND status = 'available';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER integration_resource_grants_purge_knowledge
  AFTER DELETE ON public.integration_resource_grants
  FOR EACH ROW EXECUTE FUNCTION private.purge_unshared_knowledge_resource();

REVOKE ALL ON FUNCTION private.user_can_access_integration_resource(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.revoke_notion_task_cache(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.authorize_integration_resource(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.authorize_integration_resource(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.ai_knowledge_resource_ids(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_knowledge_resource_ids(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.search_knowledge_chunks(uuid, uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_knowledge_chunks(uuid, uuid, text, integer) TO authenticated;
REVOKE ALL ON FUNCTION public.consume_ai_workspace_rate_limit(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_ai_workspace_rate_limit(uuid) TO authenticated;
REVOKE ALL ON FUNCTION private.purge_knowledge_on_resource_revoke() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.revoke_connection_knowledge_resources() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.purge_unshared_knowledge_resource() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.external_task_connection_is_available(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.external_task_connection_is_available(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.begin_knowledge_ingestion(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.store_knowledge_document(uuid, uuid, uuid, text, text, text, timestamptz, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_knowledge_ingestion(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_integration_resource_provider(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_notion_connection_unavailable(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_knowledge_ingestion(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.store_knowledge_document(uuid, uuid, uuid, text, text, text, timestamptz, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_knowledge_ingestion(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_integration_resource_provider(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_notion_connection_unavailable(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.create_notion_oauth_state(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_notion_oauth_state(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.consume_notion_oauth_state(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_notion_oauth_state(text) TO authenticated;
REVOKE ALL ON FUNCTION public.store_notion_connection(uuid, text, text, bytea, bytea, bytea, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.store_notion_connection(uuid, text, text, bytea, bytea, bytea, text, timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.disconnect_notion_connection(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disconnect_notion_connection(uuid) TO authenticated;

COMMIT;
