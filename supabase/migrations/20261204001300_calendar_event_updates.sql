BEGIN;

ALTER TABLE public.external_action_requests
  DROP CONSTRAINT external_action_requests_operation_check,
  ADD CONSTRAINT external_action_requests_operation_check
    CHECK (operation IN ('create_calendar_event', 'update_calendar_event'));

CREATE OR REPLACE FUNCTION public.plan_calendar_update_action(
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
       'event_id', 'expected_etag', 'summary', 'description', 'location',
       'start_iso', 'end_iso', 'reminders_minutes'
     ))
     OR p_input ->> 'event_id' !~ '^[A-Za-z0-9_-]+$'
     OR length(p_input ->> 'event_id') > 300
     OR length(COALESCE(p_input ->> 'expected_etag', '')) NOT BETWEEN 1 AND 200
     OR length(btrim(COALESCE(p_input ->> 'summary', ''))) NOT BETWEEN 1 AND 200
     OR p_input ->> 'start_iso' !~ '^\d{4}-\d\d-\d\dT'
     OR p_input ->> 'end_iso' !~ '^\d{4}-\d\d-\d\dT'
     OR length(COALESCE(p_input ->> 'description', '')) > 5000
     OR length(COALESCE(p_input ->> 'location', '')) > 500
     OR NOT (p_input ? 'reminders_minutes')
     OR jsonb_typeof(p_input -> 'reminders_minutes') NOT IN ('array', 'null')
     OR jsonb_array_length(CASE WHEN jsonb_typeof(p_input -> 'reminders_minutes') = 'array'
       THEN p_input -> 'reminders_minutes' ELSE '[]'::jsonb END) > 5 THEN
    RAISE EXCEPTION 'Invalid or unauthorized calendar update' USING ERRCODE = '42501';
  END IF;
  v_start := (p_input ->> 'start_iso')::timestamptz;
  v_end := (p_input ->> 'end_iso')::timestamptz;
  IF v_start < clock_timestamp() - interval '1 year'
     OR v_start > clock_timestamp() + interval '1 year'
     OR v_end <= v_start OR v_end > v_start + interval '24 hours'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(
       CASE WHEN jsonb_typeof(p_input -> 'reminders_minutes') = 'array'
         THEN p_input -> 'reminders_minutes' ELSE '[]'::jsonb END) AS minutes(value)
       WHERE value !~ '^\d{1,5}$' OR value::integer > 40320) THEN
    RAISE EXCEPTION 'Invalid calendar update values' USING ERRCODE = '22023';
  END IF;
  v_input := jsonb_build_object(
    'event_id', p_input ->> 'event_id', 'expected_etag', p_input ->> 'expected_etag',
    'summary', btrim(p_input ->> 'summary'),
    'description', NULLIF(btrim(COALESCE(p_input ->> 'description', '')), ''),
    'location', NULLIF(btrim(COALESCE(p_input ->> 'location', '')), ''),
    'start_iso', to_char(v_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'end_iso', to_char(v_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'reminders_minutes', p_input -> 'reminders_minutes'
  );
  SELECT * INTO v_existing FROM public.external_action_requests
  WHERE workspace_id = p_workspace_id AND requested_by = auth.uid()
    AND idempotency_key = p_idempotency_key FOR UPDATE;
  IF v_existing.id IS NOT NULL THEN
    IF v_existing.operation <> 'update_calendar_event'
       OR v_existing.resource_id <> p_resource_id
       OR v_existing.project_id IS DISTINCT FROM p_project_id
       OR v_existing.input IS DISTINCT FROM v_input THEN
      RAISE EXCEPTION 'Idempotency key reused for a different update' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('action_id', v_existing.id, 'status', v_existing.status,
      'input', v_existing.input, 'expires_at', v_existing.expires_at);
  END IF;
  PERFORM private.consume_write_rate_limit();
  INSERT INTO public.external_action_requests(workspace_id, project_id, resource_id,
    requested_by, provider, operation, idempotency_key, input, status)
  VALUES (p_workspace_id, p_project_id, p_resource_id, auth.uid(), 'google_calendar',
    'update_calendar_event', p_idempotency_key, v_input, 'pending_confirmation')
  RETURNING id INTO v_id;
  PERFORM private.record_audit_event(p_workspace_id, 'integration.calendar.action.plan_update',
    'external_action', v_id, jsonb_build_object('operation', 'update_calendar_event'));
  RETURN jsonb_build_object('action_id', v_id, 'status', 'pending_confirmation',
    'input', v_input, 'expires_at', clock_timestamp() + interval '10 minutes');
END;
$$;

REVOKE ALL ON FUNCTION public.plan_calendar_update_action(uuid, uuid, uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plan_calendar_update_action(uuid, uuid, uuid, uuid, jsonb)
  TO authenticated;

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
    'input', v_action.input, 'operation', v_action.operation);
END;
$$;


COMMIT;

