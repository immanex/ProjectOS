BEGIN;

CREATE OR REPLACE FUNCTION public.create_google_calendar_oauth_state(p_workspace_id uuid, p_state_hash text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_workspace_member(p_workspace_id)
     OR p_state_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Google Calendar authorization denied' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  INSERT INTO public.oauth_states(state_hash, user_id, workspace_id, provider, expires_at)
  VALUES (p_state_hash, auth.uid(), p_workspace_id, 'google_calendar', clock_timestamp() + interval '10 minutes');
  PERFORM private.record_audit_event(p_workspace_id, 'integration.google_calendar.oauth.start', 'integration', NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_google_calendar_oauth_state(p_state_hash text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_workspace_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_state_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Google Calendar authorization state invalid' USING ERRCODE = '42501';
  END IF;
  SELECT workspace_id INTO v_workspace_id FROM public.oauth_states
  WHERE state_hash = p_state_hash AND user_id = auth.uid()
    AND provider = 'google_calendar' AND consumed_at IS NULL
    AND expires_at > clock_timestamp() FOR UPDATE;
  IF v_workspace_id IS NULL OR NOT private.is_workspace_member(v_workspace_id) THEN
    RAISE EXCEPTION 'Google Calendar authorization state expired' USING ERRCODE = '42501';
  END IF;
  UPDATE public.oauth_states SET consumed_at = clock_timestamp()
    WHERE state_hash = p_state_hash AND consumed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Google Calendar authorization state reused' USING ERRCODE = '42501'; END IF;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.google_calendar.oauth.complete', 'integration', NULL);
  RETURN v_workspace_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.store_google_calendar_connection(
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
  WHERE workspace_id = p_workspace_id AND provider = 'google_calendar'
    AND provider_account_id = btrim(p_provider_account_id) FOR UPDATE;
  IF v_id IS NOT NULL AND v_owner IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Google account already connected by another owner' USING ERRCODE = '42501';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.integration_connections(workspace_id, provider, provider_account_id,
      account_name, status, connected_by, connected_at, updated_at)
    VALUES (p_workspace_id, 'google_calendar', btrim(p_provider_account_id),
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
  PERFORM private.record_audit_event(p_workspace_id, 'integration.google_calendar.connect', 'integration', v_id);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.replace_google_calendar_credentials(
  p_connection_id uuid, p_ciphertext bytea, p_nonce bytea,
  p_authentication_tag bytea, p_key_version text, p_expires_at timestamptz
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_workspace_id uuid;
BEGIN
  SELECT workspace_id INTO v_workspace_id FROM public.integration_connections
  WHERE id = p_connection_id AND provider = 'google_calendar' AND status = 'connected' FOR UPDATE;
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

CREATE OR REPLACE FUNCTION public.disconnect_google_calendar_connection(p_connection_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_workspace_id uuid; v_owner uuid;
BEGIN
  SELECT workspace_id, owner_user_id INTO v_workspace_id, v_owner
  FROM public.integration_connections WHERE id = p_connection_id
    AND provider = 'google_calendar' FOR UPDATE;
  IF v_workspace_id IS NULL OR v_owner IS DISTINCT FROM auth.uid()
     OR NOT private.is_workspace_member(v_workspace_id) THEN
    RAISE EXCEPTION 'Google Calendar disconnect denied' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  DELETE FROM public.integration_credentials WHERE connection_id = p_connection_id;
  UPDATE public.integration_connections SET status = 'disconnected',
    disconnected_at = clock_timestamp(), updated_at = clock_timestamp()
  WHERE id = p_connection_id;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.google_calendar.disconnect',
    'integration', p_connection_id);
END;
$$;

REVOKE ALL ON FUNCTION public.create_google_calendar_oauth_state(uuid, text),
  public.consume_google_calendar_oauth_state(text),
  public.store_google_calendar_connection(uuid, text, text, bytea, bytea, bytea, text, timestamptz),
  public.replace_google_calendar_credentials(uuid, bytea, bytea, bytea, text, timestamptz),
  public.disconnect_google_calendar_connection(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_google_calendar_oauth_state(uuid, text),
  public.consume_google_calendar_oauth_state(text),
  public.store_google_calendar_connection(uuid, text, text, bytea, bytea, bytea, text, timestamptz),
  public.disconnect_google_calendar_connection(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.replace_google_calendar_credentials(uuid, bytea, bytea, bytea, text, timestamptz)
  TO service_role;

COMMIT;
