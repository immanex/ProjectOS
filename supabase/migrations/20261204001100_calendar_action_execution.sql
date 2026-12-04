BEGIN;

CREATE TABLE public.external_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id uuid,
  resource_id uuid NOT NULL,
  requested_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider = 'google_calendar'),
  operation text NOT NULL CHECK (operation = 'create_calendar_event'),
  idempotency_key uuid NOT NULL,
  input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object' AND pg_column_size(input) <= 32768),
  status text NOT NULL CHECK (status IN ('pending_confirmation', 'confirmed', 'executing',
    'succeeded', 'failed', 'reconciliation_required')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 3),
  result jsonb CHECK (result IS NULL OR jsonb_typeof(result) = 'object' AND pg_column_size(result) <= 8192),
  safe_error_code text CHECK (safe_error_code IS NULL OR length(safe_error_code) <= 80),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '10 minutes'),
  confirmed_at timestamptz,
  completed_at timestamptz,
  UNIQUE (workspace_id, requested_by, idempotency_key),
  FOREIGN KEY (project_id, workspace_id) REFERENCES public.projects(id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (resource_id, workspace_id) REFERENCES public.integration_resources(id, workspace_id)
    ON DELETE CASCADE
);
CREATE INDEX external_action_history_idx ON public.external_action_requests(workspace_id, requested_by, created_at DESC);

ALTER TABLE public.external_action_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY external_action_history_read ON public.external_action_requests
  FOR SELECT TO authenticated USING (
    requested_by = auth.uid() AND private.is_workspace_member(workspace_id)
    AND (project_id IS NULL OR private.can_access_project(project_id))
  );
REVOKE ALL ON public.external_action_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.external_action_requests TO authenticated;

CREATE OR REPLACE FUNCTION private.can_write_calendar_resource(
  p_resource_id uuid, p_workspace_id uuid, p_project_id uuid
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.integration_resources ir
    JOIN public.integration_connections ic ON ic.id = ir.connection_id
      AND ic.workspace_id = ir.workspace_id
    WHERE ir.id = p_resource_id AND ir.workspace_id = p_workspace_id
      AND ir.resource_kind = 'google_calendar' AND ir.status = 'available'
      AND ic.provider = 'google_calendar' AND ic.status = 'connected'
      AND ic.owner_user_id = auth.uid()
      AND ir.schema_snapshot ->> 'access_role' IN ('owner', 'writer')
      AND private.user_can_access_integration_resource(ir.id, auth.uid())
      AND (p_project_id IS NULL OR EXISTS (
        SELECT 1 FROM public.projects pr WHERE pr.id = p_project_id
          AND pr.workspace_id = p_workspace_id AND pr.status = 'active'
          AND private.can_access_project(pr.id)
      ))
      AND (ic.connection_scope = 'personal' OR EXISTS (
        SELECT 1 FROM public.integration_resource_grants rg WHERE rg.resource_id = ir.id
          AND (rg.audience = 'workspace' OR p_project_id IS NOT NULL
            AND rg.audience = 'project' AND rg.project_id = p_project_id)
      ))
  );
$$;

CREATE OR REPLACE FUNCTION public.list_writable_google_calendars(
  p_workspace_id uuid, p_project_id uuid DEFAULT NULL
)
RETURNS TABLE(id uuid, display_name text, connection_id uuid,
  provider_resource_id text, is_primary boolean, time_zone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ir.id, ir.display_name, ir.connection_id, ir.provider_resource_id,
    COALESCE((ir.schema_snapshot ->> 'primary')::boolean, false),
    ir.schema_snapshot ->> 'time_zone'
  FROM public.integration_resources ir
  WHERE ir.workspace_id = p_workspace_id AND ir.resource_kind = 'google_calendar'
    AND private.can_write_calendar_resource(ir.id, p_workspace_id, p_project_id)
  ORDER BY COALESCE((ir.schema_snapshot ->> 'primary')::boolean, false) DESC,
    ir.display_name, ir.id
  LIMIT 100;
$$;

CREATE OR REPLACE FUNCTION public.plan_calendar_event_action(
  p_workspace_id uuid, p_project_id uuid, p_resource_id uuid,
  p_idempotency_key uuid, p_input jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_start timestamptz; v_end timestamptz; v_input jsonb;
  v_existing public.external_action_requests%ROWTYPE; v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_idempotency_key IS NULL
     OR NOT private.can_write_calendar_resource(p_resource_id, p_workspace_id, p_project_id)
     OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR pg_column_size(p_input) > 32768
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(
       CASE WHEN jsonb_typeof(p_input) = 'object' THEN p_input ELSE '{}'::jsonb END
     ) AS keys(name) WHERE name NOT IN (
       'summary', 'description', 'location', 'start_iso', 'end_iso',
       'attendees', 'reminders_minutes', 'create_meet'
     ))
     OR length(btrim(COALESCE(p_input ->> 'summary', ''))) NOT BETWEEN 1 AND 200
     OR p_input ->> 'start_iso' !~ '^\d{4}-\d\d-\d\dT'
     OR p_input ->> 'end_iso' !~ '^\d{4}-\d\d-\d\dT'
     OR length(COALESCE(p_input ->> 'description', '')) > 5000
     OR length(COALESCE(p_input ->> 'location', '')) > 500
     OR (p_input ? 'attendees' AND (
       jsonb_typeof(p_input -> 'attendees') <> 'array'
       OR jsonb_array_length(p_input -> 'attendees') > 20
     ))
     OR (p_input ? 'reminders_minutes' AND (
       jsonb_typeof(p_input -> 'reminders_minutes') <> 'array'
       OR jsonb_array_length(p_input -> 'reminders_minutes') > 5
     ))
     OR (p_input ? 'create_meet' AND jsonb_typeof(p_input -> 'create_meet') <> 'boolean') THEN
    RAISE EXCEPTION 'Invalid or unauthorized calendar event plan' USING ERRCODE = '42501';
  END IF;
  v_start := (p_input ->> 'start_iso')::timestamptz;
  v_end := (p_input ->> 'end_iso')::timestamptz;
  IF v_start < clock_timestamp() - interval '5 minutes'
     OR v_start > clock_timestamp() + interval '1 year'
     OR v_end <= v_start OR v_end > v_start + interval '24 hours'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(p_input -> 'attendees', '[]'::jsonb)) AS email(value)
       WHERE length(value) > 254 OR value !~* '^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$')
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(p_input -> 'reminders_minutes', '[]'::jsonb)) AS minutes(value)
       WHERE value !~ '^\d{1,5}$' OR value::integer > 40320) THEN
    RAISE EXCEPTION 'Invalid calendar event time or participants' USING ERRCODE = '22023';
  END IF;
  v_input := jsonb_build_object(
    'summary', btrim(p_input ->> 'summary'),
    'description', NULLIF(btrim(COALESCE(p_input ->> 'description', '')), ''),
    'location', NULLIF(btrim(COALESCE(p_input ->> 'location', '')), ''),
    'start_iso', to_char(v_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'end_iso', to_char(v_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'attendees', COALESCE(p_input -> 'attendees', '[]'::jsonb),
    'reminders_minutes', COALESCE(p_input -> 'reminders_minutes', '[]'::jsonb),
    'create_meet', COALESCE((p_input ->> 'create_meet')::boolean, false)
  );
  SELECT * INTO v_existing FROM public.external_action_requests
  WHERE workspace_id = p_workspace_id AND requested_by = auth.uid()
    AND idempotency_key = p_idempotency_key FOR UPDATE;
  IF v_existing.id IS NOT NULL THEN
    IF v_existing.resource_id <> p_resource_id OR v_existing.project_id IS DISTINCT FROM p_project_id
       OR v_existing.input IS DISTINCT FROM v_input THEN
      RAISE EXCEPTION 'Idempotency key reused for a different event' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('action_id', v_existing.id, 'status', v_existing.status,
      'input', v_existing.input, 'expires_at', v_existing.expires_at);
  END IF;
  PERFORM private.consume_write_rate_limit();
  INSERT INTO public.external_action_requests(workspace_id, project_id, resource_id,
    requested_by, provider, operation, idempotency_key, input, status)
  VALUES (p_workspace_id, p_project_id, p_resource_id, auth.uid(), 'google_calendar',
    'create_calendar_event', p_idempotency_key, v_input, 'pending_confirmation')
  RETURNING id INTO v_id;
  PERFORM private.record_audit_event(p_workspace_id, 'integration.calendar.action.plan',
    'external_action', v_id, jsonb_build_object('operation', 'create_calendar_event'));
  RETURN jsonb_build_object('action_id', v_id, 'status', 'pending_confirmation',
    'input', v_input, 'expires_at', clock_timestamp() + interval '10 minutes');
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_calendar_event_action(p_action_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_action public.external_action_requests%ROWTYPE;
BEGIN
  SELECT * INTO v_action FROM public.external_action_requests WHERE id = p_action_id FOR UPDATE;
  IF v_action.id IS NULL OR v_action.requested_by IS DISTINCT FROM auth.uid()
     OR NOT private.can_write_calendar_resource(v_action.resource_id, v_action.workspace_id, v_action.project_id)
     OR v_action.status <> 'pending_confirmation' OR v_action.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Calendar action cannot be confirmed' USING ERRCODE = '42501';
  END IF;
  UPDATE public.external_action_requests SET status = 'confirmed',
    confirmed_at = clock_timestamp() WHERE id = p_action_id;
  PERFORM private.record_audit_event(v_action.workspace_id, 'integration.calendar.action.confirm',
    'external_action', p_action_id);
  RETURN jsonb_build_object('action_id', p_action_id, 'status', 'confirmed');
END;
$$;

CREATE OR REPLACE FUNCTION public.begin_calendar_event_action(p_action_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_action public.external_action_requests%ROWTYPE; v_resource record;
BEGIN
  SELECT * INTO v_action FROM public.external_action_requests WHERE id = p_action_id FOR UPDATE;
  IF v_action.id IS NULL OR v_action.requested_by IS DISTINCT FROM auth.uid()
     OR v_action.status <> 'confirmed' OR v_action.attempt_count <> 0
     OR v_action.expires_at <= clock_timestamp()
     OR NOT private.can_write_calendar_resource(v_action.resource_id, v_action.workspace_id, v_action.project_id) THEN
    RAISE EXCEPTION 'Calendar action cannot be executed' USING ERRCODE = '42501';
  END IF;
  SELECT ir.connection_id, ir.provider_resource_id INTO v_resource
  FROM public.integration_resources ir WHERE ir.id = v_action.resource_id FOR UPDATE;
  UPDATE public.external_action_requests SET status = 'executing', attempt_count = 1
    WHERE id = p_action_id;
  PERFORM private.record_audit_event(v_action.workspace_id, 'integration.calendar.action.execute',
    'external_action', p_action_id);
  RETURN jsonb_build_object('action_id', p_action_id, 'workspace_id', v_action.workspace_id,
    'project_id', v_action.project_id, 'resource_id', v_action.resource_id,
    'connection_id', v_resource.connection_id, 'calendar_id', v_resource.provider_resource_id,
    'input', v_action.input);
END;
$$;

CREATE OR REPLACE FUNCTION public.recheck_calendar_event_action(p_action_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.external_action_requests ar
    WHERE ar.id = p_action_id AND ar.requested_by = auth.uid()
      AND ar.status = 'executing'
      AND private.can_write_calendar_resource(ar.resource_id, ar.workspace_id, ar.project_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.complete_calendar_event_action(
  p_action_id uuid, p_event_id text, p_event_url text, p_meet_url text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_workspace_id uuid;
BEGIN
  SELECT workspace_id INTO v_workspace_id FROM public.external_action_requests
  WHERE id = p_action_id AND status IN ('executing', 'reconciliation_required') FOR UPDATE;
  IF v_workspace_id IS NULL OR length(btrim(COALESCE(p_event_id, ''))) NOT BETWEEN 1 AND 300
     OR p_event_url IS NOT NULL AND (p_event_url !~ '^https://' OR length(p_event_url) > 2048)
     OR p_meet_url IS NOT NULL AND (p_meet_url !~ '^https://' OR length(p_meet_url) > 2048) THEN
    RAISE EXCEPTION 'Invalid calendar action result' USING ERRCODE = '42501';
  END IF;
  UPDATE public.external_action_requests SET status = 'succeeded',
    result = jsonb_build_object('event_id', p_event_id, 'event_url', p_event_url,
      'meet_url', p_meet_url), completed_at = clock_timestamp(), safe_error_code = NULL
  WHERE id = p_action_id;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.calendar.action.succeeded',
    'external_action', p_action_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.fail_calendar_event_action(
  p_action_id uuid, p_safe_error_code text, p_uncertain boolean
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_workspace_id uuid;
BEGIN
  SELECT workspace_id INTO v_workspace_id FROM public.external_action_requests
  WHERE id = p_action_id AND status = 'executing' FOR UPDATE;
  IF v_workspace_id IS NULL OR p_safe_error_code IS NULL
     OR p_safe_error_code !~ '^[a-z][a-z0-9_]{0,79}$' THEN
    RAISE EXCEPTION 'Invalid calendar action failure' USING ERRCODE = '42501';
  END IF;
  UPDATE public.external_action_requests SET
    status = CASE WHEN p_uncertain THEN 'reconciliation_required' ELSE 'failed' END,
    safe_error_code = p_safe_error_code, completed_at = clock_timestamp()
  WHERE id = p_action_id;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.calendar.action.failed',
    'external_action', p_action_id, jsonb_build_object('uncertain', p_uncertain,
      'reason', p_safe_error_code));
END;
$$;

REVOKE ALL ON FUNCTION private.can_write_calendar_resource(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.can_write_calendar_resource(uuid, uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.list_writable_google_calendars(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_writable_google_calendars(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.plan_calendar_event_action(uuid, uuid, uuid, uuid, jsonb),
  public.confirm_calendar_event_action(uuid), public.begin_calendar_event_action(uuid),
  public.recheck_calendar_event_action(uuid),
  public.complete_calendar_event_action(uuid, text, text, text),
  public.fail_calendar_event_action(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plan_calendar_event_action(uuid, uuid, uuid, uuid, jsonb),
  public.confirm_calendar_event_action(uuid), public.begin_calendar_event_action(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.recheck_calendar_event_action(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_calendar_event_action(uuid, text, text, text),
  public.fail_calendar_event_action(uuid, text, boolean) TO service_role;

COMMIT;
