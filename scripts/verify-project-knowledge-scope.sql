-- Run against the dev Supabase database with:
-- npx supabase db query --remote=<project-ref> --file scripts/verify-project-knowledge-scope.sql --read-only
-- Uses one existing project-only grant; no source text or persistent data is changed.
BEGIN;

CREATE TEMP TABLE _project_knowledge_scope_fixture ON COMMIT DROP AS
SELECT
  ir.id AS resource_id,
  ir.workspace_id,
  rg.project_id,
  wm.user_id,
  kc.id AS chunk_id,
  terms.term AS query_term
FROM public.integration_resource_grants rg
JOIN public.integration_resources ir ON ir.id = rg.resource_id AND ir.workspace_id = rg.workspace_id
JOIN public.integration_connections ic ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
JOIN public.projects pr ON pr.id = rg.project_id AND pr.workspace_id = rg.workspace_id
JOIN public.workspace_members wm ON wm.workspace_id = ir.workspace_id
JOIN public.knowledge_chunks kc ON kc.resource_id = ir.id AND kc.workspace_id = ir.workspace_id
CROSS JOIN LATERAL unnest(pg_catalog.tsvector_to_array(kc.search_vector)) AS terms(term)
WHERE rg.audience = 'project'
  AND ir.resource_kind = 'notion_page'
  AND ir.status = 'available'
  AND ic.status = 'connected'
  AND ic.connection_scope = 'shared'
  AND pr.status = 'active'
  AND length(terms.term) > 2
  AND private.user_can_access_integration_resource(ir.id, wm.user_id)
  AND (
    pr.visibility = 'workspace-visible'
    OR EXISTS (
      SELECT 1 FROM public.project_members pm
      WHERE pm.project_id = pr.id AND pm.user_id = wm.user_id
    )
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.integration_resource_grants workspace_grant
    WHERE workspace_grant.resource_id = ir.id AND workspace_grant.audience = 'workspace'
  )
ORDER BY ir.updated_at DESC, kc.created_at DESC, wm.user_id
LIMIT 1;

DO $$
DECLARE
  v_fixture record;
BEGIN
  SELECT * INTO v_fixture FROM pg_temp._project_knowledge_scope_fixture LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Scope verification needs an indexed page with a shared-connection project-only grant';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_fixture.user_id::text, true);

  IF EXISTS (
    SELECT 1 FROM public.ai_knowledge_resource_ids(v_fixture.workspace_id, NULL) AS ids(id)
    WHERE ids.id = v_fixture.resource_id
  ) THEN
    RAISE EXCEPTION 'Workspace retrieval included a project-only Notion page';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_knowledge_resource_ids(v_fixture.workspace_id, v_fixture.project_id) AS ids(id)
    WHERE ids.id = v_fixture.resource_id
  ) THEN
    RAISE EXCEPTION 'Project retrieval omitted a page explicitly granted to that project';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.search_knowledge_chunks(
      v_fixture.workspace_id, NULL, v_fixture.query_term, 50
    ) chunk WHERE chunk.id = v_fixture.chunk_id
  ) THEN
    RAISE EXCEPTION 'Workspace keyword search returned a project-only Notion chunk';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.search_knowledge_chunks(
      v_fixture.workspace_id, v_fixture.project_id, v_fixture.query_term, 50
    ) chunk WHERE chunk.id = v_fixture.chunk_id
  ) THEN
    RAISE EXCEPTION 'Project keyword search omitted a matching, authorized Notion chunk';
  END IF;

  RAISE NOTICE 'Project knowledge scope checks passed.';
END;
$$;

ROLLBACK;
