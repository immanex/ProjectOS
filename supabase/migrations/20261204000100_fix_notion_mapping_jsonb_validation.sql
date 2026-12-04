CREATE OR REPLACE FUNCTION public.save_notion_mapping(
  p_project_id uuid,
  p_connection_id uuid,
  p_data_source_id text,
  p_field_mapping jsonb
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_workspace_id uuid;
  v_connection_workspace_id uuid;
  v_mapping_id uuid;
  v_field_mapping_count integer;
  v_distinct_property_count integer;
BEGIN
  IF pg_catalog.jsonb_typeof(p_field_mapping) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid or unauthorized Notion project mapping' USING ERRCODE = '42501';
  END IF;

  SELECT count(*), count(DISTINCT entry.value)
    INTO v_field_mapping_count, v_distinct_property_count
  FROM pg_catalog.jsonb_each_text(p_field_mapping) entry;

  SELECT pr.workspace_id INTO v_workspace_id
  FROM public.projects pr
  WHERE pr.id = p_project_id AND pr.status = 'active';
  SELECT ic.workspace_id INTO v_connection_workspace_id
  FROM public.integration_connections ic
  WHERE ic.id = p_connection_id AND ic.provider = 'notion' AND ic.status = 'connected';
  IF v_workspace_id IS NULL
     OR v_workspace_id IS DISTINCT FROM v_connection_workspace_id
     OR NOT private.has_workspace_role(v_workspace_id, ARRAY['owner', 'admin'])
     OR NOT private.can_access_project(p_project_id)
     OR length(btrim(COALESCE(p_data_source_id, ''))) NOT BETWEEN 1 AND 200
     OR v_field_mapping_count NOT BETWEEN 1 AND 6
     OR v_distinct_property_count <> v_field_mapping_count
     OR NULLIF(btrim(p_field_mapping ->> 'title'), '') IS NULL
     OR EXISTS (
       SELECT 1 FROM pg_catalog.jsonb_each(p_field_mapping) entry
       WHERE entry.key NOT IN ('title', 'description', 'status', 'priority', 'deadline', 'sync_marker')
          OR jsonb_typeof(entry.value) IS DISTINCT FROM 'string'
          OR length(btrim(entry.value #>> '{}')) NOT BETWEEN 1 AND 200
     ) THEN
    RAISE EXCEPTION 'Invalid or unauthorized Notion project mapping' USING ERRCODE = '42501';
  END IF;
  PERFORM private.consume_write_rate_limit();
  INSERT INTO public.project_integrations (
    project_id, workspace_id, connection_id, external_source_id, field_mapping,
    status, safe_error_code, updated_at
  ) VALUES (
    p_project_id, v_workspace_id, p_connection_id, btrim(p_data_source_id), p_field_mapping,
    'connected', NULL, clock_timestamp()
  )
  ON CONFLICT (connection_id, project_id, external_source_id) DO UPDATE SET
    field_mapping = EXCLUDED.field_mapping,
    status = 'connected',
    safe_error_code = NULL,
    updated_at = clock_timestamp()
  RETURNING id INTO v_mapping_id;
  PERFORM private.record_audit_event(v_workspace_id, 'integration.notion.map', 'project_integration', v_mapping_id);
  RETURN v_mapping_id;
END;
$$;
