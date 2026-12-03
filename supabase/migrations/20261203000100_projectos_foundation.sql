-- ProjectOS foundation. Exposed tables receive RLS and narrow grants in this
-- migration so no feature is introduced in an unprotected intermediate state.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 100),
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  description text CHECK (description IS NULL OR length(description) <= 1000),
  owner_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  assistant_disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.workspace_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, user_id)
);
CREATE UNIQUE INDEX workspace_members_one_owner_idx
  ON public.workspace_members (workspace_id) WHERE role = 'owner';
CREATE INDEX workspace_members_user_idx ON public.workspace_members (user_id, workspace_id);
CREATE INDEX workspaces_owner_idx ON public.workspaces (owner_id);

CREATE TABLE public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  description text CHECK (description IS NULL OR length(description) <= 2000),
  color text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  visibility text NOT NULL DEFAULT 'workspace-visible'
    CHECK (visibility IN ('workspace-visible', 'private')),
  start_date date,
  deadline date,
  creator_id uuid NOT NULL REFERENCES auth.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, workspace_id)
);
CREATE INDEX projects_workspace_status_idx ON public.projects (workspace_id, status);

CREATE TABLE public.project_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  added_by uuid NOT NULL REFERENCES auth.users (id),
  added_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, user_id),
  UNIQUE (id, project_id)
);
CREATE INDEX project_members_user_idx ON public.project_members (user_id, project_id);

CREATE TABLE public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES auth.users (id),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000 AND length(btrim(body)) > 0),
  source_message_id uuid,
  project_sequence bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (id, project_id),
  UNIQUE (project_id, project_sequence),
  FOREIGN KEY (source_message_id, project_id)
    REFERENCES public.messages (id, project_id) ON DELETE RESTRICT
);
CREATE INDEX messages_project_sequence_idx ON public.messages (project_id, project_sequence);

CREATE TABLE public.integration_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (length(btrim(provider)) BETWEEN 1 AND 80),
  provider_account_id text,
  status text NOT NULL DEFAULT 'disconnected'
    CHECK (status IN ('connected', 'disconnected', 'error')),
  connected_by uuid REFERENCES auth.users (id),
  connected_at timestamptz,
  disconnected_at timestamptz,
  last_sync_at timestamptz,
  safe_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, workspace_id)
);
CREATE INDEX integration_connections_workspace_idx
  ON public.integration_connections (workspace_id, provider);

CREATE TABLE public.project_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  external_source_id text NOT NULL CHECK (length(btrim(external_source_id)) > 0),
  field_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'connected'
    CHECK (status IN ('connected', 'disconnected', 'error')),
  last_successful_sync_at timestamptz,
  safe_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, workspace_id)
    REFERENCES public.projects (id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (connection_id, workspace_id)
    REFERENCES public.integration_connections (id, workspace_id) ON DELETE CASCADE,
  UNIQUE (connection_id, project_id, external_source_id),
  UNIQUE (id, project_id)
);
CREATE INDEX project_integrations_project_idx ON public.project_integrations (project_id);

CREATE TABLE public.tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 150),
  description text CHECK (description IS NULL OR length(description) <= 10000),
  assignee_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
  status text NOT NULL DEFAULT 'todo'
    CHECK (status IN ('todo', 'in_progress', 'in_review', 'completed')),
  deadline date,
  completed_at timestamptz,
  creator_id uuid NOT NULL REFERENCES auth.users (id),
  source_message_id uuid,
  project_integration_id uuid,
  external_record_id text,
  is_external boolean NOT NULL DEFAULT false,
  sync_status text CHECK (sync_status IN (
    'synced', 'pending', 'failed', 'conflict', 'disconnected', 'missing',
    'uncertain', 'reconciliation_required', 'deleted_externally'
  )),
  remote_modified_at timestamptz,
  last_successful_sync_at timestamptz,
  last_synced_snapshot jsonb,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, workspace_id)
    REFERENCES public.projects (id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (source_message_id, project_id)
    REFERENCES public.messages (id, project_id) ON DELETE RESTRICT,
  FOREIGN KEY (project_integration_id, project_id)
    REFERENCES public.project_integrations (id, project_id) ON DELETE RESTRICT,
  UNIQUE (id, project_id),
  CHECK ((status = 'completed' AND completed_at IS NOT NULL)
      OR (status <> 'completed' AND completed_at IS NULL)),
  CHECK ((is_external = false AND project_integration_id IS NULL
          AND external_record_id IS NULL AND sync_status IS NULL)
      OR (is_external = true AND project_integration_id IS NOT NULL
          AND external_record_id IS NOT NULL AND sync_status IS NOT NULL))
);
CREATE INDEX tasks_project_status_idx ON public.tasks (project_id, status) WHERE deleted_at IS NULL;
CREATE INDEX tasks_workspace_assignee_idx ON public.tasks (workspace_id, assignee_id)
  WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX tasks_external_identity_idx
  ON public.tasks (project_integration_id, external_record_id)
  WHERE project_integration_id IS NOT NULL AND external_record_id IS NOT NULL;

CREATE TABLE public.decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 150),
  rationale text NOT NULL CHECK (length(btrim(rationale)) BETWEEN 1 AND 10000),
  author_id uuid NOT NULL REFERENCES auth.users (id),
  source_message_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  FOREIGN KEY (source_message_id, project_id)
    REFERENCES public.messages (id, project_id) ON DELETE RESTRICT
);
CREATE INDEX decisions_project_created_idx ON public.decisions (project_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE public.files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  uploader_id uuid NOT NULL REFERENCES auth.users (id),
  original_name text NOT NULL CHECK (length(btrim(original_name)) BETWEEN 1 AND 255),
  storage_path text NOT NULL UNIQUE,
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  verified_mime_type text NOT NULL CHECK (verified_mime_type IN (
    'application/pdf', 'text/plain', 'text/markdown', 'image/png', 'image/jpeg'
  )),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  FOREIGN KEY (project_id, workspace_id)
    REFERENCES public.projects (id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX files_project_idx ON public.files (project_id) WHERE deleted_at IS NULL;

CREATE TABLE public.integration_credentials (
  connection_id uuid PRIMARY KEY REFERENCES public.integration_connections (id) ON DELETE CASCADE,
  ciphertext bytea NOT NULL,
  nonce bytea NOT NULL CHECK (octet_length(nonce) = 12),
  authentication_tag bytea NOT NULL CHECK (octet_length(authentication_tag) = 16),
  key_version text NOT NULL,
  token_type text NOT NULL DEFAULT 'bearer',
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.integration_sync_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  project_integration_id uuid NOT NULL,
  task_id uuid,
  operation_type text NOT NULL CHECK (operation_type IN ('create', 'update', 'refresh', 'delete')),
  local_operation_key uuid NOT NULL UNIQUE,
  request_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'uncertain', 'reconciliation_required')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  safe_error_code text,
  external_record_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  FOREIGN KEY (project_integration_id, project_id)
    REFERENCES public.project_integrations (id, project_id) ON DELETE CASCADE,
  FOREIGN KEY (task_id, project_id)
    REFERENCES public.tasks (id, project_id) ON DELETE SET NULL (task_id)
);
CREATE INDEX integration_operations_pending_idx
  ON public.integration_sync_operations (status, created_at)
  WHERE status IN ('queued', 'uncertain', 'reconciliation_required');

CREATE TABLE public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  action text NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 100),
  target_type text,
  target_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_workspace_created_idx ON public.audit_log (workspace_id, created_at DESC);

CREATE TABLE public.workspace_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  normalized_email text NOT NULL CHECK (normalized_email = lower(btrim(normalized_email))),
  token_hash text NOT NULL UNIQUE,
  invited_by uuid NOT NULL REFERENCES auth.users (id),
  role text NOT NULL DEFAULT 'member' CHECK (role = 'member'),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX workspace_invitations_pending_idx
  ON public.workspace_invitations (workspace_id, normalized_email) WHERE accepted_at IS NULL;

CREATE TABLE private.ai_rate_limits (
  workspace_id uuid NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  PRIMARY KEY (workspace_id, user_id, window_start)
);
CREATE TABLE private.write_rate_events (
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX write_rate_events_user_time_idx ON private.write_rate_events (user_id, created_at);
CREATE TABLE private.project_stream_counters (
  project_id uuid PRIMARY KEY REFERENCES public.projects (id) ON DELETE CASCADE,
  last_sequence bigint NOT NULL DEFAULT 0 CHECK (last_sequence >= 0)
);
REVOKE ALL ON ALL TABLES IN SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE TABLE public.oauth_states (
  state_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  provider text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION private.is_workspace_member(p_workspace_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.workspace_members wm
    WHERE wm.workspace_id = p_workspace_id AND wm.user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION private.has_workspace_role(p_workspace_id uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.workspace_members wm
    WHERE wm.workspace_id = p_workspace_id
      AND wm.user_id = auth.uid()
      AND wm.role = ANY (p_roles)
  );
$$;

CREATE OR REPLACE FUNCTION private.can_access_project(p_project_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.projects pr
    JOIN public.workspace_members wm
      ON wm.workspace_id = pr.workspace_id AND wm.user_id = auth.uid()
    WHERE pr.id = p_project_id
      AND (
        pr.visibility = 'workspace-visible'
        OR EXISTS (
          SELECT 1 FROM public.project_members pm
          WHERE pm.project_id = pr.id AND pm.user_id = auth.uid()
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION private.can_manage_project_members(p_project_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project_id
      AND private.has_workspace_role(pr.workspace_id, ARRAY['owner', 'admin'])
  );
$$;

CREATE OR REPLACE FUNCTION private.is_project_participant(p_project_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.projects pr
    JOIN public.workspace_members wm
      ON wm.workspace_id = pr.workspace_id AND wm.user_id = p_user_id
    WHERE pr.id = p_project_id
      AND (
        pr.visibility = 'workspace-visible'
        OR EXISTS (
          SELECT 1 FROM public.project_members pm
          WHERE pm.project_id = pr.id AND pm.user_id = p_user_id
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION private.can_read_profile(p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() = p_user_id OR EXISTS (
    SELECT 1
    FROM public.workspace_members mine
    JOIN public.workspace_members theirs ON theirs.workspace_id = mine.workspace_id
    WHERE mine.user_id = auth.uid() AND theirs.user_id = p_user_id
  );
$$;

CREATE OR REPLACE FUNCTION private.check_workspace_owner_consistency()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_expected_owner uuid;
  v_role_owner uuid;
BEGIN
  IF TG_TABLE_NAME = 'workspaces' THEN
    v_workspace_id := COALESCE(NEW.id, OLD.id);
  ELSE
    v_workspace_id := COALESCE(NEW.workspace_id, OLD.workspace_id);
  END IF;
  SELECT w.owner_id INTO v_expected_owner
  FROM public.workspaces w WHERE w.id = v_workspace_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT wm.user_id INTO v_role_owner
  FROM public.workspace_members wm
  WHERE wm.workspace_id = v_workspace_id AND wm.role = 'owner';
  IF v_role_owner IS DISTINCT FROM v_expected_owner THEN
    RAISE EXCEPTION 'Workspace owner membership is inconsistent' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER workspace_owner_consistency_from_workspace
  AFTER INSERT OR UPDATE OR DELETE ON public.workspaces
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION private.check_workspace_owner_consistency();
CREATE CONSTRAINT TRIGGER workspace_owner_consistency_from_member
  AFTER INSERT OR UPDATE OR DELETE ON public.workspace_members
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION private.check_workspace_owner_consistency();

CREATE OR REPLACE FUNCTION private.record_audit_event(
  p_workspace_id uuid, p_action text, p_target_type text, p_target_id uuid, p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.audit_log (workspace_id, actor_id, action, target_type, target_id, metadata)
  VALUES (
    p_workspace_id, auth.uid(), p_action, p_target_type, p_target_id,
    COALESCE(p_metadata, '{}'::jsonb) - 'token' - 'secret' - 'credential' - 'message_body'
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.consume_write_rate_limit()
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
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text, 0));
  DELETE FROM private.write_rate_events
  WHERE user_id = v_user_id AND created_at < clock_timestamp() - interval '2 minutes';
  SELECT count(*) INTO v_count
  FROM private.write_rate_events
  WHERE user_id = v_user_id AND created_at >= clock_timestamp() - interval '60 seconds';
  IF v_count >= 60 THEN
    RAISE EXCEPTION 'Write rate limit exceeded' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO private.write_rate_events (user_id) VALUES (v_user_id);
END;
$$;

CREATE OR REPLACE FUNCTION private.enforce_write_rate_limit()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.consume_write_rate_limit();
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_write_rate_limit
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.enforce_write_rate_limit();
CREATE TRIGGER projects_write_rate_limit
  BEFORE INSERT OR UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION private.enforce_write_rate_limit();

CREATE OR REPLACE FUNCTION private.prepare_message_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authenticated user required' USING ERRCODE = '28000'; END IF;
    NEW.sender_id := auth.uid();
    SELECT pr.status INTO v_status FROM public.projects pr WHERE pr.id = NEW.project_id;
    IF v_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'Project is not active' USING ERRCODE = '23514';
    END IF;
    INSERT INTO private.project_stream_counters AS counters (project_id, last_sequence)
    VALUES (NEW.project_id, 1)
    ON CONFLICT (project_id) DO UPDATE
      SET last_sequence = counters.last_sequence + 1
    RETURNING last_sequence INTO NEW.project_sequence;
  ELSE
    IF OLD.sender_id <> auth.uid()
       OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
       OR NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.project_sequence IS DISTINCT FROM OLD.project_sequence
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Message identity is immutable' USING ERRCODE = '42501';
    END IF;
    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Deleted messages cannot be edited' USING ERRCODE = '23514';
    END IF;
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      NEW.deleted_at := clock_timestamp();
      NEW.body := '[message deleted]';
    END IF;
  END IF;
  IF length(NEW.body) < 1 OR length(NEW.body) > 5000 OR length(btrim(NEW.body)) = 0 THEN
    RAISE EXCEPTION 'Message must contain 1 to 5000 characters' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.prepare_task_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_project_status text;
BEGIN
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
       OR OLD.last_synced_snapshot IS DISTINCT FROM NEW.last_synced_snapshot THEN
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

CREATE OR REPLACE FUNCTION private.prepare_decision_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authenticated user required' USING ERRCODE = '28000'; END IF;
    NEW.author_id := auth.uid();
    SELECT pr.status INTO v_status FROM public.projects pr WHERE pr.id = NEW.project_id;
    IF v_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'Project is not active' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF OLD.author_id IS DISTINCT FROM auth.uid() AND NOT private.has_workspace_role(
      (SELECT pr.workspace_id FROM public.projects pr WHERE pr.id = OLD.project_id), ARRAY['owner', 'admin']
    ) THEN
      RAISE EXCEPTION 'Not authorized to remove this decision' USING ERRCODE = '42501';
    END IF;
    IF NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.author_id IS DISTINCT FROM OLD.author_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Decision identity is immutable' USING ERRCODE = '42501';
    END IF;
    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Deleted decisions cannot be edited' USING ERRCODE = '23514';
    END IF;
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      NEW.deleted_at := clock_timestamp();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER messages_before_write
  BEFORE INSERT OR UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION private.prepare_message_write();
CREATE TRIGGER messages_write_rate_limit
  BEFORE INSERT OR UPDATE OR DELETE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION private.enforce_write_rate_limit();
CREATE TRIGGER tasks_before_write
  BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION private.prepare_task_write();
CREATE TRIGGER tasks_write_rate_limit
  BEFORE INSERT OR UPDATE OR DELETE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION private.enforce_write_rate_limit();
CREATE TRIGGER decisions_before_write
  BEFORE INSERT OR UPDATE ON public.decisions
  FOR EACH ROW EXECUTE FUNCTION private.prepare_decision_write();
CREATE TRIGGER decisions_write_rate_limit
  BEFORE INSERT OR UPDATE OR DELETE ON public.decisions
  FOR EACH ROW EXECUTE FUNCTION private.enforce_write_rate_limit();

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid := gen_random_uuid();
  v_display_name text;
BEGIN
  v_display_name := left(COALESCE(
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'display_name'), ''),
    NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    'New User'
  ), 100);
  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, v_display_name)
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.workspaces (id, name, owner_id)
  VALUES (v_workspace_id, left(v_display_name, 88) || '''s Workspace', NEW.id);
  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  VALUES (v_workspace_id, NEW.id, 'owner');
  RETURN NEW;
END;
$$;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

CREATE OR REPLACE FUNCTION public.create_workspace(p_name text, p_description text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authenticated user required' USING ERRCODE = '28000'; END IF;
  PERFORM private.consume_write_rate_limit();
  INSERT INTO public.workspaces (name, description, owner_id)
  VALUES (btrim(p_name), NULLIF(btrim(p_description), ''), auth.uid())
  RETURNING id INTO v_workspace_id;
  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  VALUES (v_workspace_id, auth.uid(), 'owner');
  RETURN v_workspace_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_workspace_settings(
  p_workspace_id uuid, p_name text, p_description text DEFAULT NULL, p_assistant_disabled boolean DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.has_workspace_role(p_workspace_id, ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'Not authorized to update this workspace' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  UPDATE public.workspaces
  SET name = btrim(p_name),
      description = NULLIF(btrim(p_description), ''),
      assistant_disabled = COALESCE(p_assistant_disabled, assistant_disabled),
      updated_at = clock_timestamp()
  WHERE id = p_workspace_id;
  PERFORM private.record_audit_event(p_workspace_id, 'workspace.settings.update', 'workspace', p_workspace_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_workspace_owner(p_workspace_id uuid, p_new_owner_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_old_owner uuid;
BEGIN
  IF NOT private.has_workspace_role(p_workspace_id, ARRAY['owner']) THEN
    RAISE EXCEPTION 'Only the current owner can transfer ownership' USING ERRCODE = '42501';
  END IF;
  SELECT owner_id INTO v_old_owner FROM public.workspaces WHERE id = p_workspace_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.workspace_members WHERE workspace_id = p_workspace_id AND user_id = p_new_owner_id) THEN
    RAISE EXCEPTION 'New owner must already belong to the workspace' USING ERRCODE = '23514';
  END IF;
  PERFORM private.consume_write_rate_limit();
  UPDATE public.workspace_members SET role = 'member'
  WHERE workspace_id = p_workspace_id AND user_id = v_old_owner;
  UPDATE public.workspace_members SET role = 'owner'
  WHERE workspace_id = p_workspace_id AND user_id = p_new_owner_id;
  UPDATE public.workspaces SET owner_id = p_new_owner_id, updated_at = clock_timestamp()
  WHERE id = p_workspace_id;
  PERFORM private.record_audit_event(p_workspace_id, 'workspace.owner.transfer', 'member', p_new_owner_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.change_workspace_member_role(
  p_workspace_id uuid, p_target_user_id uuid, p_role text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.has_workspace_role(p_workspace_id, ARRAY['owner'])
     OR p_role NOT IN ('admin', 'member') THEN
    RAISE EXCEPTION 'Not authorized to change this role' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  UPDATE public.workspace_members SET role = p_role
  WHERE workspace_id = p_workspace_id AND user_id = p_target_user_id AND role <> 'owner';
  IF NOT FOUND THEN RAISE EXCEPTION 'Member not found or role cannot be changed' USING ERRCODE = 'P0002'; END IF;
  PERFORM private.record_audit_event(p_workspace_id, 'workspace.member.role_change', 'member', NULL,
    jsonb_build_object('role', p_role));
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_workspace_member(p_workspace_id uuid, p_target_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.has_workspace_role(p_workspace_id, ARRAY['owner', 'admin'])
     OR p_target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Not authorized to remove this member' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.workspace_members
             WHERE workspace_id = p_workspace_id AND user_id = p_target_user_id AND role = 'owner') THEN
    RAISE EXCEPTION 'Workspace ownership must be transferred first' USING ERRCODE = '23514';
  END IF;
  PERFORM private.consume_write_rate_limit();
  DELETE FROM public.project_members pm
  USING public.projects pr
  WHERE pr.id = pm.project_id AND pr.workspace_id = p_workspace_id AND pm.user_id = p_target_user_id;
  DELETE FROM public.workspace_members
  WHERE workspace_id = p_workspace_id AND user_id = p_target_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM private.record_audit_event(p_workspace_id, 'workspace.member.remove', 'member', NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_project(
  p_workspace_id uuid, p_name text, p_description text DEFAULT NULL, p_visibility text DEFAULT 'workspace-visible',
  p_color text DEFAULT NULL, p_start_date date DEFAULT NULL, p_deadline date DEFAULT NULL
)
RETURNS public.projects
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_project public.projects%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT private.has_workspace_role(p_workspace_id, ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'Not authorized to create a project' USING ERRCODE = '42501';
  END IF;
  IF p_visibility NOT IN ('workspace-visible', 'private') THEN
    RAISE EXCEPTION 'Invalid project visibility' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.projects (workspace_id, name, description, visibility, color, start_date, deadline, creator_id)
  VALUES (p_workspace_id, btrim(p_name), NULLIF(btrim(p_description), ''), p_visibility, p_color,
          p_start_date, p_deadline, auth.uid())
  RETURNING * INTO v_project;
  INSERT INTO public.project_members (project_id, user_id, added_by)
  VALUES (v_project.id, auth.uid(), auth.uid());
  PERFORM private.record_audit_event(p_workspace_id, 'project.create', 'project', v_project.id);
  RETURN v_project;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_project_member(p_project_id uuid, p_target_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid;
BEGIN
  SELECT workspace_id INTO v_workspace_id FROM public.projects WHERE id = p_project_id;
  IF v_workspace_id IS NULL
     OR NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin'])
     OR p_target_user_id = auth.uid()
     OR NOT EXISTS (SELECT 1 FROM public.workspace_members
                    WHERE workspace_id = v_workspace_id AND user_id = p_target_user_id) THEN
    RAISE EXCEPTION 'Not authorized to add this project member' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  INSERT INTO public.project_members (project_id, user_id, added_by)
  VALUES (p_project_id, p_target_user_id, auth.uid())
  ON CONFLICT (project_id, user_id) DO NOTHING;
  PERFORM private.record_audit_event(v_workspace_id, 'project.member.add', 'project_member', NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_project_member(p_project_id uuid, p_target_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_workspace_id uuid;
BEGIN
  SELECT workspace_id INTO v_workspace_id FROM public.projects WHERE id = p_project_id;
  IF v_workspace_id IS NULL OR NOT (
    (p_target_user_id = auth.uid() AND private.can_access_project(p_project_id))
    OR (p_target_user_id <> auth.uid()
        AND private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin']))
  ) THEN
    RAISE EXCEPTION 'Not authorized to remove this project member' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  DELETE FROM public.project_members
  WHERE project_id = p_project_id AND user_id = p_target_user_id;
  PERFORM private.record_audit_event(v_workspace_id, 'project.member.remove', 'project_member', NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_workspace_invitation(p_workspace_id uuid, p_email text)
RETURNS TABLE (invitation_id uuid, invitation_token text, invitation_expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_id uuid;
  v_expires timestamptz := clock_timestamp() + interval '7 days';
BEGIN
  IF NOT private.has_workspace_role(p_workspace_id, ARRAY['owner', 'admin'])
     OR p_email IS NULL OR length(btrim(p_email)) > 320 OR position('@' IN p_email) < 2 THEN
    RAISE EXCEPTION 'Not authorized to invite this address' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  INSERT INTO public.workspace_invitations (workspace_id, normalized_email, token_hash, invited_by, expires_at)
  VALUES (p_workspace_id, lower(btrim(p_email)), encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex'),
          auth.uid(), v_expires)
  RETURNING id INTO v_id;
  PERFORM private.record_audit_event(p_workspace_id, 'workspace.member.invite', 'invitation', v_id);
  RETURN QUERY SELECT v_id, v_token, v_expires;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_workspace_invitation(p_token text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text;
  v_workspace_id uuid;
  v_invitation_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_token IS NULL OR length(p_token) < 32 THEN
    RAISE EXCEPTION 'Invalid invitation' USING ERRCODE = '42501';
  END IF;
  SELECT lower(btrim(u.email)) INTO v_email
  FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL;
  IF v_email IS NULL THEN RAISE EXCEPTION 'Verified email required' USING ERRCODE = '42501'; END IF;
  SELECT i.id, i.workspace_id INTO v_invitation_id, v_workspace_id
  FROM public.workspace_invitations i
  WHERE i.token_hash = encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex')
    AND i.normalized_email = v_email AND i.accepted_at IS NULL AND i.expires_at > clock_timestamp()
  FOR UPDATE;
  IF v_invitation_id IS NULL THEN RAISE EXCEPTION 'Invitation is invalid or expired' USING ERRCODE = '42501'; END IF;
  PERFORM private.consume_write_rate_limit();
  UPDATE public.workspace_invitations SET accepted_at = clock_timestamp() WHERE id = v_invitation_id;
  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  VALUES (v_workspace_id, auth.uid(), 'member')
  ON CONFLICT (workspace_id, user_id) DO NOTHING;
  PERFORM private.record_audit_event(v_workspace_id, 'workspace.invitation.accept', 'member', auth.uid());
  RETURN v_workspace_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_ai_rate_limit(p_project_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_window timestamptz := date_trunc('hour', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT private.can_access_project(p_project_id) THEN RETURN false; END IF;
  SELECT pr.workspace_id INTO v_workspace_id FROM public.projects pr WHERE pr.id = p_project_id;
  IF EXISTS (SELECT 1 FROM public.workspaces w
             WHERE w.id = v_workspace_id AND w.assistant_disabled) THEN RETURN false; END IF;
  INSERT INTO private.ai_rate_limits (workspace_id, user_id, window_start, request_count)
  VALUES (v_workspace_id, auth.uid(), v_window, 1)
  ON CONFLICT (workspace_id, user_id, window_start) DO UPDATE
    SET request_count = private.ai_rate_limits.request_count + 1
    WHERE private.ai_rate_limits.request_count < 20
  RETURNING request_count INTO v_count;
  RETURN FOUND;
END;
$$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_sync_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_states ENABLE ROW LEVEL SECURITY;

CREATE POLICY profiles_select ON public.profiles FOR SELECT TO authenticated
  USING (private.can_read_profile(id));
CREATE POLICY profiles_update ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());

CREATE POLICY workspaces_select ON public.workspaces FOR SELECT TO authenticated
  USING (private.is_workspace_member(id));
CREATE POLICY workspaces_insert_deny ON public.workspaces FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY workspaces_update_deny ON public.workspaces FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
CREATE POLICY workspaces_delete_deny ON public.workspaces FOR DELETE TO authenticated USING (false);

CREATE POLICY workspace_members_select ON public.workspace_members FOR SELECT TO authenticated
  USING (private.is_workspace_member(workspace_id));
CREATE POLICY workspace_members_insert_deny ON public.workspace_members FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY workspace_members_update_deny ON public.workspace_members FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
CREATE POLICY workspace_members_delete_deny ON public.workspace_members FOR DELETE TO authenticated USING (false);

CREATE POLICY projects_select ON public.projects FOR SELECT TO authenticated
  USING (private.can_access_project(id));
CREATE POLICY projects_insert_deny ON public.projects FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY projects_update ON public.projects FOR UPDATE TO authenticated
  USING (private.can_access_project(id) AND private.has_workspace_role(workspace_id, ARRAY['owner', 'admin']))
  WITH CHECK (private.can_access_project(id) AND private.has_workspace_role(workspace_id, ARRAY['owner', 'admin']));
CREATE POLICY projects_delete_deny ON public.projects FOR DELETE TO authenticated USING (false);

CREATE POLICY project_members_select ON public.project_members FOR SELECT TO authenticated
  USING (private.can_access_project(project_id));
CREATE POLICY project_members_insert_deny ON public.project_members FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY project_members_update_deny ON public.project_members FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
CREATE POLICY project_members_delete_deny ON public.project_members FOR DELETE TO authenticated USING (false);

CREATE POLICY messages_select ON public.messages FOR SELECT TO authenticated
  USING (private.can_access_project(project_id));
CREATE POLICY messages_insert ON public.messages FOR INSERT TO authenticated
  WITH CHECK (private.can_access_project(project_id) AND EXISTS (
    SELECT 1 FROM public.projects pr WHERE pr.id = project_id AND pr.status = 'active'
  ));
CREATE POLICY messages_update ON public.messages FOR UPDATE TO authenticated
  USING (private.can_access_project(project_id) AND sender_id = auth.uid()
    AND deleted_at IS NULL AND EXISTS (
      SELECT 1 FROM public.projects pr WHERE pr.id = project_id AND pr.status = 'active'
    ))
  WITH CHECK (private.can_access_project(project_id) AND sender_id = auth.uid());
CREATE POLICY messages_delete_deny ON public.messages FOR DELETE TO authenticated USING (false);

CREATE POLICY tasks_select ON public.tasks FOR SELECT TO authenticated
  USING (private.can_access_project(project_id) AND deleted_at IS NULL);
CREATE POLICY tasks_insert ON public.tasks FOR INSERT TO authenticated
  WITH CHECK (private.can_access_project(project_id) AND creator_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = project_id AND pr.status = 'active'));
CREATE POLICY tasks_update ON public.tasks FOR UPDATE TO authenticated
  USING (private.can_access_project(project_id) AND deleted_at IS NULL AND NOT is_external
    AND EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = project_id AND pr.status = 'active'))
  WITH CHECK (private.can_access_project(project_id) AND NOT is_external
    AND EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = project_id AND pr.status = 'active'));
CREATE POLICY tasks_delete_deny ON public.tasks FOR DELETE TO authenticated USING (false);

CREATE POLICY decisions_select ON public.decisions FOR SELECT TO authenticated
  USING (private.can_access_project(project_id) AND deleted_at IS NULL);
CREATE POLICY decisions_insert ON public.decisions FOR INSERT TO authenticated
  WITH CHECK (private.can_access_project(project_id) AND author_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = project_id AND pr.status = 'active'));
CREATE POLICY decisions_update ON public.decisions FOR UPDATE TO authenticated
  USING (private.can_access_project(project_id) AND deleted_at IS NULL
    AND (author_id = auth.uid() OR private.has_workspace_role(
      (SELECT pr.workspace_id FROM public.projects pr WHERE pr.id = project_id), ARRAY['owner', 'admin']))
    AND EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = project_id AND pr.status = 'active'))
  WITH CHECK (private.can_access_project(project_id));
CREATE POLICY decisions_delete_deny ON public.decisions FOR DELETE TO authenticated USING (false);

CREATE POLICY files_select ON public.files FOR SELECT TO authenticated
  USING (private.can_access_project(project_id) AND deleted_at IS NULL);
CREATE POLICY files_insert_deny ON public.files FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY files_update_deny ON public.files FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
CREATE POLICY files_delete_deny ON public.files FOR DELETE TO authenticated USING (false);

CREATE POLICY integration_connections_select ON public.integration_connections FOR SELECT TO authenticated
  USING (private.has_workspace_role(workspace_id, ARRAY['owner', 'admin']));
CREATE POLICY integration_connections_insert_deny ON public.integration_connections FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY integration_connections_update_deny ON public.integration_connections FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
CREATE POLICY integration_connections_delete_deny ON public.integration_connections FOR DELETE TO authenticated USING (false);

CREATE POLICY project_integrations_select ON public.project_integrations FOR SELECT TO authenticated
  USING (private.can_access_project(project_id));
CREATE POLICY project_integrations_insert_deny ON public.project_integrations FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY project_integrations_update_deny ON public.project_integrations FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
CREATE POLICY project_integrations_delete_deny ON public.project_integrations FOR DELETE TO authenticated USING (false);

CREATE POLICY integration_credentials_deny ON public.integration_credentials FOR ALL TO authenticated
  USING (false) WITH CHECK (false);
CREATE POLICY integration_operations_deny ON public.integration_sync_operations FOR ALL TO authenticated
  USING (false) WITH CHECK (false);
CREATE POLICY audit_log_select_owner ON public.audit_log FOR SELECT TO authenticated
  USING (private.has_workspace_role(workspace_id, ARRAY['owner']));
CREATE POLICY audit_log_insert_deny ON public.audit_log FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY audit_log_update_deny ON public.audit_log FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
CREATE POLICY audit_log_delete_deny ON public.audit_log FOR DELETE TO authenticated USING (false);
CREATE POLICY invitations_deny ON public.workspace_invitations FOR ALL TO authenticated
  USING (false) WITH CHECK (false);
CREATE POLICY oauth_states_deny ON public.oauth_states FOR ALL TO authenticated
  USING (false) WITH CHECK (false);

REVOKE ALL ON public.profiles, public.workspaces, public.workspace_members, public.projects,
  public.project_members, public.messages, public.tasks, public.decisions, public.files,
  public.integration_connections, public.project_integrations, public.integration_credentials,
  public.integration_sync_operations, public.audit_log, public.workspace_invitations, public.oauth_states
  FROM anon, authenticated;
GRANT SELECT ON public.profiles, public.workspaces, public.workspace_members, public.projects,
  public.project_members, public.messages, public.tasks, public.decisions, public.files,
  public.integration_connections, public.project_integrations, public.audit_log
  TO authenticated;
GRANT UPDATE (display_name, avatar_url) ON public.profiles TO authenticated;
GRANT UPDATE (name, description, color, status, visibility, start_date, deadline)
  ON public.projects TO authenticated;
GRANT INSERT (project_id, body, source_message_id), UPDATE (body, deleted_at)
  ON public.messages TO authenticated;
GRANT INSERT (project_id, title, description, assignee_id, priority, status, deadline, source_message_id),
  UPDATE (title, description, assignee_id, priority, status, deadline, deleted_at)
  ON public.tasks TO authenticated;
GRANT INSERT (project_id, title, rationale, source_message_id), UPDATE (deleted_at)
  ON public.decisions TO authenticated;

REVOKE ALL ON FUNCTION private.is_workspace_member(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.has_workspace_role(uuid, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_access_project(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_manage_project_members(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.can_read_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_workspace_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.has_workspace_role(uuid, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_access_project(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_read_profile(uuid) TO authenticated;
REVOKE ALL ON FUNCTION private.is_project_participant(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.record_audit_event(uuid, text, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.enforce_write_rate_limit() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.consume_write_rate_limit() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.prepare_message_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.prepare_task_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.prepare_decision_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.check_workspace_owner_consistency() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.create_workspace(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_workspace(text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.update_workspace_settings(uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_workspace_settings(uuid, text, text, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.transfer_workspace_owner(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_workspace_owner(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.change_workspace_member_role(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_workspace_member_role(uuid, uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.remove_workspace_member(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_workspace_member(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.create_project(uuid, text, text, text, text, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_project(uuid, text, text, text, text, date, date) TO authenticated;
REVOKE ALL ON FUNCTION public.add_project_member(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_project_member(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.remove_project_member(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_project_member(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.create_workspace_invitation(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_workspace_invitation(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.accept_workspace_invitation(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_workspace_invitation(text) TO authenticated;
REVOKE ALL ON FUNCTION public.consume_ai_rate_limit(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_ai_rate_limit(uuid) TO authenticated;
