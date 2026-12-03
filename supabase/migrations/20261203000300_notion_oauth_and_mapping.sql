ALTER TABLE public.integration_connections
  ADD COLUMN account_name text CHECK (account_name IS NULL OR length(account_name) <= 200);

CREATE UNIQUE INDEX integration_connections_provider_account_idx
  ON public.integration_connections (workspace_id, provider, provider_account_id)
  WHERE provider_account_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.create_notion_oauth_state(p_workspace_id uuid, p_state_hash text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.has_workspace_role(p_workspace_id, ARRAY['owner', 'admin'])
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
  WHERE os.state_hash = p_state_hash
    AND os.user_id = auth.uid()
    AND os.provider = 'notion'
    AND os.consumed_at IS NULL
    AND os.expires_at > clock_timestamp()
  FOR UPDATE;
  IF v_workspace_id IS NULL
     OR NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin']) THEN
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
DECLARE v_connection_id uuid;
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.has_workspace_role(p_workspace_id, ARRAY['owner', 'admin'])
     OR length(btrim(COALESCE(p_provider_account_id, ''))) NOT BETWEEN 1 AND 200
     OR p_account_name IS NOT NULL AND length(p_account_name) > 200
     OR p_ciphertext IS NULL OR octet_length(p_ciphertext) < 1
     OR p_nonce IS NULL OR octet_length(p_nonce) <> 12
     OR p_authentication_tag IS NULL OR octet_length(p_authentication_tag) <> 16
     OR p_key_version IS NULL OR p_key_version !~ '^v[1-9][0-9]{0,2}$' THEN
    RAISE EXCEPTION 'Invalid Notion connection details' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  INSERT INTO public.integration_connections (
    workspace_id, provider, provider_account_id, account_name, status,
    connected_by, connected_at, disconnected_at, safe_error_code, updated_at
  ) VALUES (
    p_workspace_id, 'notion', btrim(p_provider_account_id), NULLIF(btrim(p_account_name), ''), 'connected',
    auth.uid(), clock_timestamp(), NULL, NULL, clock_timestamp()
  )
  ON CONFLICT (workspace_id, provider, provider_account_id) WHERE provider_account_id IS NOT NULL
  DO UPDATE SET account_name = EXCLUDED.account_name,
                status = 'connected',
                connected_by = auth.uid(),
                connected_at = clock_timestamp(),
                disconnected_at = NULL,
                safe_error_code = NULL,
                updated_at = clock_timestamp()
  RETURNING id INTO v_connection_id;

  INSERT INTO public.integration_credentials (
    connection_id, ciphertext, nonce, authentication_tag, key_version,
    token_type, expires_at, updated_at
  ) VALUES (
    v_connection_id, p_ciphertext, p_nonce, p_authentication_tag, p_key_version,
    'bearer', p_expires_at, clock_timestamp()
  )
  ON CONFLICT (connection_id) DO UPDATE SET
    ciphertext = EXCLUDED.ciphertext,
    nonce = EXCLUDED.nonce,
    authentication_tag = EXCLUDED.authentication_tag,
    key_version = EXCLUDED.key_version,
    token_type = EXCLUDED.token_type,
    expires_at = EXCLUDED.expires_at,
    updated_at = clock_timestamp();
  PERFORM private.record_audit_event(p_workspace_id, 'integration.notion.connect', 'integration', v_connection_id);
  RETURN v_connection_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_notion_credentials(
  p_connection_id uuid,
  p_ciphertext bytea,
  p_nonce bytea,
  p_authentication_tag bytea,
  p_key_version text,
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid;
BEGIN
  SELECT ic.workspace_id INTO v_workspace_id
  FROM public.integration_connections ic
  WHERE ic.id = p_connection_id AND ic.provider = 'notion' AND ic.status = 'connected';
  IF v_workspace_id IS NULL
     OR NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin'])
     OR p_ciphertext IS NULL OR octet_length(p_ciphertext) < 1
     OR p_nonce IS NULL OR octet_length(p_nonce) <> 12
     OR p_authentication_tag IS NULL OR octet_length(p_authentication_tag) <> 16
     OR p_key_version IS NULL OR p_key_version !~ '^v[1-9][0-9]{0,2}$' THEN
    RAISE EXCEPTION 'Not authorized to update this Notion connection' USING ERRCODE = '42501';
  END IF;
  UPDATE public.integration_credentials SET
    ciphertext = p_ciphertext,
    nonce = p_nonce,
    authentication_tag = p_authentication_tag,
    key_version = p_key_version,
    expires_at = p_expires_at,
    updated_at = clock_timestamp()
  WHERE connection_id = p_connection_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Notion credentials unavailable' USING ERRCODE = 'P0002'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_notion_mapping(
  p_project_id uuid,
  p_connection_id uuid,
  p_data_source_id text,
  p_field_mapping jsonb
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_connection_workspace_id uuid;
  v_mapping_id uuid;
BEGIN
  SELECT pr.workspace_id INTO v_workspace_id
  FROM public.projects pr
  WHERE pr.id = p_project_id AND pr.status = 'active';
  SELECT ic.workspace_id INTO v_connection_workspace_id
  FROM public.integration_connections ic
  WHERE ic.id = p_connection_id AND ic.provider = 'notion' AND ic.status = 'connected';
  IF v_workspace_id IS NULL
     OR v_workspace_id IS DISTINCT FROM v_connection_workspace_id
     OR NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin'])
     OR NOT private.can_access_project(p_project_id)
     OR length(btrim(COALESCE(p_data_source_id, ''))) NOT BETWEEN 1 AND 200
     OR jsonb_typeof(p_field_mapping) IS DISTINCT FROM 'object'
     OR jsonb_object_length(p_field_mapping) NOT BETWEEN 1 AND 6
     OR (SELECT count(DISTINCT entry.value) FROM jsonb_each_text(p_field_mapping) entry) <> jsonb_object_length(p_field_mapping)
     OR NULLIF(btrim(p_field_mapping ->> 'title'), '') IS NULL
     OR EXISTS (
       SELECT 1 FROM jsonb_each(p_field_mapping) entry
       WHERE entry.key NOT IN ('title', 'description', 'status', 'priority', 'deadline', 'sync_marker')
          OR jsonb_typeof(entry.value) IS DISTINCT FROM 'string'
          OR length(btrim(entry.value #>> '{}')) NOT BETWEEN 1 AND 200
     ) THEN
    RAISE EXCEPTION 'Invalid or unauthorized Notion project mapping' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  INSERT INTO public.project_integrations (
    project_id, workspace_id, connection_id, external_source_id, field_mapping,
    status, safe_error_code, updated_at
  ) VALUES (
    p_project_id, v_workspace_id, p_connection_id, btrim(p_data_source_id), p_field_mapping,
    'connected', NULL, clock_timestamp()
  )
  ON CONFLICT (connection_id, project_id, external_source_id) DO UPDATE SET
    field_mapping = EXCLUDED.field_mapping,
    status = 'connected',
    safe_error_code = NULL,
    updated_at = clock_timestamp()
  RETURNING id INTO v_mapping_id;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.notion.map', 'project_integration', v_mapping_id);
  RETURN v_mapping_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.disconnect_notion_connection(p_connection_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid; v_mapping_id uuid;
BEGIN
  SELECT ic.workspace_id INTO v_workspace_id
  FROM public.integration_connections ic
  WHERE ic.id = p_connection_id AND ic.provider = 'notion'
  FOR UPDATE;
  IF v_workspace_id IS NULL OR NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'Not authorized to disconnect this Notion connection' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  FOR v_mapping_id IN
    SELECT pi.id FROM public.project_integrations pi
    WHERE pi.connection_id = p_connection_id
  LOOP
    PERFORM pg_catalog.set_config('projectos.notion_sync', 'on', true);
    PERFORM pg_catalog.set_config('projectos.notion_sync_mapping', v_mapping_id::text, true);
    PERFORM pg_catalog.set_config('projectos.notion_sync_actor', auth.uid()::text, true);
    UPDATE public.tasks SET sync_status = 'disconnected'
    WHERE project_integration_id = v_mapping_id AND is_external = true AND deleted_at IS NULL;
  END LOOP;
  PERFORM pg_catalog.set_config('projectos.notion_sync', 'off', true);
  DELETE FROM public.integration_credentials WHERE connection_id = p_connection_id;
  UPDATE public.integration_connections SET
    status = 'disconnected', disconnected_at = clock_timestamp(), safe_error_code = NULL, updated_at = clock_timestamp()
  WHERE id = p_connection_id;
  UPDATE public.project_integrations SET
    status = 'disconnected', safe_error_code = 'disconnected', updated_at = clock_timestamp()
  WHERE connection_id = p_connection_id;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.notion.disconnect', 'integration', p_connection_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_notion_connection_error(p_connection_id uuid, p_safe_error_code text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid; v_mapping_id uuid;
BEGIN
  SELECT ic.workspace_id INTO v_workspace_id FROM public.integration_connections ic
  WHERE ic.id = p_connection_id AND ic.provider = 'notion' AND ic.status = 'connected';
  IF v_workspace_id IS NULL OR NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin'])
     OR p_safe_error_code NOT IN ('provider_access_revoked', 'reauthentication_required') THEN
    RAISE EXCEPTION 'Not authorized to update this Notion connection' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  FOR v_mapping_id IN SELECT pi.id FROM public.project_integrations pi
    WHERE pi.connection_id = p_connection_id AND pi.status = 'connected'
  LOOP
    PERFORM pg_catalog.set_config('projectos.notion_sync', 'on', true);
    PERFORM pg_catalog.set_config('projectos.notion_sync_mapping', v_mapping_id::text, true);
    PERFORM pg_catalog.set_config('projectos.notion_sync_actor', auth.uid()::text, true);
    UPDATE public.tasks SET sync_status = 'failed'
    WHERE project_integration_id = v_mapping_id AND is_external = true AND deleted_at IS NULL;
  END LOOP;
  PERFORM pg_catalog.set_config('projectos.notion_sync', 'off', true);
  UPDATE public.project_integrations SET status = 'error', safe_error_code = p_safe_error_code,
    updated_at = clock_timestamp() WHERE connection_id = p_connection_id;
  UPDATE public.integration_connections SET status = 'error', safe_error_code = p_safe_error_code,
    updated_at = clock_timestamp() WHERE id = p_connection_id;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.notion.error', 'integration', p_connection_id);
END;
$$;

REVOKE ALL ON FUNCTION public.create_notion_oauth_state(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_notion_oauth_state(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.consume_notion_oauth_state(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_notion_oauth_state(text) TO authenticated;
REVOKE ALL ON FUNCTION public.store_notion_connection(uuid, text, text, bytea, bytea, bytea, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_notion_connection(uuid, text, text, bytea, bytea, bytea, text, timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.update_notion_credentials(uuid, bytea, bytea, bytea, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_notion_credentials(uuid, bytea, bytea, bytea, text, timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.save_notion_mapping(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_notion_mapping(uuid, uuid, text, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.disconnect_notion_connection(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.disconnect_notion_connection(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.mark_notion_connection_error(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_notion_connection_error(uuid, text) TO authenticated;
