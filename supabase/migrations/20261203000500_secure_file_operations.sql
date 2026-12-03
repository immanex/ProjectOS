CREATE TABLE public.file_cleanup_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid REFERENCES public.files (id) ON DELETE SET NULL,
  project_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  storage_path text NOT NULL UNIQUE CHECK (storage_path ~* '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
  requested_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  safe_error_code text CHECK (safe_error_code IS NULL OR safe_error_code ~ '^[a-z_]{1,80}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE TABLE private.file_upload_rate_events (
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX file_upload_rate_events_user_created_idx
  ON private.file_upload_rate_events (user_id, created_at);
REVOKE ALL ON private.file_upload_rate_events FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.consume_file_upload_rate_limit()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_count integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated user required' USING ERRCODE = '28000';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('file-upload:' || v_user_id::text, 0));
  DELETE FROM private.file_upload_rate_events
  WHERE user_id = v_user_id AND created_at < clock_timestamp() - interval '2 minutes';
  SELECT count(*) INTO v_count FROM private.file_upload_rate_events
  WHERE user_id = v_user_id AND created_at >= clock_timestamp() - interval '60 seconds';
  IF v_count >= 10 THEN
    RAISE EXCEPTION 'File upload rate limit exceeded' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO private.file_upload_rate_events (user_id) VALUES (v_user_id);
  PERFORM private.consume_write_rate_limit();
END;
$$;

CREATE INDEX file_cleanup_pending_idx ON public.file_cleanup_operations (created_at)
  WHERE status = 'queued';
ALTER TABLE public.file_cleanup_operations ENABLE ROW LEVEL SECURITY;
CREATE POLICY file_cleanup_operations_deny ON public.file_cleanup_operations FOR ALL TO authenticated
  USING (false) WITH CHECK (false);
REVOKE ALL ON public.file_cleanup_operations FROM anon, authenticated;
REVOKE ALL ON public.file_cleanup_operations FROM PUBLIC;
GRANT SELECT (id, file_id, project_id, workspace_id, status, attempt_count, safe_error_code, created_at, updated_at, completed_at)
  ON public.file_cleanup_operations TO authenticated;
GRANT SELECT ON public.file_cleanup_operations TO service_role;
GRANT INSERT, SELECT ON public.files TO service_role;
CREATE POLICY file_cleanup_operations_read_own ON public.file_cleanup_operations FOR SELECT TO authenticated
  USING (requested_by = auth.uid() AND private.can_access_project(project_id));

DROP POLICY project_files_read_authorized ON storage.objects;
CREATE POLICY project_files_read_authorized ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'project-files'
    AND EXISTS (
      SELECT 1 FROM public.files f
      WHERE f.storage_path = name AND f.deleted_at IS NULL
        AND private.can_access_project(f.project_id)
    )
  );

CREATE OR REPLACE FUNCTION public.request_file_cleanup(p_file_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_project_id uuid;
  v_workspace_id uuid;
  v_project_status text;
  v_uploader_id uuid;
  v_storage_path text;
  v_file_deleted_at timestamptz;
  v_operation_id uuid;
BEGIN
  SELECT f.project_id, f.workspace_id, pr.status, f.uploader_id, f.storage_path, f.deleted_at
    INTO v_project_id, v_workspace_id, v_project_status, v_uploader_id, v_storage_path, v_file_deleted_at
  FROM public.files f
  JOIN public.projects pr ON pr.id = f.project_id AND pr.workspace_id = f.workspace_id
  WHERE f.id = p_file_id
  FOR UPDATE OF f;
  IF v_project_id IS NULL OR v_project_status IS DISTINCT FROM 'active'
     OR NOT private.can_access_project(v_project_id)
     OR (v_uploader_id IS DISTINCT FROM auth.uid()
       AND NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin'])) THEN
    RAISE EXCEPTION 'Not authorized to remove this file' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  IF v_file_deleted_at IS NULL THEN
    UPDATE public.files SET deleted_at = clock_timestamp() WHERE id = p_file_id;
  END IF;
  INSERT INTO public.file_cleanup_operations AS existing (
    file_id, project_id, workspace_id, storage_path, requested_by, status, updated_at
  ) VALUES (
    p_file_id, v_project_id, v_workspace_id, v_storage_path, auth.uid(), 'queued', clock_timestamp()
  )
  ON CONFLICT (storage_path) DO UPDATE SET
    status = CASE WHEN existing.status = 'succeeded' THEN 'succeeded' ELSE 'queued' END,
    requested_by = COALESCE(existing.requested_by, EXCLUDED.requested_by),
    safe_error_code = NULL,
    updated_at = clock_timestamp()
  RETURNING id INTO v_operation_id;
  PERFORM private.record_audit_event(v_workspace_id, 'file.delete', 'file', p_file_id);
  RETURN v_operation_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.queue_file_cleanup_after_failed_upload(
  p_actor_id uuid, p_project_id uuid, p_workspace_id uuid, p_storage_path text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_operation_id uuid;
  v_file_id uuid;
BEGIN
  -- Service-only callers already authorize uploads. Accept a project that was
  -- deleted concurrently so the resulting orphaned object still gets a job.
  IF auth.role() <> 'service_role' OR p_actor_id IS NULL OR p_project_id IS NULL OR p_workspace_id IS NULL
     OR p_storage_path IS NULL
     OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_actor_id)
     OR p_storage_path !~* ('^' || p_workspace_id::text || '/' || p_project_id::text || '/[0-9a-f-]{36}$')
     OR EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = p_project_id
       AND pr.workspace_id <> p_workspace_id) THEN
    RAISE EXCEPTION 'Invalid file cleanup request' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.files f WHERE f.storage_path = p_storage_path
    AND (f.project_id <> p_project_id OR f.workspace_id <> p_workspace_id)) THEN
    RAISE EXCEPTION 'File cleanup path does not match project' USING ERRCODE = '42501';
  END IF;
  SELECT f.id INTO v_file_id FROM public.files f
  WHERE f.storage_path = p_storage_path AND f.project_id = p_project_id AND f.workspace_id = p_workspace_id
  FOR UPDATE;
  IF v_file_id IS NOT NULL THEN
    UPDATE public.files SET deleted_at = COALESCE(deleted_at, clock_timestamp()) WHERE id = v_file_id;
    INSERT INTO public.audit_log (workspace_id, actor_id, action, target_type, target_id, metadata)
    VALUES (p_workspace_id, p_actor_id, 'file.cleanup', 'file', v_file_id, '{}'::jsonb);
  END IF;
  INSERT INTO public.file_cleanup_operations AS existing (
    file_id, project_id, workspace_id, storage_path, requested_by
  ) VALUES (v_file_id, p_project_id, p_workspace_id, p_storage_path, p_actor_id)
  ON CONFLICT (storage_path) DO UPDATE SET
    file_id = COALESCE(existing.file_id, EXCLUDED.file_id),
    requested_by = COALESCE(existing.requested_by, EXCLUDED.requested_by),
    status = CASE WHEN existing.status = 'succeeded' THEN 'succeeded' ELSE 'queued' END,
    safe_error_code = NULL,
    updated_at = clock_timestamp()
  RETURNING id INTO v_operation_id;
  RETURN v_operation_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_file_cleanup_result(
  p_operation_id uuid, p_success boolean, p_safe_error_code text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_file_id uuid;
BEGIN
  IF auth.role() <> 'service_role' OR p_success IS NULL
     OR (p_safe_error_code IS NOT NULL AND p_safe_error_code !~ '^[a-z_]{1,80}$') THEN
    RAISE EXCEPTION 'Invalid file cleanup result' USING ERRCODE = '42501';
  END IF;
  SELECT file_id INTO v_file_id FROM public.file_cleanup_operations
  WHERE id = p_operation_id AND status <> 'succeeded' FOR UPDATE;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.file_cleanup_operations WHERE id = p_operation_id AND status = 'succeeded') THEN RETURN; END IF;
    RAISE EXCEPTION 'File cleanup operation not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_success THEN
    DELETE FROM public.files WHERE id = v_file_id;
    UPDATE public.file_cleanup_operations SET status = 'succeeded', safe_error_code = NULL,
      completed_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE id = p_operation_id;
  ELSE
    UPDATE public.file_cleanup_operations SET status = 'queued', attempt_count = attempt_count + 1,
      safe_error_code = COALESCE(p_safe_error_code, 'storage_remove_failed'), updated_at = clock_timestamp()
    WHERE id = p_operation_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.request_file_cleanup(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_file_cleanup(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.queue_file_cleanup_after_failed_upload(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_file_cleanup_after_failed_upload(uuid, uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.record_file_cleanup_result(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_file_cleanup_result(uuid, boolean, text) TO service_role;
REVOKE ALL ON FUNCTION public.consume_file_upload_rate_limit() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_file_upload_rate_limit() TO authenticated;
