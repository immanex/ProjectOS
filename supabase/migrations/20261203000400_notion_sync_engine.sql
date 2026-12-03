ALTER TABLE public.tasks ADD COLUMN remote_conflict_snapshot jsonb;

DROP POLICY tasks_update ON public.tasks;
CREATE POLICY tasks_update ON public.tasks FOR UPDATE TO authenticated
  USING (private.can_access_project(project_id) AND deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = project_id AND pr.status = 'active'))
  WITH CHECK (private.can_access_project(project_id)
    AND EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = project_id AND pr.status = 'active'));

CREATE OR REPLACE FUNCTION private.prepare_task_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_project_status text;
  v_sync_mapping_id uuid;
  v_sync_actor_id uuid;
  v_sync_create boolean := pg_catalog.current_setting('projectos.notion_sync_create', true) = 'on';
  v_sync_actor_text text := pg_catalog.current_setting('projectos.notion_sync_actor', true);
BEGIN
  IF pg_catalog.current_setting('projectos.notion_sync', true) = 'on' THEN
    BEGIN
      v_sync_mapping_id := pg_catalog.current_setting('projectos.notion_sync_mapping', true)::uuid;
      v_sync_actor_id := v_sync_actor_text::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Invalid Notion synchronization context' USING ERRCODE = '42501';
    END;
    SELECT pi.workspace_id, pr.status INTO v_workspace_id, v_project_status
    FROM public.project_integrations pi
    JOIN public.projects pr ON pr.id = pi.project_id AND pr.workspace_id = pi.workspace_id
    JOIN public.integration_connections ic ON ic.id = pi.connection_id AND ic.workspace_id = pi.workspace_id
    WHERE pi.id = v_sync_mapping_id
      AND ic.provider = 'notion';
    IF v_workspace_id IS NULL OR NOT EXISTS (
         SELECT 1 FROM public.workspace_members wm
         WHERE wm.workspace_id = v_workspace_id AND wm.user_id = v_sync_actor_id AND wm.role IN ('owner', 'admin')
       ) THEN
      RAISE EXCEPTION 'Not authorized for Notion synchronization' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'INSERT' THEN
      IF NEW.project_integration_id IS DISTINCT FROM v_sync_mapping_id
         OR NEW.project_id IS DISTINCT FROM (SELECT pi.project_id FROM public.project_integrations pi WHERE pi.id = v_sync_mapping_id)
         OR NEW.is_external IS DISTINCT FROM true
         OR NULLIF(btrim(NEW.external_record_id), '') IS NULL
         OR NEW.sync_status IS NULL THEN
        RAISE EXCEPTION 'Invalid imported task identity' USING ERRCODE = '42501';
      END IF;
      NEW.workspace_id := v_workspace_id;
      NEW.creator_id := v_sync_actor_id;
      NEW.assignee_id := NULL;
      NEW.source_message_id := NULL;
      NEW.updated_at := clock_timestamp();
    ELSE
      IF v_sync_create THEN
        IF OLD.is_external IS DISTINCT FROM false
           OR NEW.project_integration_id IS DISTINCT FROM v_sync_mapping_id
           OR NEW.project_id IS DISTINCT FROM (SELECT pi.project_id FROM public.project_integrations pi WHERE pi.id = v_sync_mapping_id)
           OR NEW.workspace_id IS DISTINCT FROM v_workspace_id
           OR NEW.is_external IS DISTINCT FROM true
           OR NULLIF(btrim(NEW.external_record_id), '') IS NULL
           OR NEW.sync_status IS NULL OR NEW.sync_status NOT IN ('synced', 'pending') THEN
          RAISE EXCEPTION 'Invalid Notion task link' USING ERRCODE = '42501';
        END IF;
        NEW.updated_at := clock_timestamp();
        IF NEW.status = 'completed' THEN
          NEW.completed_at := COALESCE(NEW.completed_at, clock_timestamp());
        ELSE
          NEW.completed_at := NULL;
        END IF;
        RETURN NEW;
      END IF;
      IF OLD.project_integration_id IS DISTINCT FROM v_sync_mapping_id
         OR NEW.project_integration_id IS DISTINCT FROM OLD.project_integration_id
         OR NEW.project_id IS DISTINCT FROM OLD.project_id
         OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
         OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
         OR NEW.external_record_id IS DISTINCT FROM OLD.external_record_id
         OR NEW.is_external IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Invalid imported task update' USING ERRCODE = '42501';
      END IF;
      NEW.updated_at := clock_timestamp();
    END IF;
    IF NEW.status = 'completed' THEN
      NEW.completed_at := COALESCE(NEW.completed_at, clock_timestamp());
    ELSE
      NEW.completed_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authenticated user required' USING ERRCODE = '28000'; END IF;
    NEW.creator_id := auth.uid();
    SELECT pr.workspace_id, pr.status INTO v_workspace_id, v_project_status
    FROM public.projects pr WHERE pr.id = NEW.project_id;
    NEW.workspace_id := v_workspace_id;
    NEW.is_external := false;
    NEW.project_integration_id := NULL;
    NEW.external_record_id := NULL;
    NEW.sync_status := NULL;
    NEW.remote_modified_at := NULL;
    NEW.last_successful_sync_at := NULL;
    NEW.last_synced_snapshot := NULL;
    IF v_project_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'Project is not active' USING ERRCODE = '23514';
    END IF;
    IF NEW.assignee_id IS NOT NULL
       AND NOT private.is_project_participant(NEW.project_id, NEW.assignee_id) THEN
      RAISE EXCEPTION 'Assignee must be an authorized project participant' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF OLD.project_id IS DISTINCT FROM NEW.project_id
       OR OLD.workspace_id IS DISTINCT FROM NEW.workspace_id
       OR OLD.creator_id IS DISTINCT FROM NEW.creator_id
       OR OLD.created_at IS DISTINCT FROM NEW.created_at
       OR OLD.project_integration_id IS DISTINCT FROM NEW.project_integration_id
       OR OLD.external_record_id IS DISTINCT FROM NEW.external_record_id
       OR OLD.is_external IS DISTINCT FROM NEW.is_external
       OR OLD.sync_status IS DISTINCT FROM NEW.sync_status
       OR OLD.remote_modified_at IS DISTINCT FROM NEW.remote_modified_at
       OR OLD.last_successful_sync_at IS DISTINCT FROM NEW.last_successful_sync_at
       OR OLD.last_synced_snapshot IS DISTINCT FROM NEW.last_synced_snapshot
       OR OLD.remote_conflict_snapshot IS DISTINCT FROM NEW.remote_conflict_snapshot THEN
      RAISE EXCEPTION 'Task identity and synchronization fields are server managed' USING ERRCODE = '42501';
    END IF;
    IF auth.uid() IS DISTINCT FROM OLD.creator_id
       AND auth.uid() IS DISTINCT FROM OLD.assignee_id
       AND NOT private.has_workspace_role(OLD.workspace_id, ARRAY['owner', 'admin']) THEN
      RAISE EXCEPTION 'Only the task creator, assignee, or an authorized workspace admin can edit this task' USING ERRCODE = '42501';
    END IF;
    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Deleted tasks cannot be edited' USING ERRCODE = '23514';
    END IF;
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      IF OLD.creator_id IS DISTINCT FROM auth.uid()
         AND OLD.assignee_id IS DISTINCT FROM auth.uid()
         AND NOT private.has_workspace_role(OLD.workspace_id, ARRAY['owner', 'admin']) THEN
        RAISE EXCEPTION 'Not authorized to delete this task' USING ERRCODE = '42501';
      END IF;
      NEW.deleted_at := clock_timestamp();
    END IF;
    IF NEW.assignee_id IS NOT NULL
       AND NOT private.is_project_participant(NEW.project_id, NEW.assignee_id) THEN
      RAISE EXCEPTION 'Assignee must be an authorized project participant' USING ERRCODE = '23514';
    END IF;
    IF OLD.is_external AND OLD.sync_status IS DISTINCT FROM 'conflict' AND (
      NEW.title IS DISTINCT FROM OLD.title OR NEW.description IS DISTINCT FROM OLD.description
      OR NEW.status IS DISTINCT FROM OLD.status OR NEW.priority IS DISTINCT FROM OLD.priority
      OR NEW.deadline IS DISTINCT FROM OLD.deadline OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
    ) THEN
      NEW.sync_status := 'pending';
    END IF;
  END IF;
  IF NEW.status = 'completed' THEN
    NEW.completed_at := COALESCE(NEW.completed_at, clock_timestamp());
  ELSE
    NEW.completed_at := NULL;
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.enqueue_notion_task_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_operation_type text;
BEGIN
  IF pg_catalog.current_setting('projectos.notion_sync', true) = 'on' OR NOT OLD.is_external OR OLD.sync_status = 'conflict' THEN
    RETURN NEW;
  END IF;
  IF NEW.title IS NOT DISTINCT FROM OLD.title
     AND NEW.description IS NOT DISTINCT FROM OLD.description
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.priority IS NOT DISTINCT FROM OLD.priority
     AND NEW.deadline IS NOT DISTINCT FROM OLD.deadline
     AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at THEN
    RETURN NEW;
  END IF;
  v_operation_type := CASE WHEN NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN 'delete' ELSE 'update' END;
  INSERT INTO public.integration_sync_operations (
    project_id, project_integration_id, task_id, operation_type, local_operation_key,
    request_payload, status, external_record_id
  ) VALUES (
    NEW.project_id, NEW.project_integration_id, NEW.id, v_operation_type, gen_random_uuid(),
    jsonb_build_object('title', NEW.title, 'description', NEW.description, 'status', NEW.status,
      'priority', NEW.priority, 'deadline', NEW.deadline)
      || CASE WHEN v_operation_type = 'delete' THEN jsonb_build_object('deleted', true) ELSE '{}'::jsonb END,
    'queued', NEW.external_record_id
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tasks_notion_outbox ON public.tasks;
CREATE TRIGGER tasks_notion_outbox
  AFTER UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION private.enqueue_notion_task_update();

CREATE OR REPLACE FUNCTION private.enqueue_notion_task_create()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_mapping_id uuid; v_mapping_count integer;
BEGIN
  IF NEW.is_external OR NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
  SELECT count(*) INTO v_mapping_count
  FROM public.project_integrations pi
  JOIN public.integration_connections ic ON ic.id = pi.connection_id AND ic.workspace_id = pi.workspace_id
  WHERE pi.project_id = NEW.project_id AND pi.workspace_id = NEW.workspace_id
    AND pi.status = 'connected' AND ic.provider = 'notion' AND ic.status = 'connected'
    AND pi.field_mapping ? 'sync_marker';
  IF v_mapping_count <> 1 THEN RETURN NEW; END IF;
  SELECT pi.id INTO v_mapping_id
  FROM public.project_integrations pi
  JOIN public.integration_connections ic ON ic.id = pi.connection_id AND ic.workspace_id = pi.workspace_id
  WHERE pi.project_id = NEW.project_id AND pi.workspace_id = NEW.workspace_id
    AND pi.status = 'connected' AND ic.provider = 'notion' AND ic.status = 'connected'
    AND pi.field_mapping ? 'sync_marker';
  INSERT INTO public.integration_sync_operations (
    project_id, project_integration_id, task_id, operation_type, local_operation_key,
    request_payload, status
  ) VALUES (
    NEW.project_id, v_mapping_id, NEW.id, 'create', gen_random_uuid(),
    jsonb_build_object('title', NEW.title, 'description', NEW.description, 'status', NEW.status,
      'priority', NEW.priority, 'deadline', NEW.deadline), 'queued'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tasks_notion_create_outbox ON public.tasks;
CREATE TRIGGER tasks_notion_create_outbox
  AFTER INSERT ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION private.enqueue_notion_task_create();

CREATE OR REPLACE FUNCTION public.apply_notion_sync_batch(
  p_actor_id uuid,
  p_project_integration_id uuid,
  p_records jsonb,
  p_complete boolean,
  p_confirmed_deleted_ids jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_project_id uuid;
  v_workspace_id uuid;
  v_connection_id uuid;
  v_sync_at timestamptz := clock_timestamp();
  v_record jsonb;
  v_external_id text;
  v_title text;
  v_description text;
  v_status text;
  v_priority text;
  v_deadline date;
  v_remote_modified_at timestamptz;
  v_remote jsonb;
  v_task public.tasks%ROWTYPE;
  v_local jsonb;
  v_baseline jsonb;
  v_local_changed boolean;
  v_remote_changed boolean;
  v_imported integer := 0;
  v_updated integer := 0;
  v_conflicts integer := 0;
  v_pending integer := 0;
BEGIN
  IF auth.role() <> 'service_role'
     OR p_actor_id IS NULL
     OR jsonb_typeof(p_records) IS DISTINCT FROM 'array'
     OR jsonb_array_length(CASE WHEN jsonb_typeof(p_records) = 'array' THEN p_records ELSE '[]'::jsonb END) > 1000
     OR jsonb_typeof(p_confirmed_deleted_ids) IS DISTINCT FROM 'array'
     OR jsonb_array_length(CASE WHEN jsonb_typeof(p_confirmed_deleted_ids) = 'array' THEN p_confirmed_deleted_ids ELSE '[]'::jsonb END) > 100
     OR p_complete IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Invalid Notion synchronization request' USING ERRCODE = '42501';
  END IF;
  SELECT pi.project_id, pi.workspace_id, pi.connection_id
    INTO v_project_id, v_workspace_id, v_connection_id
  FROM public.project_integrations pi
  JOIN public.projects pr ON pr.id = pi.project_id AND pr.workspace_id = pi.workspace_id AND pr.status = 'active'
  JOIN public.integration_connections ic ON ic.id = pi.connection_id AND ic.workspace_id = pi.workspace_id
  WHERE pi.id = p_project_integration_id AND pi.status = 'connected'
    AND ic.provider = 'notion' AND ic.status = 'connected';
  IF v_project_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.workspace_members wm
    WHERE wm.workspace_id = v_workspace_id AND wm.user_id = p_actor_id AND wm.role IN ('owner', 'admin')
  ) OR NOT private.is_project_participant(v_project_id, p_actor_id) THEN
    RAISE EXCEPTION 'Not authorized for this Notion project mapping' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_records) AS records(value)
    WHERE jsonb_typeof(value) IS DISTINCT FROM 'object'
      OR jsonb_typeof(value -> 'external_record_id') IS DISTINCT FROM 'string'
      OR NULLIF(btrim(value ->> 'external_record_id'), '') IS NULL
      OR length(value ->> 'external_record_id') > 200
      OR jsonb_typeof(value -> 'title') IS DISTINCT FROM 'string'
      OR length(btrim(value ->> 'title')) NOT BETWEEN 1 AND 150
      OR COALESCE(value ->> 'status', '') NOT IN ('todo', 'in_progress', 'in_review', 'completed')
      OR COALESCE(value ->> 'priority', '') NOT IN ('low', 'medium', 'high')
      OR (value -> 'description' IS NOT NULL AND jsonb_typeof(value -> 'description') NOT IN ('string', 'null'))
      OR (value ->> 'deadline' IS NOT NULL AND value ->> 'deadline' !~ '^\d{4}-\d{2}-\d{2}$')
      OR (value ->> 'remote_modified_at' IS NOT NULL AND value ->> 'remote_modified_at' !~ '^\d{4}-\d{2}-\d{2}T')
  ) THEN
    RAISE EXCEPTION 'Notion returned records that do not match the task contract' USING ERRCODE = '23514';
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(p_records)) <>
     (SELECT count(DISTINCT value ->> 'external_record_id') FROM jsonb_array_elements(p_records) AS records(value)) THEN
    RAISE EXCEPTION 'Notion returned duplicate page identities' USING ERRCODE = '23505';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_confirmed_deleted_ids) AS deleted_ids(value)
    WHERE length(value) NOT BETWEEN 1 AND 200)
     OR (SELECT count(*) FROM jsonb_array_elements_text(p_confirmed_deleted_ids)) <>
        (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(p_confirmed_deleted_ids) AS deleted_ids(value)) THEN
    RAISE EXCEPTION 'Invalid confirmed deletion identities' USING ERRCODE = '23514';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project_integration_id::text, 0));
  PERFORM pg_catalog.set_config('projectos.notion_sync', 'on', true);
  PERFORM pg_catalog.set_config('projectos.notion_sync_mapping', p_project_integration_id::text, true);
  PERFORM pg_catalog.set_config('projectos.notion_sync_actor', p_actor_id::text, true);

  FOR v_record IN SELECT value FROM jsonb_array_elements(p_records) LOOP
    v_external_id := v_record ->> 'external_record_id';
    v_title := btrim(v_record ->> 'title');
    v_description := NULLIF(v_record ->> 'description', '');
    v_status := v_record ->> 'status';
    v_priority := v_record ->> 'priority';
    v_deadline := NULLIF(v_record ->> 'deadline', '')::date;
    v_remote_modified_at := NULLIF(v_record ->> 'remote_modified_at', '')::timestamptz;
    v_remote := jsonb_build_object('title', v_title, 'description', v_description,
      'status', v_status, 'priority', v_priority, 'deadline', v_deadline);
    SELECT * INTO v_task FROM public.tasks t
    WHERE t.project_integration_id = p_project_integration_id AND t.external_record_id = v_external_id
    FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.tasks (
        project_id, workspace_id, title, description, status, priority, deadline, creator_id,
        project_integration_id, external_record_id, is_external, sync_status, remote_modified_at,
        last_successful_sync_at, last_synced_snapshot
      ) VALUES (
        v_project_id, v_workspace_id, v_title, v_description, v_status, v_priority, v_deadline, p_actor_id,
        p_project_integration_id, v_external_id, true, 'synced', v_remote_modified_at,
        v_sync_at, v_remote
      );
      v_imported := v_imported + 1;
      CONTINUE;
    END IF;

    v_local := jsonb_build_object('title', v_task.title, 'description', v_task.description,
      'status', v_task.status, 'priority', v_task.priority, 'deadline', v_task.deadline);
    v_baseline := v_task.last_synced_snapshot;
    v_local_changed := v_baseline IS NOT NULL AND v_local IS DISTINCT FROM v_baseline;
    v_remote_changed := v_baseline IS NULL OR v_remote IS DISTINCT FROM v_baseline;

    IF v_task.deleted_at IS NOT NULL THEN
      UPDATE public.tasks SET sync_status = 'pending', remote_modified_at = v_remote_modified_at,
        last_successful_sync_at = v_sync_at WHERE id = v_task.id;
      CONTINUE;
    ELSIF v_task.sync_status = 'conflict' AND v_local IS DISTINCT FROM v_remote THEN
      UPDATE public.tasks SET sync_status = 'conflict', remote_conflict_snapshot = v_remote,
        remote_modified_at = v_remote_modified_at, last_successful_sync_at = v_sync_at WHERE id = v_task.id;
      UPDATE public.integration_sync_operations SET status = 'failed', safe_error_code = 'conflict_requires_resolution',
        updated_at = v_sync_at
      WHERE task_id = v_task.id AND status IN ('queued', 'uncertain', 'reconciliation_required')
        AND operation_type IN ('update', 'delete');
      v_conflicts := v_conflicts + 1;
    ELSIF v_local_changed AND v_remote_changed AND v_local IS DISTINCT FROM v_remote THEN
      UPDATE public.tasks SET sync_status = 'conflict', remote_conflict_snapshot = v_remote,
        remote_modified_at = v_remote_modified_at,
        last_successful_sync_at = v_sync_at WHERE id = v_task.id;
      UPDATE public.integration_sync_operations SET status = 'failed', safe_error_code = 'conflict_requires_resolution',
        updated_at = v_sync_at
      WHERE task_id = v_task.id AND status IN ('queued', 'uncertain', 'reconciliation_required')
        AND operation_type IN ('update', 'delete');
      v_conflicts := v_conflicts + 1;
    ELSIF v_local_changed AND v_local IS DISTINCT FROM v_remote THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.integration_sync_operations o
        WHERE o.task_id = v_task.id AND o.status IN ('queued', 'running', 'uncertain', 'reconciliation_required')
          AND o.operation_type = 'update' AND o.request_payload = v_local
      ) THEN
        INSERT INTO public.integration_sync_operations (
          project_id, project_integration_id, task_id, operation_type, local_operation_key,
          request_payload, status, external_record_id
        ) VALUES (
          v_project_id, p_project_integration_id, v_task.id, 'update', gen_random_uuid(),
          v_local, 'queued', v_external_id
        );
      END IF;
      UPDATE public.tasks SET sync_status = 'pending', remote_modified_at = v_remote_modified_at,
        last_successful_sync_at = v_sync_at WHERE id = v_task.id;
      v_pending := v_pending + 1;
    ELSE
      UPDATE public.tasks SET title = v_title, description = v_description, status = v_status,
        priority = v_priority, deadline = v_deadline, sync_status = 'synced',
        remote_modified_at = v_remote_modified_at, last_successful_sync_at = v_sync_at,
        last_synced_snapshot = v_remote, remote_conflict_snapshot = NULL WHERE id = v_task.id;
      UPDATE public.integration_sync_operations SET status = 'succeeded', completed_at = v_sync_at,
        safe_error_code = NULL, updated_at = v_sync_at
      WHERE task_id = v_task.id AND status IN ('queued', 'running', 'uncertain', 'reconciliation_required')
        AND operation_type IN ('update', 'delete') AND request_payload = v_local;
      v_updated := v_updated + 1;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM public.project_integrations pi
    WHERE pi.id = p_project_integration_id AND pi.field_mapping ? 'sync_marker'
  ) AND (
    SELECT count(*) FROM public.project_integrations pi
    JOIN public.integration_connections ic ON ic.id = pi.connection_id AND ic.workspace_id = pi.workspace_id
    WHERE pi.project_id = v_project_id AND pi.status = 'connected'
      AND ic.provider = 'notion' AND ic.status = 'connected' AND pi.field_mapping ? 'sync_marker'
  ) = 1 THEN
    INSERT INTO public.integration_sync_operations (
      project_id, project_integration_id, task_id, operation_type, local_operation_key, request_payload, status
    )
    SELECT t.project_id, p_project_integration_id, t.id, 'create', gen_random_uuid(),
      jsonb_build_object('title', t.title, 'description', t.description, 'status', t.status,
        'priority', t.priority, 'deadline', t.deadline), 'queued'
    FROM public.tasks t
    WHERE t.project_id = v_project_id AND t.workspace_id = v_workspace_id
      AND t.is_external = false AND t.deleted_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.integration_sync_operations o WHERE o.task_id = t.id
          AND o.project_integration_id = p_project_integration_id AND o.operation_type = 'create'
          AND o.status IN ('queued', 'running', 'uncertain', 'reconciliation_required')
      );
  END IF;

  UPDATE public.tasks SET sync_status = CASE WHEN external_record_id IN (
      SELECT value FROM jsonb_array_elements_text(p_confirmed_deleted_ids) AS deleted_ids(value)
    ) THEN 'deleted_externally' ELSE 'missing' END
  WHERE project_integration_id = p_project_integration_id AND is_external = true AND deleted_at IS NULL
    AND last_successful_sync_at IS DISTINCT FROM v_sync_at
    AND (sync_status IS DISTINCT FROM 'conflict' OR external_record_id IN (
      SELECT value FROM jsonb_array_elements_text(p_confirmed_deleted_ids) AS deleted_ids(value)
    ));
  UPDATE public.integration_sync_operations o SET status = 'failed', safe_error_code = CASE
      WHEN t.sync_status = 'deleted_externally' THEN 'external_page_deleted' ELSE 'external_page_missing' END,
    updated_at = v_sync_at
  FROM public.tasks t
  WHERE o.task_id = t.id AND t.project_integration_id = p_project_integration_id
    AND t.sync_status IN ('missing', 'deleted_externally')
    AND o.status IN ('queued', 'uncertain', 'reconciliation_required')
    AND o.operation_type IN ('update', 'delete');
  UPDATE public.project_integrations SET last_successful_sync_at = v_sync_at,
    status = 'connected', safe_error_code = NULL, updated_at = v_sync_at
  WHERE id = p_project_integration_id;
  UPDATE public.integration_connections SET last_sync_at = v_sync_at, safe_error_code = NULL, updated_at = v_sync_at
  WHERE id = v_connection_id;
  INSERT INTO public.audit_log (workspace_id, actor_id, action, target_type, target_id, metadata)
  VALUES (v_workspace_id, p_actor_id, 'integration.notion.sync', 'project_integration', p_project_integration_id,
    jsonb_build_object('imported', v_imported, 'updated', v_updated, 'conflicts', v_conflicts, 'pending', v_pending));
  RETURN jsonb_build_object('imported', v_imported, 'updated', v_updated, 'conflicts', v_conflicts, 'pending', v_pending);
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_notion_task_conflict(
  p_actor_id uuid, p_task_id uuid, p_resolution text, p_remote_record jsonb
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_task public.tasks%ROWTYPE;
  v_project_status text;
  v_workspace_id uuid;
  v_remote_title text;
  v_remote_description text;
  v_remote_status text;
  v_remote_priority text;
  v_remote_deadline date;
  v_remote_modified_at timestamptz;
  v_remote jsonb;
  v_local jsonb;
  v_sync_at timestamptz := clock_timestamp();
BEGIN
  IF auth.role() <> 'service_role' OR p_actor_id IS NULL
     OR p_resolution NOT IN ('keep_local', 'take_notion')
     OR jsonb_typeof(p_remote_record) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid Notion conflict resolution' USING ERRCODE = '42501';
  END IF;
  SELECT t.* INTO v_task FROM public.tasks t
  WHERE t.id = p_task_id AND t.is_external = true AND t.sync_status = 'conflict'
    AND t.project_integration_id IS NOT NULL
  FOR UPDATE;
  SELECT pi.workspace_id, pr.status INTO v_workspace_id, v_project_status
  FROM public.project_integrations pi
  JOIN public.projects pr ON pr.id = v_task.project_id AND pr.workspace_id = pi.workspace_id
  JOIN public.integration_connections ic ON ic.id = pi.connection_id AND ic.workspace_id = pi.workspace_id
  WHERE pi.id = v_task.project_integration_id AND pi.project_id = v_task.project_id
    AND pi.status = 'connected' AND ic.status = 'connected' AND ic.provider = 'notion';
  IF v_workspace_id IS NULL OR v_project_status IS DISTINCT FROM 'active'
     OR NOT EXISTS (SELECT 1 FROM public.workspace_members wm WHERE wm.workspace_id = v_workspace_id
       AND wm.user_id = p_actor_id AND wm.role IN ('owner', 'admin'))
     OR NOT private.is_project_participant(v_task.project_id, p_actor_id) THEN
    RAISE EXCEPTION 'Not authorized to resolve this Notion conflict' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.integration_sync_operations o WHERE o.task_id = p_task_id AND o.status = 'running') THEN
    RAISE EXCEPTION 'A Notion write-back is still in progress' USING ERRCODE = '55000';
  END IF;
  IF p_remote_record ->> 'external_record_id' IS DISTINCT FROM v_task.external_record_id
     OR jsonb_typeof(p_remote_record -> 'title') IS DISTINCT FROM 'string'
     OR length(btrim(p_remote_record ->> 'title')) NOT BETWEEN 1 AND 150
     OR COALESCE(p_remote_record ->> 'status', '') NOT IN ('todo', 'in_progress', 'in_review', 'completed')
     OR COALESCE(p_remote_record ->> 'priority', '') NOT IN ('low', 'medium', 'high')
     OR (p_remote_record -> 'description' IS NOT NULL AND jsonb_typeof(p_remote_record -> 'description') NOT IN ('string', 'null'))
     OR (p_remote_record ->> 'deadline' IS NOT NULL AND p_remote_record ->> 'deadline' !~ '^\d{4}-\d{2}-\d{2}$') THEN
    RAISE EXCEPTION 'The current Notion task does not match this conflict' USING ERRCODE = '23514';
  END IF;
  v_remote_title := btrim(p_remote_record ->> 'title');
  v_remote_description := NULLIF(p_remote_record ->> 'description', '');
  v_remote_status := p_remote_record ->> 'status';
  v_remote_priority := p_remote_record ->> 'priority';
  v_remote_deadline := NULLIF(p_remote_record ->> 'deadline', '')::date;
  v_remote_modified_at := NULLIF(p_remote_record ->> 'remote_modified_at', '')::timestamptz;
  v_remote := jsonb_build_object('title', v_remote_title, 'description', v_remote_description,
    'status', v_remote_status, 'priority', v_remote_priority, 'deadline', v_remote_deadline);
  v_local := jsonb_build_object('title', v_task.title, 'description', v_task.description,
    'status', v_task.status, 'priority', v_task.priority, 'deadline', v_task.deadline);
  PERFORM pg_catalog.set_config('projectos.notion_sync', 'on', true);
  PERFORM pg_catalog.set_config('projectos.notion_sync_mapping', v_task.project_integration_id::text, true);
  PERFORM pg_catalog.set_config('projectos.notion_sync_actor', p_actor_id::text, true);
  IF p_resolution = 'take_notion' OR v_remote = v_local THEN
    UPDATE public.tasks SET title = v_remote_title, description = v_remote_description,
      status = v_remote_status, priority = v_remote_priority, deadline = v_remote_deadline,
      sync_status = 'synced', remote_modified_at = v_remote_modified_at,
      last_successful_sync_at = v_sync_at, last_synced_snapshot = v_remote,
      remote_conflict_snapshot = NULL WHERE id = p_task_id;
    UPDATE public.integration_sync_operations SET status = 'failed', safe_error_code = 'conflict_resolved_remote',
      updated_at = v_sync_at WHERE task_id = p_task_id
      AND status IN ('queued', 'uncertain', 'reconciliation_required');
  ELSE
    UPDATE public.tasks SET sync_status = 'pending', remote_modified_at = v_remote_modified_at,
      last_successful_sync_at = v_sync_at, last_synced_snapshot = v_remote,
      remote_conflict_snapshot = NULL WHERE id = p_task_id;
    UPDATE public.integration_sync_operations SET status = 'failed', safe_error_code = 'conflict_resolved_local',
      updated_at = v_sync_at WHERE task_id = p_task_id
      AND status IN ('queued', 'uncertain', 'reconciliation_required');
    INSERT INTO public.integration_sync_operations (
      project_id, project_integration_id, task_id, operation_type, local_operation_key,
      request_payload, status, external_record_id
    ) VALUES (
      v_task.project_id, v_task.project_integration_id, p_task_id, 'update', gen_random_uuid(),
      v_local, 'queued', v_task.external_record_id
    );
  END IF;
  INSERT INTO public.audit_log (workspace_id, actor_id, action, target_type, target_id, metadata)
  VALUES (v_workspace_id, p_actor_id, 'integration.notion.conflict.resolve', 'task', p_task_id,
    jsonb_build_object('resolution', CASE WHEN p_resolution = 'take_notion' OR v_remote = v_local THEN 'take_notion' ELSE 'keep_local' END));
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_notion_operations(
  p_actor_id uuid, p_project_integration_id uuid, p_limit integer DEFAULT 50
)
RETURNS TABLE (
  id uuid, operation_type text, local_operation_key uuid, task_id uuid, external_record_id text, request_payload jsonb, attempt_count integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid;
BEGIN
  IF auth.role() <> 'service_role' OR p_actor_id IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Invalid Notion operation claim' USING ERRCODE = '42501';
  END IF;
  SELECT pi.workspace_id INTO v_workspace_id FROM public.project_integrations pi
  JOIN public.integration_connections ic ON ic.id = pi.connection_id AND ic.workspace_id = pi.workspace_id
  WHERE pi.id = p_project_integration_id AND pi.status = 'connected' AND ic.provider = 'notion' AND ic.status = 'connected';
  IF v_workspace_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.workspace_members wm WHERE wm.workspace_id = v_workspace_id
      AND wm.user_id = p_actor_id AND wm.role IN ('owner', 'admin')
  ) THEN RAISE EXCEPTION 'Not authorized to claim Notion operations' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH candidates AS (
    SELECT o.id FROM public.integration_sync_operations o
    WHERE o.project_integration_id = p_project_integration_id
      AND (
        (o.operation_type IN ('update', 'delete') AND (
          o.status IN ('queued', 'uncertain', 'reconciliation_required')
          OR (o.status = 'running' AND o.updated_at < clock_timestamp() - interval '5 minutes')
        ))
        OR (o.operation_type = 'create' AND (
          o.status IN ('queued', 'uncertain', 'reconciliation_required')
          OR (o.status = 'running' AND o.updated_at < clock_timestamp() - interval '5 minutes')
        ))
      )
    ORDER BY o.created_at, o.id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  ), claimed AS (
    UPDATE public.integration_sync_operations o SET status = 'running', attempt_count = o.attempt_count + 1,
      safe_error_code = NULL, updated_at = clock_timestamp()
    FROM candidates c WHERE o.id = c.id
    RETURNING o.id, o.operation_type, o.local_operation_key, o.task_id, o.external_record_id, o.request_payload, o.attempt_count
  ) SELECT * FROM claimed;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_notion_operation(
  p_actor_id uuid, p_operation_id uuid, p_status text, p_safe_error_code text DEFAULT NULL,
  p_external_record_id text DEFAULT NULL, p_remote_modified_at timestamptz DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid; v_task_id uuid; v_project_integration_id uuid; v_payload jsonb; v_operation_type text; v_row_count integer;
BEGIN
  IF auth.role() <> 'service_role' OR p_actor_id IS NULL
     OR p_status NOT IN ('succeeded', 'failed', 'uncertain', 'reconciliation_required')
     OR (p_safe_error_code IS NOT NULL AND p_safe_error_code !~ '^[a-z_]{1,80}$') THEN
    RAISE EXCEPTION 'Invalid Notion operation result' USING ERRCODE = '42501';
  END IF;
  SELECT pi.workspace_id, o.task_id, o.project_integration_id, o.request_payload, o.operation_type
  INTO v_workspace_id, v_task_id, v_project_integration_id, v_payload, v_operation_type
  FROM public.integration_sync_operations o JOIN public.project_integrations pi
    ON pi.id = o.project_integration_id
  WHERE o.id = p_operation_id AND o.status = 'running'
  FOR UPDATE OF o;
  IF v_workspace_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.workspace_members wm WHERE wm.workspace_id = v_workspace_id
      AND wm.user_id = p_actor_id AND wm.role IN ('owner', 'admin')
  ) THEN RAISE EXCEPTION 'Not authorized to complete Notion operation' USING ERRCODE = '42501'; END IF;
  IF v_operation_type = 'create' AND p_status = 'succeeded'
     AND NULLIF(btrim(p_external_record_id), '') IS NULL THEN
    RAISE EXCEPTION 'A created Notion page must have an identity' USING ERRCODE = '23514';
  END IF;
  UPDATE public.integration_sync_operations SET status = p_status, safe_error_code = p_safe_error_code,
    external_record_id = COALESCE(p_external_record_id, external_record_id),
    completed_at = CASE WHEN p_status = 'succeeded' THEN clock_timestamp() ELSE NULL END,
    updated_at = clock_timestamp()
  WHERE id = p_operation_id;
  PERFORM pg_catalog.set_config('projectos.notion_sync', 'on', true);
  PERFORM pg_catalog.set_config('projectos.notion_sync_mapping', v_project_integration_id::text, true);
  PERFORM pg_catalog.set_config('projectos.notion_sync_actor', p_actor_id::text, true);
  IF v_operation_type = 'create' AND p_status = 'succeeded' AND v_task_id IS NOT NULL THEN
    PERFORM pg_catalog.set_config('projectos.notion_sync_create', 'on', true);
    UPDATE public.tasks SET project_integration_id = v_project_integration_id,
      external_record_id = p_external_record_id, is_external = true,
      sync_status = CASE
        WHEN jsonb_build_object('title', title, 'description', description, 'status', status,
          'priority', priority, 'deadline', deadline) = v_payload THEN 'synced' ELSE 'pending' END,
      remote_modified_at = p_remote_modified_at, last_successful_sync_at = clock_timestamp(),
      last_synced_snapshot = v_payload, remote_conflict_snapshot = NULL
    WHERE id = v_task_id AND project_integration_id IS NULL AND is_external = false;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    PERFORM pg_catalog.set_config('projectos.notion_sync_create', 'off', true);
    IF v_row_count = 0 THEN RAISE EXCEPTION 'The local task could not be linked to its Notion page' USING ERRCODE = '23514'; END IF;
    IF EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = v_task_id AND t.deleted_at IS NOT NULL) THEN
      INSERT INTO public.integration_sync_operations (
        project_id, project_integration_id, task_id, operation_type, local_operation_key,
        request_payload, status, external_record_id
      ) SELECT t.project_id, v_project_integration_id, t.id, 'delete', gen_random_uuid(),
        jsonb_build_object('title', t.title, 'description', t.description, 'status', t.status,
          'priority', t.priority, 'deadline', t.deadline, 'deleted', true), 'queued', p_external_record_id
      FROM public.tasks t WHERE t.id = v_task_id;
    ELSIF EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = v_task_id AND
      jsonb_build_object('title', t.title, 'description', t.description, 'status', t.status,
        'priority', t.priority, 'deadline', t.deadline) IS DISTINCT FROM v_payload) THEN
      INSERT INTO public.integration_sync_operations (
        project_id, project_integration_id, task_id, operation_type, local_operation_key,
        request_payload, status, external_record_id
      ) SELECT t.project_id, v_project_integration_id, t.id, 'update', gen_random_uuid(),
        jsonb_build_object('title', t.title, 'description', t.description, 'status', t.status,
          'priority', t.priority, 'deadline', t.deadline), 'queued', p_external_record_id
      FROM public.tasks t WHERE t.id = v_task_id;
    END IF;
  ELSIF v_task_id IS NOT NULL AND p_status = 'succeeded' THEN
    UPDATE public.tasks SET sync_status = CASE
        WHEN jsonb_build_object('title', title, 'description', description, 'status', status,
          'priority', priority, 'deadline', deadline) = (v_payload - 'deleted') THEN 'synced' ELSE 'pending' END,
      remote_modified_at = COALESCE(p_remote_modified_at, remote_modified_at),
      last_successful_sync_at = clock_timestamp(),
      last_synced_snapshot = v_payload - 'deleted', remote_conflict_snapshot = NULL
    WHERE id = v_task_id AND project_integration_id = v_project_integration_id AND deleted_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.integration_sync_operations o WHERE o.task_id = v_task_id
          AND o.id <> p_operation_id AND o.status IN ('queued', 'running', 'uncertain', 'reconciliation_required')
      );
  ELSIF v_task_id IS NOT NULL THEN
    UPDATE public.tasks SET sync_status = CASE WHEN p_status = 'uncertain' THEN 'uncertain' ELSE 'failed' END
    WHERE id = v_task_id AND project_integration_id = v_project_integration_id AND deleted_at IS NULL;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.retry_notion_create(p_actor_id uuid, p_operation_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid;
BEGIN
  IF auth.role() <> 'service_role' OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Invalid Notion create retry request' USING ERRCODE = '42501';
  END IF;
  SELECT pi.workspace_id INTO v_workspace_id
  FROM public.integration_sync_operations o
  JOIN public.project_integrations pi ON pi.id = o.project_integration_id AND pi.project_id = o.project_id
  JOIN public.projects pr ON pr.id = o.project_id AND pr.workspace_id = pi.workspace_id AND pr.status = 'active'
  JOIN public.integration_connections ic ON ic.id = pi.connection_id AND ic.workspace_id = pi.workspace_id
  WHERE o.id = p_operation_id AND o.operation_type = 'create'
    AND o.status = 'reconciliation_required'
    AND pi.status = 'connected' AND ic.status = 'connected' AND ic.provider = 'notion'
    AND pi.field_mapping ? 'sync_marker';
  IF v_workspace_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.workspace_members wm WHERE wm.workspace_id = v_workspace_id
      AND wm.user_id = p_actor_id AND wm.role IN ('owner', 'admin')
  ) THEN RAISE EXCEPTION 'Not authorized to retry this Notion create' USING ERRCODE = '42501'; END IF;
  UPDATE public.integration_sync_operations SET status = 'queued', attempt_count = 0,
    safe_error_code = NULL, completed_at = NULL, updated_at = clock_timestamp()
  WHERE id = p_operation_id AND status = 'reconciliation_required';
  IF NOT FOUND THEN RAISE EXCEPTION 'Notion create is not ready for review' USING ERRCODE = '55000'; END IF;
  INSERT INTO public.audit_log (workspace_id, actor_id, action, target_type, target_id, metadata)
  VALUES (v_workspace_id, p_actor_id, 'integration.notion.create.retry', 'integration_operation', p_operation_id,
    jsonb_build_object('requires_manual_marker_check', true));
END;
$$;

REVOKE ALL ON FUNCTION public.apply_notion_sync_batch(uuid, uuid, jsonb, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_notion_sync_batch(uuid, uuid, jsonb, boolean, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.resolve_notion_task_conflict(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_notion_task_conflict(uuid, uuid, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.claim_notion_operations(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_notion_operations(uuid, uuid, integer) TO service_role;
REVOKE ALL ON FUNCTION public.complete_notion_operation(uuid, uuid, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_notion_operation(uuid, uuid, text, text, text, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.retry_notion_create(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retry_notion_create(uuid, uuid) TO service_role;
