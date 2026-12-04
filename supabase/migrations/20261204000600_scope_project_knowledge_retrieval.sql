BEGIN;

CREATE OR REPLACE FUNCTION public.ai_knowledge_resource_ids(
  p_workspace_id uuid,
  p_project_id uuid DEFAULT NULL
)
RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_workspace_member(p_workspace_id) THEN RETURN; END IF;
  IF p_project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project_id AND pr.workspace_id = p_workspace_id
      AND pr.status = 'active' AND private.can_access_project(pr.id)
  ) THEN RETURN; END IF;

  RETURN QUERY
  SELECT ir.id
  FROM public.integration_resources ir
  JOIN public.integration_connections ic ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
  WHERE ir.workspace_id = p_workspace_id AND ir.status = 'available' AND ic.status = 'connected'
    AND private.user_can_access_integration_resource(ir.id, auth.uid())
    AND (
      (ic.connection_scope = 'personal' AND ic.owner_user_id = auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.integration_resource_grants rg
        WHERE rg.resource_id = ir.id
          AND (rg.audience = 'workspace'
            OR (p_project_id IS NOT NULL AND rg.audience = 'project' AND rg.project_id = p_project_id))
      )
    )
  ORDER BY ir.updated_at DESC
  LIMIT 500;
END;
$$;

CREATE OR REPLACE FUNCTION public.search_knowledge_chunks(
  p_workspace_id uuid,
  p_project_id uuid,
  p_query text,
  p_limit integer DEFAULT 30
)
RETURNS TABLE (
  id uuid,
  document_id uuid,
  content text,
  created_at timestamptz,
  relevance real
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_query tsquery;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_workspace_member(p_workspace_id)
     OR p_query IS NULL OR length(btrim(p_query)) NOT BETWEEN 1 AND 4000 THEN
    RETURN;
  END IF;
  IF p_project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project_id AND pr.workspace_id = p_workspace_id
      AND pr.status = 'active' AND private.can_access_project(pr.id)
  ) THEN
    RETURN;
  END IF;

  v_query := pg_catalog.websearch_to_tsquery('english', btrim(p_query));
  RETURN QUERY
  SELECT kc.id, kc.document_id, kc.content, kc.created_at,
    pg_catalog.ts_rank_cd(kc.search_vector, v_query) AS relevance
  FROM public.knowledge_chunks kc
  JOIN public.integration_resources ir
    ON ir.id = kc.resource_id AND ir.workspace_id = kc.workspace_id
  JOIN public.integration_connections ic
    ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
  WHERE kc.workspace_id = p_workspace_id
    AND ir.status = 'available' AND ic.status = 'connected'
    AND kc.search_vector @@ v_query
    AND private.user_can_access_integration_resource(ir.id, auth.uid())
    AND (
      (ic.connection_scope = 'personal' AND ic.owner_user_id = auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.integration_resource_grants rg
        WHERE rg.resource_id = ir.id
          AND (rg.audience = 'workspace'
            OR (p_project_id IS NOT NULL AND rg.audience = 'project' AND rg.project_id = p_project_id))
      )
    )
  ORDER BY relevance DESC, kc.created_at DESC, kc.id
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 50);
END;
$$;

REVOKE ALL ON FUNCTION public.ai_knowledge_resource_ids(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ai_knowledge_resource_ids(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.search_knowledge_chunks(uuid, uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_knowledge_chunks(uuid, uuid, text, integer) TO authenticated;

COMMIT;
