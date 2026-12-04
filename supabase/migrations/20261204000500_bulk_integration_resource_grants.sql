BEGIN;

CREATE OR REPLACE FUNCTION public.grant_integration_resources_access(
  p_connection_id uuid,
  p_resource_ids uuid[],
  p_audience text,
  p_project_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_owner_user_id uuid;
  v_connection_scope text;
  v_resource_count integer;
  v_grant_count integer := 0;
  v_resource_id uuid;
BEGIN
  SELECT ic.workspace_id, ic.owner_user_id, ic.connection_scope
  INTO v_workspace_id, v_owner_user_id, v_connection_scope
  FROM public.integration_connections ic
  WHERE ic.id = p_connection_id AND ic.provider = 'notion' AND ic.status = 'connected';

  IF auth.uid() IS NULL OR v_workspace_id IS NULL
     OR (v_connection_scope = 'personal' AND (v_owner_user_id IS DISTINCT FROM auth.uid()
         OR NOT private.is_workspace_member(v_workspace_id)))
     OR (v_connection_scope = 'shared'
         AND NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin']))
     OR p_audience IS NULL OR p_audience NOT IN ('workspace', 'project')
     OR (p_audience = 'workspace' AND p_project_id IS NOT NULL)
     OR (p_audience = 'project' AND (p_project_id IS NULL
         OR NOT private.can_access_project(p_project_id)
         OR NOT EXISTS (
           SELECT 1 FROM public.projects pr
           WHERE pr.id = p_project_id AND pr.workspace_id = v_workspace_id AND pr.status = 'active'
         )))
     OR p_resource_ids IS NULL OR cardinality(p_resource_ids) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid or unauthorized bulk integration resource grant'
      USING ERRCODE = '42501';
  END IF;

  SELECT count(DISTINCT supplied.resource_id)::integer
  INTO v_resource_count
  FROM unnest(p_resource_ids) AS supplied(resource_id)
  WHERE supplied.resource_id IS NOT NULL;
  IF v_resource_count <> cardinality(p_resource_ids) THEN
    RAISE EXCEPTION 'Bulk resource list must contain unique resource identifiers'
      USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::integer INTO v_resource_count
  FROM public.integration_resources ir
  WHERE ir.id = ANY(p_resource_ids)
    AND ir.connection_id = p_connection_id
    AND ir.workspace_id = v_workspace_id
    AND ir.resource_kind = 'notion_page'
    AND ir.status = 'available';
  IF v_resource_count <> cardinality(p_resource_ids) THEN
    RAISE EXCEPTION 'Bulk grant includes unavailable or unauthorized resources'
      USING ERRCODE = '42501';
  END IF;

  PERFORM private.consume_write_rate_limit();
  IF p_audience = 'workspace' THEN
    FOR v_resource_id IN
      WITH inserted AS (
        INSERT INTO public.integration_resource_grants (
          resource_id, workspace_id, audience, project_id, approved_by
        )
        SELECT ir.id, v_workspace_id, 'workspace', NULL, auth.uid()
        FROM public.integration_resources ir
        WHERE ir.id = ANY(p_resource_ids)
          AND ir.connection_id = p_connection_id
          AND ir.workspace_id = v_workspace_id
          AND ir.resource_kind = 'notion_page'
          AND ir.status = 'available'
        ON CONFLICT (resource_id) WHERE audience = 'workspace' DO NOTHING
        RETURNING resource_id
      )
      SELECT inserted.resource_id FROM inserted
    LOOP
      v_grant_count := v_grant_count + 1;
      PERFORM private.record_audit_event(
        v_workspace_id, 'integration.resource.share', 'integration_resource', v_resource_id,
        jsonb_build_object('audience', 'workspace', 'bulk', true)
      );
    END LOOP;
  ELSE
    FOR v_resource_id IN
      WITH inserted AS (
        INSERT INTO public.integration_resource_grants (
          resource_id, workspace_id, audience, project_id, approved_by
        )
        SELECT ir.id, v_workspace_id, 'project', p_project_id, auth.uid()
        FROM public.integration_resources ir
        WHERE ir.id = ANY(p_resource_ids)
          AND ir.connection_id = p_connection_id
          AND ir.workspace_id = v_workspace_id
          AND ir.resource_kind = 'notion_page'
          AND ir.status = 'available'
        ON CONFLICT (resource_id, project_id) WHERE audience = 'project' DO NOTHING
        RETURNING resource_id
      )
      SELECT inserted.resource_id FROM inserted
    LOOP
      v_grant_count := v_grant_count + 1;
      PERFORM private.record_audit_event(
        v_workspace_id, 'integration.resource.share', 'integration_resource', v_resource_id,
        jsonb_build_object('audience', 'project', 'project_id', p_project_id, 'bulk', true)
      );
    END LOOP;
  END IF;

  RETURN v_grant_count;
END;
$$;

REVOKE ALL ON FUNCTION public.grant_integration_resources_access(uuid, uuid[], text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_integration_resources_access(uuid, uuid[], text, uuid) TO authenticated;

COMMIT;
