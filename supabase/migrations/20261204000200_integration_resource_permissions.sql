-- Connection ownership and resource-level audience controls.
-- Existing connections keep the prior workspace-managed behavior. Every newly
-- created connection is personal until its owner changes that setting.
BEGIN;

ALTER TABLE public.integration_connections
  ADD COLUMN owner_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  ADD COLUMN connection_scope text NOT NULL DEFAULT 'personal'
    CHECK (connection_scope IN ('personal', 'shared'));

-- Let account deletion orphan a connection cleanly so the owner-null trigger
-- below can revoke credentials for personal connections.
ALTER TABLE public.integration_connections
  DROP CONSTRAINT integration_connections_connected_by_fkey,
  ADD CONSTRAINT integration_connections_connected_by_fkey
    FOREIGN KEY (connected_by) REFERENCES auth.users (id) ON DELETE SET NULL;

UPDATE public.integration_connections
SET owner_user_id = connected_by,
    connection_scope = 'shared'
WHERE owner_user_id IS NULL;

CREATE INDEX integration_connections_owner_idx
  ON public.integration_connections (owner_user_id, workspace_id);

CREATE TABLE public.integration_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces (id) ON DELETE CASCADE,
  connection_id uuid NOT NULL,
  resource_kind text NOT NULL CHECK (length(btrim(resource_kind)) BETWEEN 1 AND 80),
  provider_resource_id text NOT NULL CHECK (length(btrim(provider_resource_id)) BETWEEN 1 AND 300),
  container_resource_id text CHECK (container_resource_id IS NULL OR length(container_resource_id) <= 300),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 300),
  canonical_url text CHECK (canonical_url IS NULL OR canonical_url ~ '^https://'),
  schema_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(schema_snapshot) = 'object' AND pg_column_size(schema_snapshot) <= 65536),
  status text NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'revoked', 'deleted')),
  index_status text NOT NULL DEFAULT 'not_indexed'
    CHECK (index_status IN ('not_indexed', 'queued', 'indexing', 'indexed', 'failed', 'revoked')),
  last_indexed_at timestamptz,
  safe_index_error_code text,
  discovered_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  last_verified_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, workspace_id),
  UNIQUE (connection_id, resource_kind, provider_resource_id),
  FOREIGN KEY (connection_id, workspace_id)
    REFERENCES public.integration_connections (id, workspace_id) ON DELETE CASCADE
);
CREATE INDEX integration_resources_connection_idx
  ON public.integration_resources (connection_id, resource_kind, status);

CREATE TABLE public.integration_resource_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  audience text NOT NULL CHECK (audience IN ('workspace', 'project')),
  project_id uuid,
  approved_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (resource_id, workspace_id)
    REFERENCES public.integration_resources (id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, workspace_id)
    REFERENCES public.projects (id, workspace_id) ON DELETE CASCADE,
  CHECK ((audience = 'workspace' AND project_id IS NULL)
      OR (audience = 'project' AND project_id IS NOT NULL))
);
CREATE UNIQUE INDEX integration_resource_workspace_grant_idx
  ON public.integration_resource_grants (resource_id)
  WHERE audience = 'workspace';
CREATE UNIQUE INDEX integration_resource_project_grant_idx
  ON public.integration_resource_grants (resource_id, project_id)
  WHERE audience = 'project';
CREATE INDEX integration_resource_grants_project_idx
  ON public.integration_resource_grants (project_id, resource_id)
  WHERE audience = 'project';

ALTER TABLE public.integration_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_resource_grants ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION private.can_access_integration_resource(p_resource_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.integration_resources ir
    JOIN public.integration_connections ic
      ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
    WHERE ir.id = p_resource_id
      AND ir.status = 'available'
      AND ic.status = 'connected'
      AND (
        (ic.connection_scope = 'personal' AND ic.owner_user_id = auth.uid()
         AND private.is_workspace_member(ir.workspace_id))
        OR EXISTS (
          SELECT 1
          FROM public.integration_resource_grants rg
          WHERE rg.resource_id = ir.id
            AND rg.workspace_id = ir.workspace_id
            AND (
              (rg.audience = 'workspace' AND private.is_workspace_member(rg.workspace_id))
              OR (rg.audience = 'project' AND private.can_access_project(rg.project_id))
            )
        )
      )
  );
$$;

-- Resource catalog metadata may be managed by a connection owner or workspace
-- administrator. This does not grant access to any indexed page content.
CREATE OR REPLACE FUNCTION private.can_manage_integration_resource(p_resource_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.integration_resources ir
    JOIN public.integration_connections ic
      ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
    WHERE ir.id = p_resource_id
      AND ic.status = 'connected'
      AND private.is_workspace_member(ir.workspace_id)
      AND (
        (ic.connection_scope = 'personal' AND ic.owner_user_id = auth.uid())
        OR (ic.connection_scope = 'shared'
            AND private.has_workspace_role(ir.workspace_id, ARRAY['owner', 'admin']))
      )
  );
$$;

CREATE OR REPLACE FUNCTION private.guard_personal_integration_connection()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Trusted service operations and migrations do not carry an end-user JWT.
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' AND NOT private.is_workspace_member(NEW.workspace_id) THEN
    RAISE EXCEPTION 'Workspace membership required for an integration connection'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.owner_user_id IS NULL THEN NEW.owner_user_id := auth.uid(); END IF;
    IF NEW.connection_scope <> 'personal'
       AND NOT private.has_workspace_role(NEW.workspace_id, ARRAY['owner', 'admin']) THEN
      RAISE EXCEPTION 'Only a workspace administrator can create a shared integration connection'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
    RAISE EXCEPTION 'Integration connection owner is immutable' USING ERRCODE = '42501';
  END IF;

  IF OLD.connection_scope = 'personal' AND OLD.owner_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the connection owner can change a personal integration connection'
      USING ERRCODE = '42501';
  END IF;
  IF OLD.connection_scope = 'personal'
     AND NOT private.is_workspace_member(OLD.workspace_id) THEN
    RAISE EXCEPTION 'Current workspace membership required for a personal integration connection'
      USING ERRCODE = '42501';
  END IF;
  IF OLD.connection_scope = 'shared'
     AND NOT private.has_workspace_role(OLD.workspace_id, ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'Workspace administrator required for a shared integration connection'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.connection_scope IS DISTINCT FROM OLD.connection_scope THEN
    IF OLD.owner_user_id IS DISTINCT FROM auth.uid()
       OR (NEW.connection_scope = 'shared'
           AND NOT private.has_workspace_role(OLD.workspace_id, ARRAY['owner', 'admin'])) THEN
      RAISE EXCEPTION 'Not authorized to change integration connection scope'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
CREATE TRIGGER integration_connections_guard_personal
  BEFORE INSERT OR UPDATE ON public.integration_connections
  FOR EACH ROW EXECUTE FUNCTION private.guard_personal_integration_connection();

CREATE OR REPLACE FUNCTION private.revoke_orphaned_personal_connection()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.owner_user_id IS NOT NULL AND NEW.owner_user_id IS NULL
     AND NEW.connection_scope = 'personal' THEN
    DELETE FROM public.integration_credentials WHERE connection_id = NEW.id;
    DELETE FROM public.integration_resource_grants rg
    USING public.integration_resources ir
    WHERE rg.resource_id = ir.id AND ir.connection_id = NEW.id;
    UPDATE public.project_integrations
    SET status = 'disconnected', safe_error_code = 'owner_removed', updated_at = clock_timestamp()
    WHERE connection_id = NEW.id AND status <> 'disconnected';
    UPDATE public.integration_connections
    SET status = 'disconnected', disconnected_at = clock_timestamp(),
        safe_error_code = 'owner_removed', updated_at = clock_timestamp()
    WHERE id = NEW.id AND status <> 'disconnected';
    PERFORM private.record_audit_event(
      NEW.workspace_id, 'integration.connection.owner_removed', 'integration', NEW.id
    );
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER integration_connections_revoke_orphaned_personal
  AFTER UPDATE OF owner_user_id ON public.integration_connections
  FOR EACH ROW EXECUTE FUNCTION private.revoke_orphaned_personal_connection();

CREATE OR REPLACE FUNCTION private.guard_personal_integration_credentials()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_owner_user_id uuid;
  v_connection_scope text;
  v_connection_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN v_connection_id := OLD.connection_id;
  ELSE v_connection_id := NEW.connection_id;
  END IF;

  SELECT ic.workspace_id, ic.owner_user_id, ic.connection_scope
  INTO v_workspace_id, v_owner_user_id, v_connection_scope
  FROM public.integration_connections ic
  WHERE ic.id = v_connection_id;

  IF v_workspace_id IS NULL
     OR (v_connection_scope = 'shared'
         AND NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin']))
     OR (v_connection_scope = 'personal' AND (v_owner_user_id IS DISTINCT FROM auth.uid()
         OR NOT private.is_workspace_member(v_workspace_id))) THEN
    RAISE EXCEPTION 'Not authorized to change these integration credentials'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER integration_credentials_guard_personal
  BEFORE INSERT OR UPDATE OR DELETE ON public.integration_credentials
  FOR EACH ROW EXECUTE FUNCTION private.guard_personal_integration_credentials();

CREATE OR REPLACE FUNCTION private.guard_personal_project_integration()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner_user_id uuid;
  v_connection_scope text;
  v_connection_status text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  SELECT ic.owner_user_id, ic.connection_scope, ic.status
  INTO v_owner_user_id, v_connection_scope, v_connection_status
  FROM public.integration_connections ic
  WHERE ic.id = NEW.connection_id AND ic.workspace_id = NEW.workspace_id;

  IF v_connection_status IS DISTINCT FROM 'connected'
     OR (v_connection_scope = 'personal' AND (v_owner_user_id IS DISTINCT FROM auth.uid()
         OR NOT private.is_workspace_member(NEW.workspace_id)))
     OR (v_connection_scope = 'shared'
         AND NOT private.has_workspace_role(NEW.workspace_id, ARRAY['owner', 'admin'])) THEN
    RAISE EXCEPTION 'Not authorized to use this integration connection'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;
CREATE TRIGGER project_integrations_guard_personal_connection
  BEFORE INSERT OR UPDATE ON public.project_integrations
  FOR EACH ROW EXECUTE FUNCTION private.guard_personal_project_integration();

DROP POLICY integration_connections_select ON public.integration_connections;
CREATE POLICY integration_connections_select ON public.integration_connections FOR SELECT TO authenticated
  USING (
    (owner_user_id = auth.uid() AND private.is_workspace_member(workspace_id))
    OR (connection_scope = 'shared' AND private.is_workspace_member(workspace_id))
  );

CREATE POLICY integration_resources_select ON public.integration_resources FOR SELECT TO authenticated
  USING (private.can_access_integration_resource(id) OR private.can_manage_integration_resource(id));
CREATE POLICY integration_resources_write_deny ON public.integration_resources FOR ALL TO authenticated
  USING (false) WITH CHECK (false);
CREATE POLICY integration_resource_grants_select ON public.integration_resource_grants FOR SELECT TO authenticated
  USING (private.can_manage_integration_resource(resource_id));
CREATE POLICY integration_resource_grants_write_deny ON public.integration_resource_grants FOR ALL TO authenticated
  USING (false) WITH CHECK (false);

REVOKE ALL ON public.integration_resources, public.integration_resource_grants FROM anon, authenticated;
GRANT SELECT ON public.integration_resources, public.integration_resource_grants TO authenticated;

CREATE OR REPLACE FUNCTION public.set_integration_connection_scope(
  p_connection_id uuid,
  p_scope text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_owner_user_id uuid;
  v_previous_scope text;
BEGIN
  SELECT ic.workspace_id, ic.owner_user_id, ic.connection_scope
  INTO v_workspace_id, v_owner_user_id, v_previous_scope
  FROM public.integration_connections ic
  WHERE ic.id = p_connection_id
  FOR UPDATE;

  IF auth.uid() IS NULL OR v_workspace_id IS NULL
     OR v_owner_user_id IS DISTINCT FROM auth.uid()
     OR NOT private.is_workspace_member(v_workspace_id)
     OR p_scope NOT IN ('personal', 'shared')
     OR (p_scope = 'shared'
         AND NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin'])) THEN
    RAISE EXCEPTION 'Not authorized to change this integration connection scope'
      USING ERRCODE = '42501';
  END IF;

  IF v_previous_scope IS DISTINCT FROM p_scope THEN
    UPDATE public.integration_connections
    SET connection_scope = p_scope, updated_at = clock_timestamp()
    WHERE id = p_connection_id;

    -- Every scope change revokes all audience grants. A later share must be
    -- approved again against the current team and selected resources.
    DELETE FROM public.integration_resource_grants rg
    USING public.integration_resources ir
    WHERE rg.resource_id = ir.id AND ir.connection_id = p_connection_id;
    PERFORM private.record_audit_event(
      v_workspace_id, 'integration.connection.scope_changed', 'integration', p_connection_id,
      jsonb_build_object('scope', p_scope)
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_integration_resources(
  p_connection_id uuid,
  p_resources jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_owner_user_id uuid;
  v_connection_scope text;
  v_connection_status text;
  v_item jsonb;
  v_registered jsonb := '[]'::jsonb;
  v_resource_id uuid;
  v_kind text;
  v_external_id text;
  v_container_id text;
  v_display_name text;
  v_url text;
  v_schema jsonb;
BEGIN
  SELECT ic.workspace_id, ic.owner_user_id, ic.connection_scope, ic.status
  INTO v_workspace_id, v_owner_user_id, v_connection_scope, v_connection_status
  FROM public.integration_connections ic
  WHERE ic.id = p_connection_id;

  IF auth.uid() IS NULL OR v_workspace_id IS NULL OR v_connection_status <> 'connected'
     OR (v_connection_scope = 'personal' AND (v_owner_user_id IS DISTINCT FROM auth.uid()
         OR NOT private.is_workspace_member(v_workspace_id)))
     OR (v_connection_scope = 'shared'
         AND NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin']))
     OR jsonb_typeof(p_resources) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid or unauthorized integration resource catalog'
      USING ERRCODE = '42501';
  END IF;
  IF jsonb_array_length(p_resources) > 200 THEN
    RAISE EXCEPTION 'Integration resource catalog exceeds the maximum page size'
      USING ERRCODE = '22023';
  END IF;
  IF pg_column_size(p_resources) > 1048576 THEN
    RAISE EXCEPTION 'Integration resource catalog exceeds the maximum payload size'
      USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_resources)
  LOOP
    v_kind := NULLIF(btrim(v_item ->> 'resource_kind'), '');
    v_external_id := NULLIF(btrim(v_item ->> 'provider_resource_id'), '');
    v_container_id := NULLIF(btrim(v_item ->> 'container_resource_id'), '');
    v_display_name := NULLIF(btrim(v_item ->> 'display_name'), '');
    v_url := NULLIF(btrim(v_item ->> 'canonical_url'), '');
    v_schema := COALESCE(v_item -> 'schema_snapshot', '{}'::jsonb);

    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR v_kind IS NULL OR length(v_kind) > 80
       OR v_external_id IS NULL OR length(v_external_id) > 300
       OR v_container_id IS NOT NULL AND length(v_container_id) > 300
       OR v_display_name IS NULL OR length(v_display_name) > 300
       OR v_url IS NOT NULL AND v_url !~ '^https://'
       OR jsonb_typeof(v_schema) IS DISTINCT FROM 'object'
       OR pg_column_size(v_schema) > 65536 THEN
      RAISE EXCEPTION 'Invalid integration resource metadata' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.integration_resources (
      workspace_id, connection_id, resource_kind, provider_resource_id,
      container_resource_id, display_name, canonical_url, schema_snapshot,
      status, discovered_by, last_verified_at, updated_at
    ) VALUES (
      v_workspace_id, p_connection_id, v_kind, v_external_id,
      v_container_id, v_display_name, v_url, v_schema,
      'available', auth.uid(), clock_timestamp(), clock_timestamp()
    )
    ON CONFLICT (connection_id, resource_kind, provider_resource_id)
    DO UPDATE SET
      container_resource_id = EXCLUDED.container_resource_id,
      display_name = EXCLUDED.display_name,
      canonical_url = EXCLUDED.canonical_url,
      schema_snapshot = EXCLUDED.schema_snapshot,
      last_verified_at = clock_timestamp(),
      updated_at = clock_timestamp()
    RETURNING id INTO v_resource_id;
    v_registered := v_registered || jsonb_build_array(jsonb_build_object(
      'id', v_resource_id,
      'resource_kind', v_kind,
      'provider_resource_id', v_external_id,
      'display_name', v_display_name,
      'status', (SELECT ir.status FROM public.integration_resources ir WHERE ir.id = v_resource_id),
      'index_status', (SELECT ir.index_status FROM public.integration_resources ir WHERE ir.id = v_resource_id),
      'last_indexed_at', (SELECT ir.last_indexed_at FROM public.integration_resources ir WHERE ir.id = v_resource_id)
    ));
  END LOOP;

  RETURN v_registered;
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_integration_resource_access(
  p_resource_id uuid,
  p_audience text,
  p_project_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_owner_user_id uuid;
  v_connection_scope text;
  v_resource_status text;
  v_grant_id uuid;
BEGIN
  SELECT ir.workspace_id, ic.owner_user_id, ic.connection_scope, ir.status
  INTO v_workspace_id, v_owner_user_id, v_connection_scope, v_resource_status
  FROM public.integration_resources ir
  JOIN public.integration_connections ic
    ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
  WHERE ir.id = p_resource_id AND ic.status = 'connected'
  FOR UPDATE OF ir;

  IF auth.uid() IS NULL OR v_workspace_id IS NULL OR v_resource_status <> 'available'
     OR (v_connection_scope = 'personal' AND (v_owner_user_id IS DISTINCT FROM auth.uid()
         OR NOT private.is_workspace_member(v_workspace_id)))
     OR (v_connection_scope = 'shared'
         AND NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin']))
     OR p_audience NOT IN ('workspace', 'project')
     OR (p_audience = 'workspace' AND p_project_id IS NOT NULL)
     OR (p_audience = 'project' AND (p_project_id IS NULL
         OR NOT private.can_access_project(p_project_id)
         OR NOT EXISTS (
           SELECT 1 FROM public.projects pr
           WHERE pr.id = p_project_id AND pr.workspace_id = v_workspace_id AND pr.status = 'active'
         ))) THEN
    RAISE EXCEPTION 'Invalid or unauthorized integration resource grant'
      USING ERRCODE = '42501';
  END IF;

  PERFORM private.consume_write_rate_limit();
  IF p_audience = 'workspace' THEN
    INSERT INTO public.integration_resource_grants (
      resource_id, workspace_id, audience, project_id, approved_by
    ) VALUES (p_resource_id, v_workspace_id, 'workspace', NULL, auth.uid())
    ON CONFLICT (resource_id) WHERE audience = 'workspace'
    DO UPDATE SET approved_by = EXCLUDED.approved_by, created_at = clock_timestamp()
    RETURNING id INTO v_grant_id;
  ELSE
    INSERT INTO public.integration_resource_grants (
      resource_id, workspace_id, audience, project_id, approved_by
    ) VALUES (p_resource_id, v_workspace_id, 'project', p_project_id, auth.uid())
    ON CONFLICT (resource_id, project_id) WHERE audience = 'project'
    DO UPDATE SET approved_by = EXCLUDED.approved_by, created_at = clock_timestamp()
    RETURNING id INTO v_grant_id;
  END IF;

  PERFORM private.record_audit_event(
    v_workspace_id, 'integration.resource.share', 'integration_resource', p_resource_id,
    jsonb_build_object('audience', p_audience, 'project_id', p_project_id)
  );
  RETURN v_grant_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_integration_resource(p_resource_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_owner_user_id uuid;
  v_scope text;
  v_status text;
BEGIN
  SELECT ir.workspace_id, ic.owner_user_id, ic.connection_scope, ic.status
    INTO v_workspace_id, v_owner_user_id, v_scope, v_status
  FROM public.integration_resources ir
  JOIN public.integration_connections ic
    ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
  WHERE ir.id = p_resource_id
  FOR UPDATE OF ir;

  IF auth.uid() IS NULL OR v_workspace_id IS NULL OR v_status <> 'connected'
     OR (v_scope = 'personal' AND (v_owner_user_id IS DISTINCT FROM auth.uid()
         OR NOT private.is_workspace_member(v_workspace_id)))
     OR (v_scope = 'shared' AND NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin'])) THEN
    RAISE EXCEPTION 'Not authorized to restore this integration resource' USING ERRCODE = '42501';
  END IF;

  UPDATE public.integration_resources
  SET status = 'available', index_status = 'not_indexed', safe_index_error_code = NULL,
      updated_at = clock_timestamp()
  WHERE id = p_resource_id AND status IN ('revoked', 'deleted');
  PERFORM private.record_audit_event(
    v_workspace_id, 'integration.resource.restore', 'integration_resource', p_resource_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_integration_resource_access(
  p_resource_id uuid,
  p_project_id uuid DEFAULT NULL,
  p_audience text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_owner_user_id uuid;
  v_connection_scope text;
BEGIN
  SELECT ir.workspace_id, ic.owner_user_id, ic.connection_scope
  INTO v_workspace_id, v_owner_user_id, v_connection_scope
  FROM public.integration_resources ir
  JOIN public.integration_connections ic
    ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
  WHERE ir.id = p_resource_id
  FOR UPDATE OF ir;

  IF auth.uid() IS NULL OR v_workspace_id IS NULL
     OR (v_connection_scope = 'shared'
         AND NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin']))
     OR (v_connection_scope = 'personal' AND (v_owner_user_id IS DISTINCT FROM auth.uid()
         OR NOT private.is_workspace_member(v_workspace_id)))
     OR p_audience IS NOT NULL AND p_audience NOT IN ('workspace', 'project')
     OR p_audience = 'workspace' AND p_project_id IS NOT NULL
     OR p_audience = 'project' AND p_project_id IS NULL THEN
    RAISE EXCEPTION 'Not authorized to revoke this integration resource'
      USING ERRCODE = '42501';
  END IF;

  PERFORM private.consume_write_rate_limit();
  IF p_project_id IS NULL AND p_audience IS NULL THEN
    DELETE FROM public.integration_resource_grants rg WHERE rg.resource_id = p_resource_id;
  ELSIF p_audience = 'workspace' THEN
    DELETE FROM public.integration_resource_grants rg
    WHERE rg.resource_id = p_resource_id AND rg.audience = 'workspace';
  ELSE
    DELETE FROM public.integration_resource_grants rg
    WHERE rg.resource_id = p_resource_id AND rg.audience = 'project' AND rg.project_id = p_project_id;
  END IF;
  PERFORM private.record_audit_event(
    v_workspace_id, 'integration.resource.revoke', 'integration_resource', p_resource_id,
    jsonb_build_object('project_id', p_project_id, 'audience', p_audience)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_integration_resource(
  p_resource_id uuid,
  p_status text DEFAULT 'revoked'
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_owner_user_id uuid;
  v_connection_scope text;
BEGIN
  SELECT ir.workspace_id, ic.owner_user_id, ic.connection_scope
  INTO v_workspace_id, v_owner_user_id, v_connection_scope
  FROM public.integration_resources ir
  JOIN public.integration_connections ic
    ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
  WHERE ir.id = p_resource_id
  FOR UPDATE OF ir;

  IF auth.uid() IS NULL OR v_workspace_id IS NULL
     OR (v_connection_scope = 'shared'
         AND NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin']))
     OR (v_connection_scope = 'personal' AND (v_owner_user_id IS DISTINCT FROM auth.uid()
         OR NOT private.is_workspace_member(v_workspace_id)))
     OR p_status NOT IN ('revoked', 'deleted') THEN
    RAISE EXCEPTION 'Not authorized to revoke this integration resource'
      USING ERRCODE = '42501';
  END IF;

  PERFORM private.consume_write_rate_limit();
  UPDATE public.integration_resources
  SET status = p_status, updated_at = clock_timestamp()
  WHERE id = p_resource_id;
  DELETE FROM public.integration_resource_grants WHERE resource_id = p_resource_id;
  PERFORM private.record_audit_event(
    v_workspace_id, 'integration.resource.revoke', 'integration_resource', p_resource_id,
    jsonb_build_object('status', p_status)
  );
END;
$$;

REVOKE ALL ON FUNCTION private.can_access_integration_resource(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_access_integration_resource(uuid) TO authenticated;
REVOKE ALL ON FUNCTION private.can_manage_integration_resource(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_manage_integration_resource(uuid) TO authenticated;
REVOKE ALL ON FUNCTION private.guard_personal_integration_connection() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.revoke_orphaned_personal_connection() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.guard_personal_integration_credentials() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.guard_personal_project_integration() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_integration_connection_scope(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_integration_connection_scope(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.register_integration_resources(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_integration_resources(uuid, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.grant_integration_resource_access(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_integration_resource_access(uuid, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.revoke_integration_resource_access(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_integration_resource_access(uuid, uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.revoke_integration_resource(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_integration_resource(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.restore_integration_resource(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_integration_resource(uuid) TO authenticated;

COMMIT;
