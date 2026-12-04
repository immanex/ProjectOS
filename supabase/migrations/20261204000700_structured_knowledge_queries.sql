-- Exact, permission-filtered reads over indexed Notion database rows. The AI
-- selects one of these fixed operations; it cannot submit SQL or provider IDs.
BEGIN;

ALTER TABLE public.knowledge_documents
  ADD COLUMN structured_properties jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(structured_properties) = 'array'
      AND jsonb_array_length(structured_properties) <= 100
      AND pg_column_size(structured_properties) <= 262144),
  ADD COLUMN structured_at timestamptz;

CREATE OR REPLACE FUNCTION public.store_knowledge_document_structured(
  p_actor_id uuid,
  p_job_id uuid,
  p_resource_id uuid,
  p_provider_document_id text,
  p_title text,
  p_canonical_url text,
  p_source_last_edited_at timestamptz,
  p_content_hash text,
  p_chunks jsonb,
  p_properties jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_property jsonb;
  v_result jsonb;
  v_document_id uuid;
BEGIN
  IF jsonb_typeof(p_properties) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_properties) > 100
     OR pg_column_size(p_properties) > 262144 THEN
    RAISE EXCEPTION 'Invalid structured knowledge properties' USING ERRCODE = '22023';
  END IF;
  FOR v_property IN SELECT value FROM jsonb_array_elements(p_properties)
  LOOP
    IF jsonb_typeof(v_property) IS DISTINCT FROM 'object'
       OR length(COALESCE(v_property ->> 'id', '')) NOT BETWEEN 1 AND 300
       OR length(COALESCE(v_property ->> 'name', '')) NOT BETWEEN 1 AND 120
       OR length(COALESCE(v_property ->> 'type', '')) NOT BETWEEN 1 AND 80
       OR length(COALESCE(v_property ->> 'value', '')) NOT BETWEEN 1 AND 10000 THEN
      RAISE EXCEPTION 'Invalid structured knowledge property' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- The existing store function validates actor, connection, resource, job,
  -- chunk limits and provenance. This wrapper updates fields in that same
  -- database transaction; a failure rolls back both writes.
  v_result := public.store_knowledge_document(
    p_actor_id, p_job_id, p_resource_id, p_provider_document_id, p_title,
    p_canonical_url, p_source_last_edited_at, p_content_hash, p_chunks
  );
  v_document_id := (v_result ->> 'document_id')::uuid;
  UPDATE public.knowledge_documents d
  SET structured_properties = p_properties, structured_at = clock_timestamp()
  WHERE d.id = v_document_id AND d.resource_id = p_resource_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Knowledge document was not stored' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_result;
END;
$$;

-- Reuse the exact resource audience selected for the current AI scope. A
-- project question cannot read pages granted only to another project; a
-- workspace question cannot read pages granted only to a project.
CREATE OR REPLACE FUNCTION private.can_query_knowledge_resource_in_scope(
  p_resource_id uuid,
  p_workspace_id uuid,
  p_project_id uuid
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND private.is_workspace_member(p_workspace_id)
    AND (p_project_id IS NULL OR EXISTS (
      SELECT 1 FROM public.projects pr
      WHERE pr.id = p_project_id AND pr.workspace_id = p_workspace_id
        AND pr.status = 'active' AND private.can_access_project(pr.id)
    ))
    AND EXISTS (
      SELECT 1 FROM public.integration_resources ir
      JOIN public.integration_connections ic
        ON ic.id = ir.connection_id AND ic.workspace_id = ir.workspace_id
      WHERE ir.id = p_resource_id AND ir.workspace_id = p_workspace_id
        AND ir.status = 'available'
        AND ic.status = 'connected'
        AND private.user_can_access_integration_resource(ir.id, auth.uid())
        AND (
          (ic.connection_scope = 'personal' AND ic.owner_user_id = auth.uid())
          OR EXISTS (
            SELECT 1 FROM public.integration_resource_grants rg
            WHERE rg.resource_id = ir.id AND rg.workspace_id = p_workspace_id
              AND (rg.audience = 'workspace'
                OR (p_project_id IS NOT NULL AND rg.audience = 'project'
                  AND rg.project_id = p_project_id))
          )
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.list_authorized_knowledge_databases(
  p_workspace_id uuid,
  p_project_id uuid DEFAULT NULL
)
RETURNS TABLE (
  connection_id uuid,
  data_source_id text,
  display_name text,
  source_resource_id uuid,
  canonical_url text,
  authorized_rows bigint,
  indexed_rows bigint,
  structured_rows bigint
)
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
  SELECT ir.connection_id, ir.container_resource_id,
    COALESCE(ds.display_name, 'Notion database'::text),
    COALESCE(ds.id, (array_agg(ir.id ORDER BY ir.id))[1]),
    ds.canonical_url,
    count(ir.id),
    count(d.id) FILTER (WHERE ir.index_status = 'indexed'),
    count(d.id) FILTER (WHERE ir.index_status = 'indexed' AND d.structured_at IS NOT NULL)
  FROM public.integration_resources ir
  LEFT JOIN public.knowledge_documents d
    ON d.resource_id = ir.id AND d.workspace_id = ir.workspace_id
  LEFT JOIN public.integration_resources ds
    ON ds.connection_id = ir.connection_id
      AND ds.resource_kind = 'notion_data_source'
      AND ds.provider_resource_id = ir.container_resource_id
  WHERE ir.workspace_id = p_workspace_id
    AND ir.resource_kind = 'notion_page'
    AND ir.container_resource_id IS NOT NULL
    AND private.can_query_knowledge_resource_in_scope(ir.id, p_workspace_id, p_project_id)
  GROUP BY ir.connection_id, ir.container_resource_id, ds.id, ds.display_name, ds.canonical_url
  ORDER BY count(ir.id) DESC, COALESCE(ds.display_name, 'Notion database'::text);
END;
$$;

CREATE OR REPLACE FUNCTION public.query_authorized_knowledge_rows(
  p_workspace_id uuid,
  p_project_id uuid,
  p_connection_id uuid,
  p_data_source_id text,
  p_filter_kind text DEFAULT 'all',
  p_filter_values text[] DEFAULT ARRAY[]::text[],
  p_priority_values text[] DEFAULT ARRAY[]::text[],
  p_filter_date date DEFAULT NULL,
  p_limit integer DEFAULT 100,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  document_id uuid,
  resource_id uuid,
  title text,
  canonical_url text,
  indexed_at timestamptz,
  structured_properties jsonb,
  total_count bigint,
  dataset_updated_at timestamptz
)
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
  IF p_connection_id IS NULL OR p_data_source_id IS NULL OR p_filter_kind IS NULL
     OR length(p_data_source_id) NOT BETWEEN 1 AND 300
     OR p_filter_kind NOT IN ('all', 'status', 'unfinished', 'priority', 'person', 'deadline_before', 'deadline_after')
     OR p_filter_values IS NULL OR cardinality(p_filter_values) > 8
     OR EXISTS (SELECT 1 FROM unnest(p_filter_values) AS value_item(value)
       WHERE value_item.value IS NULL OR length(value_item.value) NOT BETWEEN 1 AND 80)
     OR p_priority_values IS NULL OR cardinality(p_priority_values) > 8
     OR EXISTS (SELECT 1 FROM unnest(p_priority_values) AS priority_item(value)
       WHERE priority_item.value IS NULL OR length(priority_item.value) NOT BETWEEN 1 AND 80)
     OR (p_filter_kind IN ('status', 'priority', 'person') AND cardinality(p_filter_values) = 0)
     OR (p_filter_kind IN ('deadline_before', 'deadline_after') AND p_filter_date IS NULL)
     OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
     OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Invalid structured knowledge query' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH scoped AS (
    SELECT d.id, d.resource_id, d.title, d.canonical_url, d.indexed_at,
      d.structured_properties, d.updated_at
    FROM public.knowledge_documents d
    JOIN public.integration_resources ir
      ON ir.id = d.resource_id AND ir.workspace_id = d.workspace_id
    WHERE d.workspace_id = p_workspace_id
      AND ir.connection_id = p_connection_id
      AND ir.container_resource_id = p_data_source_id
      AND ir.resource_kind = 'notion_page'
      AND ir.index_status = 'indexed'
      AND private.can_query_knowledge_resource_in_scope(ir.id, p_workspace_id, p_project_id)
      AND (cardinality(p_priority_values) = 0 OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(d.structured_properties) AS priority_prop(value)
        WHERE lower(priority_prop.value ->> 'name') ~ '(priority|urgency|importance)'
          AND lower(priority_prop.value ->> 'value') = ANY (
            SELECT lower(priority_item.value) FROM unnest(p_priority_values) AS priority_item(value))
      ))
      AND (
        p_filter_kind = 'all'
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(d.structured_properties) AS prop(value)
          WHERE (
            p_filter_kind = 'status'
            AND (prop.value ->> 'type' = 'status' OR lower(prop.value ->> 'name') ~ '(status|state|stage|progress)')
            AND lower(prop.value ->> 'value') = ANY (SELECT lower(value_item.value)
              FROM unnest(p_filter_values) AS value_item(value))
          ) OR (
            p_filter_kind = 'unfinished'
            AND (prop.value ->> 'type' = 'status' OR lower(prop.value ->> 'name') ~ '(status|state|stage|progress)')
            AND lower(prop.value ->> 'value') NOT IN ('done', 'completed', 'complete', 'closed', 'cancelled', 'canceled')
          ) OR (
            p_filter_kind = 'priority'
            AND lower(prop.value ->> 'name') ~ '(priority|urgency|importance)'
            AND lower(prop.value ->> 'value') = ANY (SELECT lower(value_item.value)
              FROM unnest(p_filter_values) AS value_item(value))
          ) OR (
            p_filter_kind = 'person'
            AND (prop.value ->> 'type' = 'people' OR lower(prop.value ->> 'name') ~ '(assignee|owner|responsible|assigned)')
            AND EXISTS (SELECT 1 FROM unnest(p_filter_values) AS value_item(value)
              WHERE strpos(lower(prop.value ->> 'value'), lower(value_item.value)) > 0)
          ) OR (
            p_filter_kind = 'deadline_before'
            AND prop.value ->> 'type' = 'date'
            AND lower(prop.value ->> 'name') ~ '(due|deadline|delivery)'
            AND left(prop.value ->> 'value', 10) <= p_filter_date::text
          ) OR (
            p_filter_kind = 'deadline_after'
            AND prop.value ->> 'type' = 'date'
            AND lower(prop.value ->> 'name') ~ '(due|deadline|delivery)'
            AND left(prop.value ->> 'value', 10) >= p_filter_date::text
          )
        )
      )
  )
  SELECT scoped.id, scoped.resource_id, scoped.title, scoped.canonical_url,
    scoped.indexed_at, scoped.structured_properties,
    count(*) OVER () AS total_count,
    max(scoped.updated_at) OVER () AS dataset_updated_at
  FROM scoped
  ORDER BY scoped.title, scoped.id
  LIMIT p_limit OFFSET p_offset;
END;
$$;

CREATE OR REPLACE FUNCTION public.aggregate_authorized_knowledge_rows(
  p_workspace_id uuid,
  p_project_id uuid,
  p_connection_id uuid,
  p_data_source_id text,
  p_group_kind text
)
RETURNS TABLE (field_value text, row_count bigint)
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
  IF p_connection_id IS NULL OR p_data_source_id IS NULL OR p_group_kind IS NULL
     OR length(p_data_source_id) NOT BETWEEN 1 AND 300
     OR p_group_kind NOT IN ('status', 'priority', 'person') THEN
    RAISE EXCEPTION 'Invalid knowledge aggregation' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT COALESCE(NULLIF(field.value, ''), 'Unknown'::text), count(*)
  FROM public.knowledge_documents d
  JOIN public.integration_resources ir
    ON ir.id = d.resource_id AND ir.workspace_id = d.workspace_id
  LEFT JOIN LATERAL (
    SELECT property.value ->> 'value' AS value
    FROM jsonb_array_elements(d.structured_properties) AS property(value)
    WHERE (p_group_kind = 'status'
        AND (property.value ->> 'type' = 'status'
          OR lower(property.value ->> 'name') ~ '(status|state|stage|progress)'))
      OR (p_group_kind = 'priority'
        AND lower(property.value ->> 'name') ~ '(priority|urgency|importance)')
      OR (p_group_kind = 'person'
        AND (property.value ->> 'type' = 'people'
          OR lower(property.value ->> 'name') ~ '(assignee|owner|responsible|assigned)'))
    ORDER BY CASE WHEN property.value ->> 'type' = p_group_kind THEN 0 ELSE 1 END,
      property.value ->> 'name'
    LIMIT 1
  ) field ON true
  WHERE d.workspace_id = p_workspace_id
    AND ir.connection_id = p_connection_id
    AND ir.container_resource_id = p_data_source_id
    AND ir.resource_kind = 'notion_page'
    AND ir.index_status = 'indexed'
    AND private.can_query_knowledge_resource_in_scope(ir.id, p_workspace_id, p_project_id)
  GROUP BY COALESCE(NULLIF(field.value, ''), 'Unknown'::text)
  ORDER BY count(*) DESC, COALESCE(NULLIF(field.value, ''), 'Unknown'::text);
END;
$$;

REVOKE ALL ON FUNCTION public.store_knowledge_document_structured(uuid, uuid, uuid, text, text, text, timestamptz, text, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_knowledge_document_structured(uuid, uuid, uuid, text, text, text, timestamptz, text, jsonb, jsonb)
  TO service_role;
REVOKE ALL ON FUNCTION private.can_query_knowledge_resource_in_scope(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_authorized_knowledge_databases(uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_authorized_knowledge_databases(uuid, uuid)
  TO authenticated;
REVOKE ALL ON FUNCTION public.query_authorized_knowledge_rows(uuid, uuid, uuid, text, text, text[], text[], date, integer, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.query_authorized_knowledge_rows(uuid, uuid, uuid, text, text, text[], text[], date, integer, integer)
  TO authenticated;
REVOKE ALL ON FUNCTION public.aggregate_authorized_knowledge_rows(uuid, uuid, uuid, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aggregate_authorized_knowledge_rows(uuid, uuid, uuid, text, text)
  TO authenticated;

COMMIT;
