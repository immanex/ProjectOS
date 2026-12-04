-- Run against a development Supabase database with:
-- npx supabase db query --remote=<project-ref> --file scripts/verify-bulk-resource-grants.sql
-- The test grants one existing page inside a transaction and rolls it back.
BEGIN;

CREATE TEMP TABLE _bulk_resource_grant_fixture ON COMMIT DROP AS
SELECT
  ir.id AS resource_id,
  ir.connection_id,
  ir.workspace_id,
  CASE
    WHEN ic.connection_scope = 'personal' THEN ic.owner_user_id
    ELSE (
      SELECT wm.user_id
      FROM public.workspace_members wm
      WHERE wm.workspace_id = ic.workspace_id AND wm.role IN ('owner', 'admin')
      ORDER BY CASE wm.role WHEN 'owner' THEN 0 ELSE 1 END
      LIMIT 1
    )
  END AS authorized_user_id
FROM public.integration_resources ir
JOIN public.integration_connections ic
  ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
WHERE ir.resource_kind = 'notion_page'
  AND ir.status = 'available'
  AND ic.provider = 'notion'
  AND ic.status = 'connected'
  AND NOT EXISTS (
    SELECT 1 FROM public.integration_resource_grants rg
    WHERE rg.resource_id = ir.id AND rg.audience = 'workspace'
  )
  AND (
    (ic.connection_scope = 'personal' AND ic.owner_user_id IS NOT NULL)
    OR (ic.connection_scope = 'shared' AND EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ic.workspace_id AND wm.role IN ('owner', 'admin')
    ))
  )
ORDER BY ir.discovered_at DESC
LIMIT 1;

GRANT SELECT ON TABLE pg_temp._bulk_resource_grant_fixture TO authenticated;
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_fixture record;
  v_function oid;
  v_grant_count integer;
BEGIN
  SELECT * INTO v_fixture FROM pg_temp._bulk_resource_grant_fixture LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bulk grant verification needs one available, unshared Notion page in the dev project';
  END IF;
  IF v_fixture.authorized_user_id IS NULL THEN
    RAISE EXCEPTION 'Bulk grant verification could not find an authorized connection owner or administrator';
  END IF;

  SELECT pg_catalog.to_regprocedure(
    'public.grant_integration_resources_access(uuid,uuid[],text,uuid)'
  )::oid INTO v_function;
  IF v_function IS NULL THEN
    RAISE EXCEPTION 'Bulk grant RPC is missing';
  END IF;
  IF NOT (SELECT p.prosecdef AND p.proconfig @> ARRAY['search_path=""']
          FROM pg_catalog.pg_proc p WHERE p.oid = v_function) THEN
    RAISE EXCEPTION 'Bulk grant RPC must be SECURITY DEFINER with an empty search_path';
  END IF;
  IF NOT has_function_privilege('authenticated', v_function, 'EXECUTE')
     OR has_function_privilege('anon', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION 'Bulk grant RPC must be executable by authenticated users only';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.integration_resource_grants', 'SELECT')
     OR has_table_privilege('authenticated', 'public.integration_resource_grants', 'INSERT') THEN
    RAISE EXCEPTION 'Resource grants must be readable under RLS and not directly writable';
  END IF;
  IF NOT (SELECT c.relrowsecurity
          FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relname = 'integration_resource_grants') THEN
    RAISE EXCEPTION 'Resource grants must have row-level security enabled';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_fixture.authorized_user_id::text, true);
  v_grant_count := public.grant_integration_resources_access(
    v_fixture.connection_id, ARRAY[v_fixture.resource_id], 'workspace', NULL
  );
  IF v_grant_count <> 1 OR NOT EXISTS (
    SELECT 1 FROM public.integration_resource_grants rg
    WHERE rg.resource_id = v_fixture.resource_id AND rg.audience = 'workspace'
  ) THEN
    RAISE EXCEPTION 'Authorized resource owner/admin could not share the page';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
  BEGIN
    PERFORM public.grant_integration_resources_access(
      v_fixture.connection_id, ARRAY[v_fixture.resource_id], 'workspace', NULL
    );
    RAISE EXCEPTION 'Unauthorized user unexpectedly shared the page' USING ERRCODE = 'P0001';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM <> 'Invalid or unauthorized bulk integration resource grant' THEN
      RAISE;
    END IF;
  END;

  RAISE NOTICE 'Bulk resource grant permission checks passed; transaction will roll back.';
END;
$$;

ROLLBACK;
