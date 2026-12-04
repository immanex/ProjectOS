BEGIN;

CREATE TABLE public.assistant_memory_versions (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0)
);

CREATE TABLE public.assistant_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id uuid,
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, workspace_id) REFERENCES public.projects(id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX assistant_conversations_owner_idx
  ON public.assistant_conversations(owner_user_id, workspace_id, project_id, created_at DESC);

CREATE TABLE public.assistant_turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.assistant_conversations(id) ON DELETE CASCADE,
  question text NOT NULL CHECK (length(btrim(question)) BETWEEN 1 AND 4000),
  answer text NOT NULL CHECK (length(btrim(answer)) BETWEEN 1 AND 20000),
  sources jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(sources) = 'array' AND jsonb_array_length(sources) <= 12
      AND pg_column_size(sources) <= 32768),
  permission_revision bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_turns_conversation_idx
  ON public.assistant_turns(conversation_id, created_at DESC);

CREATE OR REPLACE FUNCTION private.bump_assistant_memory_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_workspace_id uuid;
BEGIN
  IF TG_ARGV[0] = 'project' THEN
    SELECT pr.workspace_id INTO v_workspace_id FROM public.projects pr
    WHERE pr.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;
  ELSE
    v_workspace_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.workspace_id ELSE NEW.workspace_id END;
  END IF;
  IF v_workspace_id IS NOT NULL THEN
    INSERT INTO public.assistant_memory_versions(workspace_id, revision)
    VALUES (v_workspace_id, 2)
    ON CONFLICT (workspace_id) DO UPDATE
      SET revision = public.assistant_memory_versions.revision + 1;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER assistant_memory_grants_changed
AFTER INSERT OR UPDATE OR DELETE ON public.integration_resource_grants
FOR EACH ROW EXECUTE FUNCTION private.bump_assistant_memory_revision('workspace');
CREATE TRIGGER assistant_memory_resources_changed
AFTER UPDATE OF status, index_status, connection_id ON public.integration_resources
FOR EACH ROW EXECUTE FUNCTION private.bump_assistant_memory_revision('workspace');
CREATE TRIGGER assistant_memory_connections_changed
AFTER UPDATE OF status, owner_user_id, connection_scope ON public.integration_connections
FOR EACH ROW EXECUTE FUNCTION private.bump_assistant_memory_revision('workspace');
CREATE TRIGGER assistant_memory_workspace_members_changed
AFTER INSERT OR UPDATE OR DELETE ON public.workspace_members
FOR EACH ROW EXECUTE FUNCTION private.bump_assistant_memory_revision('workspace');
CREATE TRIGGER assistant_memory_project_members_changed
AFTER INSERT OR UPDATE OR DELETE ON public.project_members
FOR EACH ROW EXECUTE FUNCTION private.bump_assistant_memory_revision('project');
CREATE TRIGGER assistant_memory_projects_changed
AFTER UPDATE OF status, visibility ON public.projects
FOR EACH ROW EXECUTE FUNCTION private.bump_assistant_memory_revision('workspace');
CREATE TRIGGER assistant_memory_documents_removed
AFTER DELETE ON public.knowledge_documents
FOR EACH ROW EXECUTE FUNCTION private.bump_assistant_memory_revision('workspace');

CREATE OR REPLACE FUNCTION private.stamp_assistant_turn_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_workspace_id uuid;
BEGIN
  SELECT c.workspace_id INTO v_workspace_id FROM public.assistant_conversations c
  WHERE c.id = NEW.conversation_id;
  IF v_workspace_id IS NULL THEN RAISE EXCEPTION 'Conversation unavailable' USING ERRCODE = '42501'; END IF;
  IF NEW.permission_revision IS DISTINCT FROM COALESCE((SELECT v.revision
      FROM public.assistant_memory_versions v WHERE v.workspace_id = v_workspace_id), 1) THEN
    RAISE EXCEPTION 'Conversation permissions changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER assistant_turn_revision_before_insert
BEFORE INSERT ON public.assistant_turns
FOR EACH ROW EXECUTE FUNCTION private.stamp_assistant_turn_revision();

CREATE OR REPLACE FUNCTION private.can_read_assistant_conversation(p_conversation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.assistant_conversations c
    WHERE c.id = p_conversation_id AND c.owner_user_id = auth.uid()
      AND private.is_workspace_member(c.workspace_id)
      AND (c.project_id IS NULL OR EXISTS (
        SELECT 1 FROM public.projects pr WHERE pr.id = c.project_id
          AND pr.workspace_id = c.workspace_id AND pr.status = 'active'
          AND private.can_access_project(pr.id)
      ))
  );
$$;

CREATE OR REPLACE FUNCTION private.can_read_assistant_turn(
  p_conversation_id uuid, p_permission_revision bigint
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.can_read_assistant_conversation(p_conversation_id) AND EXISTS (
    SELECT 1 FROM public.assistant_conversations c
    LEFT JOIN public.assistant_memory_versions v ON v.workspace_id = c.workspace_id
    WHERE c.id = p_conversation_id
      AND p_permission_revision = COALESCE(v.revision, 1)
  );
$$;

CREATE OR REPLACE FUNCTION public.current_assistant_memory_revision(p_workspace_id uuid)
RETURNS bigint LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT private.is_workspace_member(p_workspace_id) THEN
    RAISE EXCEPTION 'Workspace access denied' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((SELECT v.revision FROM public.assistant_memory_versions v
    WHERE v.workspace_id = p_workspace_id), 1);
END;
$$;

ALTER TABLE public.assistant_memory_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_turns ENABLE ROW LEVEL SECURITY;

CREATE POLICY assistant_conversations_select ON public.assistant_conversations
  FOR SELECT TO authenticated USING (
    owner_user_id = auth.uid() AND private.is_workspace_member(workspace_id)
    AND (project_id IS NULL OR EXISTS (
      SELECT 1 FROM public.projects pr WHERE pr.id = project_id
        AND pr.workspace_id = workspace_id AND pr.status = 'active'
        AND private.can_access_project(pr.id)
    ))
  );
CREATE POLICY assistant_conversations_insert ON public.assistant_conversations
  FOR INSERT TO authenticated WITH CHECK (
    owner_user_id = auth.uid() AND private.is_workspace_member(workspace_id)
    AND (project_id IS NULL OR EXISTS (
      SELECT 1 FROM public.projects pr WHERE pr.id = project_id
        AND pr.workspace_id = workspace_id AND pr.status = 'active'
        AND private.can_access_project(pr.id)
    ))
  );
CREATE POLICY assistant_conversations_delete ON public.assistant_conversations
  FOR DELETE TO authenticated USING (
    owner_user_id = auth.uid() AND private.is_workspace_member(workspace_id)
  );
CREATE POLICY assistant_turns_select ON public.assistant_turns
  FOR SELECT TO authenticated USING (private.can_read_assistant_turn(conversation_id, permission_revision));

REVOKE ALL ON public.assistant_memory_versions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.assistant_conversations FROM PUBLIC, anon;
REVOKE ALL ON public.assistant_turns FROM PUBLIC, anon;
GRANT SELECT, INSERT, DELETE ON public.assistant_conversations TO authenticated;
GRANT SELECT ON public.assistant_turns TO authenticated;
REVOKE ALL ON FUNCTION private.bump_assistant_memory_revision() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.stamp_assistant_turn_revision() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.can_read_assistant_conversation(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.can_read_assistant_turn(uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.can_read_assistant_conversation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_read_assistant_turn(uuid, bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.current_assistant_memory_revision(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_assistant_memory_revision(uuid) TO authenticated;

COMMIT;
