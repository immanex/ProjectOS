INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'project-files',
  'project-files',
  false,
  10485760,
  ARRAY['application/pdf', 'text/plain', 'text/markdown', 'image/png', 'image/jpeg']::text[]
)
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE OR REPLACE FUNCTION private.storage_path_project_id(p_name text)
RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_project_id uuid;
BEGIN
  v_project_id := (storage.foldername(p_name))[2]::uuid;
  RETURN v_project_id;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.storage_path_project_id(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.storage_path_project_id(text) TO authenticated;

CREATE POLICY project_files_read_authorized ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'project-files'
    AND private.can_access_project(private.storage_path_project_id(name))
  );

-- Browser uploads, object mutation, and object deletion are intentionally denied.
-- The upload and cleanup Edge Functions validate access and use a server-generated path.
CREATE POLICY project_files_insert_deny ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY project_files_update_deny ON storage.objects
  FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
CREATE POLICY project_files_delete_deny ON storage.objects
  FOR DELETE TO authenticated USING (false);

CREATE OR REPLACE FUNCTION private.realtime_topic_project_id(p_topic text)
RETURNS uuid
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_topic ~ '^project:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      THEN substring(p_topic FROM 9)::uuid
    ELSE NULL
  END;
$$;
REVOKE ALL ON FUNCTION private.realtime_topic_project_id(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.realtime_topic_project_id(text) TO authenticated;

-- Private Realtime topics use `project:<uuid>`. Joining is allowed only when
-- the caller currently has the same project access enforced by table RLS.
CREATE POLICY project_topic_read_authorized ON realtime.messages
  FOR SELECT TO authenticated
  USING (
    (SELECT realtime.topic()) LIKE 'project:%'
    AND private.can_access_project(
      private.realtime_topic_project_id((SELECT realtime.topic()))
    )
  );

ALTER PUBLICATION supabase_realtime ADD TABLE public.messages, public.tasks;
