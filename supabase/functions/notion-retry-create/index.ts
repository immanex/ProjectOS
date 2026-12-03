import { getCorsHeaders, jsonResponse, optionsResponse, readJsonBody, isUuid } from "../_shared/ai.ts";
import { authorizeProjectAdmin, getNotionContext, notionPostWithContext } from "../_shared/notion-auth.ts";
import { NotionApiError } from "../_shared/notion.ts";

type SearchResult = { id?: string };
type PageResult<T> = { results?: T[]; has_more?: boolean };

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 6_000);
  if (!body || !isUuid(body.workspaceId) || !isUuid(body.projectId) || !isUuid(body.projectIntegrationId)
    || !isUuid(body.operationId) || body.confirmNoMatchingPage !== true) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  const authorized = await authorizeProjectAdmin(request, body.workspaceId, body.projectId);
  if (!authorized) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const { data: mapping, error: mappingError } = await authorized.client.from("project_integrations")
    .select("id, connection_id, external_source_id, field_mapping, status")
    .eq("id", body.projectIntegrationId)
    .eq("project_id", body.projectId)
    .maybeSingle();
  if (mappingError || !mapping || mapping.status !== "connected") return jsonResponse(request, { error: "MAPPING_UNAVAILABLE" }, 404);
  const fieldMapping = mapping.field_mapping as Record<string, unknown>;
  const markerPropertyId = fieldMapping.sync_marker;
  if (typeof markerPropertyId !== "string") return jsonResponse(request, { error: "CREATE_MARKER_NOT_CONFIGURED" }, 409);
  const context = await getNotionContext(request, body.workspaceId, mapping.connection_id, body.projectId);
  if (!context) return jsonResponse(request, { error: "CONNECTION_UNAVAILABLE" }, 403);

  const { data: operation, error: operationError } = await context.service.from("integration_sync_operations")
    .select("id, local_operation_key, operation_type, status")
    .eq("id", body.operationId)
    .eq("project_integration_id", mapping.id)
    .eq("operation_type", "create")
    .maybeSingle();
  if (operationError || !operation || operation.status !== "reconciliation_required") return jsonResponse(request, { error: "CREATE_REVIEW_UNAVAILABLE" }, 404);
  try {
    const marker = `projectos:${operation.local_operation_key}`;
    const matches = await notionPostWithContext<PageResult<SearchResult>>(context,
      `data_sources/${encodeURIComponent(mapping.external_source_id)}/query`,
      { filter: { property: markerPropertyId, rich_text: { equals: marker } }, page_size: 2 },
    );
    if (matches.has_more || (matches.results?.length ?? 0) > 1) return jsonResponse(request, { error: "DUPLICATE_MARKERS_REQUIRE_MANUAL_CLEANUP" }, 409);
    const { error } = await context.service.rpc("retry_notion_create", {
      p_actor_id: context.userId,
      p_operation_id: operation.id,
    });
    if (error) return jsonResponse(request, { error: "CREATE_RETRY_QUEUE_FAILED" }, 409);
    return jsonResponse(request, {
      queued: true,
      matchingMarkerFound: (matches.results?.length ?? 0) === 1,
      message: (matches.results?.length ?? 0) === 1
        ? "A matching marker exists. Run sync to link the existing Notion page."
        : "No marker was found in this check. The operation is queued for one reviewed retry; run sync to continue.",
    });
  } catch (error) {
    const code = error instanceof NotionApiError ? error.code : "NOTION_MARKER_CHECK_FAILED";
    if (code === "PROVIDER_ACCESS_REVOKED") {
      await context.client.rpc("mark_notion_connection_error", {
        p_connection_id: context.connectionId,
        p_safe_error_code: "provider_access_revoked",
      });
    }
    return jsonResponse(request, { error: code }, 502);
  }
});
