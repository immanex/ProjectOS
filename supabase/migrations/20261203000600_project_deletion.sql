-- Let only the authorized delete_project RPC bypass per-row write hooks while it
-- nulls source references and removes a whole project in one transaction.
DROP TRIGGER messages_before_write ON public.messages;
CREATE TRIGGER messages_before_write
  BEFORE INSERT OR UPDATE ON public.messages
  FOR EACH ROW
  WHEN (pg_catalog.current_setting('projectos.project_delete', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION private.prepare_message_write();
DROP TRIGGER messages_write_rate_limit ON public.messages;
CREATE TRIGGER messages_write_rate_limit
  BEFORE INSERT OR UPDATE OR DELETE ON public.messages
  FOR EACH ROW
  WHEN (pg_catalog.current_setting('projectos.project_delete', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION private.enforce_write_rate_limit();

DROP TRIGGER tasks_before_write ON public.tasks;
CREATE TRIGGER tasks_before_write
  BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW
  WHEN (pg_catalog.current_setting('projectos.project_delete', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION private.prepare_task_write();
DROP TRIGGER tasks_write_rate_limit ON public.tasks;
CREATE TRIGGER tasks_write_rate_limit
  BEFORE INSERT OR UPDATE OR DELETE ON public.tasks
  FOR EACH ROW
  WHEN (pg_catalog.current_setting('projectos.project_delete', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION private.enforce_write_rate_limit();

DROP TRIGGER decisions_before_write ON public.decisions;
CREATE TRIGGER decisions_before_write
  BEFORE INSERT OR UPDATE ON public.decisions
  FOR EACH ROW
  WHEN (pg_catalog.current_setting('projectos.project_delete', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION private.prepare_decision_write();
DROP TRIGGER decisions_write_rate_limit ON public.decisions;
CREATE TRIGGER decisions_write_rate_limit
  BEFORE INSERT OR UPDATE OR DELETE ON public.decisions
  FOR EACH ROW
  WHEN (pg_catalog.current_setting('projectos.project_delete', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION private.enforce_write_rate_limit();

DROP POLICY file_cleanup_operations_read_own ON public.file_cleanup_operations;
CREATE POLICY file_cleanup_operations_read_own ON public.file_cleanup_operations FOR SELECT TO authenticated
  USING (
    (requested_by = auth.uid() OR private.has_workspace_role(workspace_id, ARRAY['owner', 'admin']))
    AND EXISTS (SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = file_cleanup_operations.workspace_id AND wm.user_id = auth.uid())
  );

CREATE OR REPLACE FUNCTION public.delete_project(p_project_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_cleanup_count integer := 0;
BEGIN
  SELECT pr.workspace_id INTO v_workspace_id
  FROM public.projects pr WHERE pr.id = p_project_id FOR UPDATE;
  IF v_workspace_id IS NULL
     OR NOT private.can_access_project(p_project_id)
     OR NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'Not authorized to delete this project' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();

  INSERT INTO public.file_cleanup_operations AS existing (
    file_id, project_id, workspace_id, storage_path, requested_by
  )
  SELECT f.id, f.project_id, f.workspace_id, f.storage_path, auth.uid()
  FROM public.files f WHERE f.project_id = p_project_id
  ON CONFLICT (storage_path) DO UPDATE SET
    file_id = COALESCE(existing.file_id, EXCLUDED.file_id),
    requested_by = COALESCE(existing.requested_by, EXCLUDED.requested_by),
    status = CASE WHEN existing.status = 'succeeded' THEN 'succeeded' ELSE 'queued' END,
    safe_error_code = NULL,
    updated_at = clock_timestamp();
  GET DIAGNOSTICS v_cleanup_count = ROW_COUNT;

  PERFORM pg_catalog.set_config('projectos.project_delete', 'on', true);
  UPDATE public.tasks SET source_message_id = NULL
    WHERE project_id = p_project_id AND source_message_id IS NOT NULL;
  UPDATE public.decisions SET source_message_id = NULL
    WHERE project_id = p_project_id AND source_message_id IS NOT NULL;
  UPDATE public.messages SET source_message_id = NULL
    WHERE project_id = p_project_id AND source_message_id IS NOT NULL;
  DELETE FROM public.tasks WHERE project_id = p_project_id;
  DELETE FROM public.decisions WHERE project_id = p_project_id;
  DELETE FROM public.messages WHERE project_id = p_project_id;
  DELETE FROM public.files WHERE project_id = p_project_id;

  PERFORM private.record_audit_event(v_workspace_id, 'project.delete', 'project', p_project_id);
  DELETE FROM public.projects WHERE id = p_project_id;
  RETURN v_cleanup_count;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_project(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_project(uuid) TO authenticated;
