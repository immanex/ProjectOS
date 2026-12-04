BEGIN;

CREATE TABLE public.integration_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  project_integration_id uuid NOT NULL,
  requested_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  operation text NOT NULL CHECK (operation = 'create_task'),
  idempotency_key uuid NOT NULL,
  input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object' AND pg_column_size(input) <= 32768),
  status text NOT NULL CHECK (status IN (
    'pending_confirmation', 'confirmed', 'executing', 'succeeded', 'failed', 'reconciliation_required'
  )),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  provider_page_id text CHECK (provider_page_id IS NULL OR length(provider_page_id) <= 300),
  provider_page_url text CHECK (provider_page_url IS NULL OR (provider_page_url ~ '^https://' AND length(provider_page_url) <= 2048)),
  safe_error_code text CHECK (safe_error_code IS NULL OR length(safe_error_code) <= 80),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '10 minutes'),
  confirmed_at timestamptz,
  completed_at timestamptz,
  UNIQUE (workspace_id, requested_by, idempotency_key),
  FOREIGN KEY (project_id, workspace_id)
    REFERENCES public.projects (id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (project_integration_id, project_id)
    REFERENCES public.project_integrations (id, project_id) ON DELETE CASCADE
);
CREATE INDEX integration_action_history_idx
  ON public.integration_action_requests (project_id, created_at DESC);
CREATE INDEX integration_action_pending_idx
  ON public.integration_action_requests (expires_at)
  WHERE status IN ('pending_confirmation', 'confirmed', 'executing', 'reconciliation_required');

ALTER TABLE public.integration_action_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY integration_action_history_select ON public.integration_action_requests FOR SELECT TO authenticated
  USING (
    private.is_workspace_member(workspace_id)
    AND private.can_access_project(project_id)
    AND (requested_by = auth.uid() OR private.has_workspace_role(workspace_id, ARRAY['owner', 'admin']))
  );
REVOKE ALL ON public.integration_action_requests FROM anon, authenticated;
GRANT SELECT ON public.integration_action_requests TO authenticated;

CREATE OR REPLACE FUNCTION public.plan_notion_task_action(
  p_workspace_id uuid,
  p_project_id uuid,
  p_project_integration_id uuid,
  p_idempotency_key uuid,
  p_input jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_mapping record;
  v_input jsonb;
  v_action_id uuid;
  v_existing public.integration_action_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR p_idempotency_key IS NULL
     OR jsonb_typeof(p_input) IS DISTINCT FROM 'object'
     OR pg_column_size(p_input) > 32768
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(
       CASE WHEN jsonb_typeof(p_input) = 'object' THEN p_input ELSE '{}'::jsonb END
     ) AS keys(name)
       WHERE name NOT IN ('title', 'description', 'status', 'priority', 'deadline'))
     OR jsonb_typeof(p_input -> 'title') IS DISTINCT FROM 'string'
     OR length(btrim(p_input ->> 'title')) NOT BETWEEN 1 AND 150
     OR (p_input ? 'description' AND jsonb_typeof(p_input -> 'description') NOT IN ('string', 'null'))
     OR length(COALESCE(p_input ->> 'description', '')) > 10000
     OR (p_input ? 'status' AND (jsonb_typeof(p_input -> 'status') IS DISTINCT FROM 'string'
       OR p_input ->> 'status' NOT IN ('todo', 'in_progress', 'in_review', 'completed')))
     OR (p_input ? 'priority' AND (jsonb_typeof(p_input -> 'priority') IS DISTINCT FROM 'string'
       OR p_input ->> 'priority' NOT IN ('low', 'medium', 'high')))
     OR (p_input ? 'deadline' AND p_input -> 'deadline' <> 'null'::jsonb
       AND CASE
         WHEN jsonb_typeof(p_input -> 'deadline') = 'string'
           AND p_input ->> 'deadline' ~ '^\d{4}-\d{2}-\d{2}$'
         THEN to_char(to_date(p_input ->> 'deadline', 'YYYY-MM-DD'), 'YYYY-MM-DD')
           <> p_input ->> 'deadline'
         ELSE true
       END) THEN
    RAISE EXCEPTION 'Invalid Notion task action input' USING ERRCODE = '22023';
  END IF;

  SELECT pi.workspace_id, pi.project_id, pi.connection_id, pi.external_source_id,
    pi.field_mapping, pi.status AS mapping_status, pr.status AS project_status,
    ic.status AS connection_status, ic.connection_scope, ic.owner_user_id
  INTO v_mapping
  FROM public.project_integrations pi
  JOIN public.projects pr ON pr.id = pi.project_id AND pr.workspace_id = pi.workspace_id
  JOIN public.integration_connections ic ON ic.id = pi.connection_id AND ic.workspace_id = pi.workspace_id
  WHERE pi.id = p_project_integration_id AND pi.project_id = p_project_id
    AND pi.workspace_id = p_workspace_id AND ic.provider = 'notion';

  IF v_mapping.workspace_id IS NULL OR v_mapping.mapping_status <> 'connected'
     OR v_mapping.connection_status <> 'connected' OR v_mapping.project_status <> 'active'
     OR NOT private.has_workspace_role(p_workspace_id, ARRAY['owner', 'admin'])
     OR NOT private.can_access_project(p_project_id)
     OR (v_mapping.connection_scope = 'personal' AND v_mapping.owner_user_id IS DISTINCT FROM auth.uid())
     OR NOT (v_mapping.field_mapping ? 'sync_marker') THEN
    RAISE EXCEPTION 'Not authorized to plan this Notion task action' USING ERRCODE = '42501';
  END IF;

  v_input := jsonb_build_object(
    'title', btrim(p_input ->> 'title'),
    'description', NULLIF(p_input ->> 'description', ''),
    'status', COALESCE(p_input ->> 'status', 'todo'),
    'priority', COALESCE(p_input ->> 'priority', 'medium'),
    'deadline', NULLIF(p_input ->> 'deadline', '')
  );

  SELECT ar.* INTO v_existing
  FROM public.integration_action_requests ar
  WHERE ar.workspace_id = p_workspace_id AND ar.requested_by = auth.uid()
    AND ar.idempotency_key = p_idempotency_key
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.project_integration_id <> p_project_integration_id
       OR v_existing.input IS DISTINCT FROM v_input THEN
      RAISE EXCEPTION 'Idempotency key already used for a different action' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('action_id', v_existing.id, 'status', v_existing.status,
      'title', v_existing.input ->> 'title', 'expires_at', v_existing.expires_at);
  END IF;

  INSERT INTO public.integration_action_requests (
    workspace_id, project_id, project_integration_id, requested_by,
    operation, idempotency_key, input, status
  ) VALUES (
    p_workspace_id, p_project_id, p_project_integration_id, auth.uid(),
    'create_task', p_idempotency_key, v_input, 'pending_confirmation'
  ) ON CONFLICT (workspace_id, requested_by, idempotency_key) DO NOTHING
  RETURNING id INTO v_action_id;

  IF v_action_id IS NULL THEN
    SELECT ar.* INTO v_existing
    FROM public.integration_action_requests ar
    WHERE ar.workspace_id = p_workspace_id AND ar.requested_by = auth.uid()
      AND ar.idempotency_key = p_idempotency_key
    FOR UPDATE;
    IF v_existing.project_integration_id <> p_project_integration_id
       OR v_existing.input IS DISTINCT FROM v_input THEN
      RAISE EXCEPTION 'Idempotency key already used for a different action' USING ERRCODE = '23505';
    END IF;
    v_action_id := v_existing.id;
  ELSE
    PERFORM private.record_audit_event(p_workspace_id, 'integration.action.plan',
      'integration_action', v_action_id, jsonb_build_object('operation', 'create_task'));
  END IF;

  RETURN jsonb_build_object('action_id', v_action_id, 'status', 'pending_confirmation',
    'title', v_input ->> 'title', 'expires_at', clock_timestamp() + interval '10 minutes');
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_notion_task_action(p_action_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_action public.integration_action_requests%ROWTYPE;
BEGIN
  SELECT ar.* INTO v_action FROM public.integration_action_requests ar
  WHERE ar.id = p_action_id FOR UPDATE;
  IF v_action.id IS NULL OR auth.uid() IS NULL OR v_action.requested_by IS DISTINCT FROM auth.uid()
     OR NOT private.has_workspace_role(v_action.workspace_id, ARRAY['owner', 'admin'])
     OR NOT private.can_access_project(v_action.project_id) THEN
    RAISE EXCEPTION 'Action confirmation is not authorized' USING ERRCODE = '42501';
  END IF;
  IF v_action.status IN ('confirmed', 'executing', 'succeeded', 'reconciliation_required') THEN
    RETURN jsonb_build_object('action_id', v_action.id, 'status', v_action.status);
  END IF;
  IF v_action.status <> 'pending_confirmation' OR v_action.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Action plan expired or is no longer confirmable' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.project_integrations pi
    JOIN public.projects pr ON pr.id = pi.project_id AND pr.workspace_id = pi.workspace_id
    JOIN public.integration_connections ic ON ic.id = pi.connection_id AND ic.workspace_id = pi.workspace_id
    WHERE pi.id = v_action.project_integration_id AND pi.project_id = v_action.project_id
      AND pi.status = 'connected' AND pr.status = 'active' AND ic.status = 'connected'
      AND ic.provider = 'notion' AND pi.field_mapping ? 'sync_marker'
  ) THEN
    RAISE EXCEPTION 'Notion task mapping is no longer authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.integration_action_requests SET status = 'confirmed', confirmed_at = clock_timestamp()
  WHERE id = p_action_id;
  PERFORM private.record_audit_event(v_action.workspace_id, 'integration.action.confirm',
    'integration_action', p_action_id, jsonb_build_object('operation', 'create_task'));
  RETURN jsonb_build_object('action_id', p_action_id, 'status', 'confirmed');
END;
$$;

CREATE OR REPLACE FUNCTION public.begin_notion_task_action(p_action_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_action public.integration_action_requests%ROWTYPE;
  v_newly_started boolean := false;
  v_mapping record;
BEGIN
  SELECT ar.* INTO v_action FROM public.integration_action_requests ar
  WHERE ar.id = p_action_id FOR UPDATE;
  IF v_action.id IS NULL OR auth.uid() IS NULL OR v_action.requested_by IS DISTINCT FROM auth.uid()
     OR NOT private.has_workspace_role(v_action.workspace_id, ARRAY['owner', 'admin'])
     OR NOT private.can_access_project(v_action.project_id) THEN
    RAISE EXCEPTION 'Action execution is not authorized' USING ERRCODE = '42501';
  END IF;
  IF v_action.status IN ('pending_confirmation', 'failed') THEN
    RAISE EXCEPTION 'Action is not ready to execute' USING ERRCODE = 'P0002';
  END IF;
  IF v_action.status = 'confirmed' THEN
    IF v_action.expires_at <= clock_timestamp() THEN
      UPDATE public.integration_action_requests SET status = 'failed', safe_error_code = 'action_expired', completed_at = clock_timestamp()
      WHERE id = p_action_id;
      RAISE EXCEPTION 'Action confirmation expired' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.integration_action_requests SET status = 'executing', attempt_count = attempt_count + 1
    WHERE id = p_action_id RETURNING * INTO v_action;
    v_newly_started := true;
  END IF;
  IF v_action.status NOT IN ('executing', 'reconciliation_required', 'succeeded') THEN
    RAISE EXCEPTION 'Action is not executable' USING ERRCODE = 'P0002';
  END IF;

  SELECT pi.workspace_id, pi.project_id, pi.connection_id, pi.external_source_id,
    pi.field_mapping, pi.status AS mapping_status, pr.status AS project_status,
    ic.status AS connection_status, ic.provider, ic.connection_scope, ic.owner_user_id
  INTO v_mapping
  FROM public.project_integrations pi
  JOIN public.projects pr ON pr.id = pi.project_id AND pr.workspace_id = pi.workspace_id
  JOIN public.integration_connections ic ON ic.id = pi.connection_id AND ic.workspace_id = pi.workspace_id
  WHERE pi.id = v_action.project_integration_id AND pi.project_id = v_action.project_id;
  IF v_mapping.workspace_id IS NULL OR v_mapping.mapping_status <> 'connected'
     OR v_mapping.project_status <> 'active' OR v_mapping.connection_status <> 'connected'
     OR v_mapping.provider <> 'notion'
     OR (v_mapping.connection_scope = 'personal' AND v_mapping.owner_user_id IS DISTINCT FROM auth.uid())
     OR NOT (v_mapping.field_mapping ? 'sync_marker') THEN
    RAISE EXCEPTION 'Notion task mapping is no longer authorized' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'action_id', v_action.id, 'workspace_id', v_action.workspace_id, 'project_id', v_action.project_id,
    'project_integration_id', v_action.project_integration_id, 'connection_id', v_mapping.connection_id,
    'data_source_id', v_mapping.external_source_id, 'field_mapping', v_mapping.field_mapping,
    'input', v_action.input, 'status', v_action.status, 'attempt_count', v_action.attempt_count,
    'newly_started', v_newly_started
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_notion_task_action(
  p_action_id uuid,
  p_actor_id uuid,
  p_provider_page_id text,
  p_provider_page_url text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid;
BEGIN
  IF auth.role() <> 'service_role' OR p_actor_id IS NULL
     OR p_provider_page_id IS NULL OR length(p_provider_page_id) NOT BETWEEN 1 AND 300
     OR p_provider_page_url IS NOT NULL AND (p_provider_page_url !~ '^https://' OR length(p_provider_page_url) > 2048) THEN
    RAISE EXCEPTION 'Invalid verified action result' USING ERRCODE = '42501';
  END IF;
  UPDATE public.integration_action_requests SET status = 'succeeded',
    provider_page_id = p_provider_page_id, provider_page_url = p_provider_page_url,
    safe_error_code = NULL, completed_at = clock_timestamp()
  WHERE id = p_action_id AND requested_by = p_actor_id AND status IN ('executing', 'reconciliation_required')
  RETURNING workspace_id INTO v_workspace_id;
  IF v_workspace_id IS NULL THEN RAISE EXCEPTION 'Action result cannot be recorded' USING ERRCODE = 'P0002'; END IF;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.action.succeeded',
    'integration_action', p_action_id, jsonb_build_object('operation', 'create_task', 'verified', true));
END;
$$;

CREATE OR REPLACE FUNCTION public.fail_notion_task_action(
  p_action_id uuid,
  p_actor_id uuid,
  p_safe_error_code text,
  p_reconciliation_required boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid;
BEGIN
  IF auth.role() <> 'service_role' OR p_actor_id IS NULL
     OR p_safe_error_code NOT IN ('notion_write_failed', 'notion_verification_failed', 'notion_duplicate_marker',
       'notion_request_uncertain', 'mapping_requires_review', 'action_expired') THEN
    RAISE EXCEPTION 'Invalid action failure status' USING ERRCODE = '42501';
  END IF;
  UPDATE public.integration_action_requests SET
    status = CASE WHEN p_reconciliation_required THEN 'reconciliation_required' ELSE 'failed' END,
    safe_error_code = p_safe_error_code,
    completed_at = CASE WHEN p_reconciliation_required THEN NULL ELSE clock_timestamp() END
  WHERE id = p_action_id AND requested_by = p_actor_id AND status IN ('executing', 'confirmed')
  RETURNING workspace_id INTO v_workspace_id;
  IF v_workspace_id IS NULL THEN RETURN; END IF;
  PERFORM private.record_audit_event(v_workspace_id,
    CASE WHEN p_reconciliation_required THEN 'integration.action.reconciliation_required' ELSE 'integration.action.failed' END,
    'integration_action', p_action_id, jsonb_build_object('error_code', p_safe_error_code));
END;
$$;

REVOKE ALL ON FUNCTION public.plan_notion_task_action(uuid, uuid, uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.plan_notion_task_action(uuid, uuid, uuid, uuid, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.confirm_notion_task_action(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_notion_task_action(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.begin_notion_task_action(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_notion_task_action(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.complete_notion_task_action(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_notion_task_action(uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_notion_task_action(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_notion_task_action(uuid, uuid, text, boolean) TO service_role;

COMMIT;
