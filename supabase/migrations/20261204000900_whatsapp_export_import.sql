BEGIN;

CREATE TABLE public.whatsapp_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id uuid,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  audience text NOT NULL CHECK (audience IN ('private', 'workspace', 'project')),
  status text NOT NULL DEFAULT 'importing' CHECK (status IN ('importing', 'active')),
  expected_messages integer NOT NULL CHECK (expected_messages BETWEEN 1 AND 10000),
  message_count integer NOT NULL DEFAULT 0 CHECK (message_count BETWEEN 0 AND 10000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  imported_at timestamptz,
  UNIQUE (workspace_id, owner_user_id, source_sha256),
  FOREIGN KEY (project_id, workspace_id) REFERENCES public.projects(id, workspace_id) ON DELETE CASCADE,
  CHECK ((audience = 'project' AND project_id IS NOT NULL)
    OR (audience = 'workspace' AND project_id IS NULL)
    OR audience = 'private')
);
CREATE INDEX whatsapp_imports_scope_idx ON public.whatsapp_imports(workspace_id, project_id, status);

CREATE TABLE public.whatsapp_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL REFERENCES public.whatsapp_imports(id) ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 0 AND 9999),
  sent_at timestamptz NOT NULL,
  sender text NOT NULL CHECK (length(btrim(sender)) BETWEEN 1 AND 100),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 5000),
  search_vector tsvector GENERATED ALWAYS AS
    (to_tsvector('english'::regconfig, sender || ' ' || body)) STORED,
  UNIQUE (import_id, ordinal)
);
CREATE INDEX whatsapp_messages_search_idx ON public.whatsapp_messages USING gin(search_vector);
CREATE INDEX whatsapp_messages_order_idx ON public.whatsapp_messages(import_id, sent_at DESC);

CREATE OR REPLACE FUNCTION private.can_read_whatsapp_import(p_import_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.whatsapp_imports wi
    WHERE wi.id = p_import_id AND wi.status = 'active'
      AND private.is_workspace_member(wi.workspace_id)
      AND (wi.project_id IS NULL OR private.can_access_project(wi.project_id))
      AND (
        wi.owner_user_id = auth.uid()
        OR wi.audience = 'workspace'
        OR wi.audience = 'project' AND private.can_access_project(wi.project_id)
      )
  );
$$;

ALTER TABLE public.whatsapp_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY whatsapp_imports_read ON public.whatsapp_imports
  FOR SELECT TO authenticated USING (private.can_read_whatsapp_import(id));
CREATE POLICY whatsapp_messages_read ON public.whatsapp_messages
  FOR SELECT TO authenticated USING (private.can_read_whatsapp_import(import_id));
REVOKE ALL ON public.whatsapp_imports, public.whatsapp_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.whatsapp_imports, public.whatsapp_messages TO authenticated;
REVOKE ALL ON FUNCTION private.can_read_whatsapp_import(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.can_read_whatsapp_import(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.begin_whatsapp_import(
  p_workspace_id uuid, p_project_id uuid, p_title text,
  p_source_sha256 text, p_audience text, p_expected_messages integer
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_status text; v_expected integer;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_workspace_member(p_workspace_id)
     OR length(btrim(COALESCE(p_title, ''))) NOT BETWEEN 1 AND 200
     OR p_source_sha256 !~ '^[0-9a-f]{64}$'
     OR p_expected_messages NOT BETWEEN 1 AND 10000
     OR p_audience NOT IN ('private', 'workspace', 'project')
     OR (p_audience = 'project' AND p_project_id IS NULL)
     OR (p_audience = 'workspace' AND p_project_id IS NOT NULL)
     OR (p_project_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.projects pr WHERE pr.id = p_project_id
         AND pr.workspace_id = p_workspace_id AND pr.status = 'active'
         AND private.can_access_project(pr.id)
     )) THEN
    RAISE EXCEPTION 'Invalid or unauthorized chat import' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  SELECT id, status, expected_messages INTO v_id, v_status, v_expected
    FROM public.whatsapp_imports
    WHERE workspace_id = p_workspace_id AND owner_user_id = auth.uid()
      AND source_sha256 = p_source_sha256 FOR UPDATE;
  IF v_id IS NOT NULL THEN
    IF v_expected <> p_expected_messages THEN
      RAISE EXCEPTION 'Import fingerprint conflicts with message count' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('import_id', v_id, 'already_imported', v_status = 'active');
  END IF;
  INSERT INTO public.whatsapp_imports(
    workspace_id, owner_user_id, project_id, title, source_sha256, audience, expected_messages
  ) VALUES (
    p_workspace_id, auth.uid(), p_project_id, btrim(p_title), p_source_sha256,
    p_audience, p_expected_messages
  ) RETURNING id INTO v_id;
  PERFORM private.record_audit_event(p_workspace_id, 'whatsapp.import.started', 'whatsapp_import', v_id);
  RETURN jsonb_build_object('import_id', v_id, 'already_imported', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.append_whatsapp_messages(p_import_id uuid, p_messages jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_import public.whatsapp_imports%ROWTYPE; v_message jsonb; v_ordinal integer; v_sent_at timestamptz;
  v_sender text; v_body text; v_existing public.whatsapp_messages%ROWTYPE; v_added integer := 0;
BEGIN
  SELECT * INTO v_import FROM public.whatsapp_imports WHERE id = p_import_id FOR UPDATE;
  IF v_import.id IS NULL OR v_import.owner_user_id IS DISTINCT FROM auth.uid()
     OR NOT private.is_workspace_member(v_import.workspace_id)
     OR (v_import.project_id IS NOT NULL AND NOT private.can_access_project(v_import.project_id))
     OR v_import.status <> 'importing'
     OR jsonb_typeof(p_messages) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_messages) NOT BETWEEN 1 AND 100
     OR pg_column_size(p_messages) > 600000 THEN
    RAISE EXCEPTION 'Invalid or unauthorized chat message batch' USING ERRCODE = '42501';
  END IF;
  FOR v_message IN SELECT value FROM jsonb_array_elements(p_messages) LOOP
    IF jsonb_typeof(v_message) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_message -> 'ordinal') IS DISTINCT FROM 'number'
       OR v_message ->> 'ordinal' !~ '^[0-9]{1,4}$'
       OR (v_message ->> 'ordinal')::integer >= v_import.expected_messages
       OR v_message ->> 'sent_at' !~ '^\d{4}-\d\d-\d\dT'
       OR length(btrim(COALESCE(v_message ->> 'sender', ''))) NOT BETWEEN 1 AND 100
       OR length(btrim(COALESCE(v_message ->> 'body', ''))) NOT BETWEEN 1 AND 5000 THEN
      RAISE EXCEPTION 'Invalid exported chat message' USING ERRCODE = '22023';
    END IF;
    v_ordinal := (v_message ->> 'ordinal')::integer;
    v_sent_at := (v_message ->> 'sent_at')::timestamptz;
    v_sender := btrim(v_message ->> 'sender');
    v_body := btrim(v_message ->> 'body');
    SELECT * INTO v_existing FROM public.whatsapp_messages
      WHERE import_id = p_import_id AND ordinal = v_ordinal;
    IF v_existing.id IS NOT NULL THEN
      IF v_existing.sent_at <> v_sent_at OR v_existing.sender <> v_sender OR v_existing.body <> v_body THEN
        RAISE EXCEPTION 'Import retry conflicts with stored message' USING ERRCODE = '23505';
      END IF;
      CONTINUE;
    END IF;
    INSERT INTO public.whatsapp_messages(import_id, ordinal, sent_at, sender, body)
    VALUES (p_import_id, v_ordinal, v_sent_at, v_sender, v_body);
    v_added := v_added + 1;
  END LOOP;
  UPDATE public.whatsapp_imports SET message_count = (
    SELECT count(*) FROM public.whatsapp_messages WHERE import_id = p_import_id
  ) WHERE id = p_import_id;
  RETURN v_added;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_whatsapp_import(p_import_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_import public.whatsapp_imports%ROWTYPE; v_count integer;
BEGIN
  SELECT * INTO v_import FROM public.whatsapp_imports WHERE id = p_import_id FOR UPDATE;
  IF v_import.id IS NULL OR v_import.owner_user_id IS DISTINCT FROM auth.uid()
     OR NOT private.is_workspace_member(v_import.workspace_id)
     OR (v_import.project_id IS NOT NULL AND NOT private.can_access_project(v_import.project_id)) THEN
    RAISE EXCEPTION 'Chat import unavailable' USING ERRCODE = '42501';
  END IF;
  IF v_import.status = 'active' THEN RETURN v_import.message_count; END IF;
  SELECT count(*) INTO v_count FROM public.whatsapp_messages WHERE import_id = p_import_id;
  IF v_count <> v_import.expected_messages THEN
    RAISE EXCEPTION 'Chat import is incomplete' USING ERRCODE = '22023';
  END IF;
  UPDATE public.whatsapp_imports SET status = 'active', message_count = v_count,
    imported_at = clock_timestamp() WHERE id = p_import_id;
  PERFORM private.record_audit_event(v_import.workspace_id, 'whatsapp.import.completed',
    'whatsapp_import', p_import_id, jsonb_build_object('messages', v_count));
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_whatsapp_import_audience(
  p_import_id uuid, p_audience text, p_project_id uuid DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_import public.whatsapp_imports%ROWTYPE;
BEGIN
  SELECT * INTO v_import FROM public.whatsapp_imports WHERE id = p_import_id FOR UPDATE;
  IF v_import.id IS NULL OR v_import.owner_user_id IS DISTINCT FROM auth.uid()
     OR v_import.status <> 'active' OR NOT private.is_workspace_member(v_import.workspace_id)
     OR p_audience NOT IN ('private', 'workspace', 'project')
     OR (p_audience = 'project' AND p_project_id IS NULL)
     OR (p_audience = 'workspace' AND p_project_id IS NOT NULL)
     OR (p_project_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.projects pr WHERE pr.id = p_project_id
         AND pr.workspace_id = v_import.workspace_id AND pr.status = 'active'
         AND private.can_access_project(pr.id)
     )) THEN
    RAISE EXCEPTION 'Chat audience change denied' USING ERRCODE = '42501';
  END IF;
  UPDATE public.whatsapp_imports SET audience = p_audience, project_id = p_project_id
    WHERE id = p_import_id;
  PERFORM private.record_audit_event(v_import.workspace_id, 'whatsapp.import.audience_changed',
    'whatsapp_import', p_import_id, jsonb_build_object('audience', p_audience));
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_whatsapp_import(p_import_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_import public.whatsapp_imports%ROWTYPE;
BEGIN
  SELECT * INTO v_import FROM public.whatsapp_imports WHERE id = p_import_id FOR UPDATE;
  IF v_import.id IS NULL OR v_import.owner_user_id IS DISTINCT FROM auth.uid()
     OR NOT private.is_workspace_member(v_import.workspace_id) THEN
    RAISE EXCEPTION 'Chat removal denied' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.whatsapp_imports WHERE id = p_import_id;
  PERFORM private.record_audit_event(v_import.workspace_id, 'whatsapp.import.removed',
    'whatsapp_import', p_import_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.search_whatsapp_messages(
  p_workspace_id uuid, p_project_id uuid, p_query text, p_limit integer DEFAULT 20
)
RETURNS TABLE(id uuid, import_id uuid, chat_title text, sender text, body text,
  sent_at timestamptz, relevance real)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_query tsquery;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_workspace_member(p_workspace_id)
     OR length(btrim(COALESCE(p_query, ''))) NOT BETWEEN 1 AND 4000
     OR p_project_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.projects pr WHERE pr.id = p_project_id
         AND pr.workspace_id = p_workspace_id AND pr.status = 'active'
         AND private.can_access_project(pr.id)
     ) THEN RETURN; END IF;
  v_query := pg_catalog.websearch_to_tsquery('english', p_query);
  RETURN QUERY
    SELECT wm.id, wi.id, wi.title, wm.sender, wm.body, wm.sent_at,
      pg_catalog.ts_rank_cd(wm.search_vector, v_query)::real
    FROM public.whatsapp_messages wm
    JOIN public.whatsapp_imports wi ON wi.id = wm.import_id
    WHERE wi.workspace_id = p_workspace_id AND wi.status = 'active'
      AND private.can_read_whatsapp_import(wi.id)
      AND (p_project_id IS NULL OR wi.project_id = p_project_id OR wi.audience = 'workspace')
    ORDER BY (wm.search_vector @@ v_query) DESC,
      pg_catalog.ts_rank_cd(wm.search_vector, v_query) DESC,
      wm.sent_at DESC, wm.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
END;
$$;

CREATE TRIGGER assistant_memory_whatsapp_import_changed
AFTER UPDATE OF audience, project_id, status OR DELETE ON public.whatsapp_imports
FOR EACH ROW EXECUTE FUNCTION private.bump_assistant_memory_revision('workspace');
REVOKE ALL ON FUNCTION public.begin_whatsapp_import(uuid, uuid, text, text, text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.append_whatsapp_messages(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.finish_whatsapp_import(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_whatsapp_import_audience(uuid, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_whatsapp_import(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.search_whatsapp_messages(uuid, uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_whatsapp_import(uuid, uuid, text, text, text, integer),
  public.append_whatsapp_messages(uuid, jsonb), public.finish_whatsapp_import(uuid),
  public.set_whatsapp_import_audience(uuid, text, uuid), public.remove_whatsapp_import(uuid),
  public.search_whatsapp_messages(uuid, uuid, text, integer) TO authenticated;

COMMIT;
