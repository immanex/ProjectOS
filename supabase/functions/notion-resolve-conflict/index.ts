import { getCorsHeaders, jsonResponse, optionsResponse, readJsonBody, isUuid } from "../_shared/ai.ts";
import { authorizeProjectAdmin, getNotionContext, notionRequestWithContext } from "../_shared/notion-auth.ts";
import { getNotionProperties, mapNotionPage, NotionApiError, validateFieldMapping, withMappedPropertyFilters, type NotionFieldMapping } from "../_shared/notion.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 8_000);
  if (!body || !isUuid(body.workspaceId) || !isUuid(body.projectId) || !isUuid(body.taskId)
    || (body.resolution !== "keep_local" && body.resolution !== "take_notion")) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  const authorized = await authorizeProjectAdmin(request, body.workspaceId, body.projectId);
  if (!authorized) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const { data: task, error: taskError } = await authorized.client.from("tasks")
    .select("id, project_id, project_integration_id, external_record_id, sync_status")
    .eq("id", body.taskId)
    .eq("project_id", body.projectId)
    .eq("sync_status", "conflict")
    .maybeSingle();
  if (taskError || !task || !task.project_integration_id || !task.external_record_id) return jsonResponse(request, { error: "CONFLICT_UNAVAILABLE" }, 404);
  const { data: mapping, error: mappingError } = await authorized.client.from("project_integrations")
    .select("id, connection_id, external_source_id, field_mapping, status")
    .eq("id", task.project_integration_id)
    .eq("project_id", body.projectId)
    .maybeSingle();
  if (mappingError || !mapping || mapping.status !== "connected") return jsonResponse(request, { error: "MAPPING_UNAVAILABLE" }, 404);
  const context = await getNotionContext(request, body.workspaceId, mapping.connection_id, body.projectId);
  if (!context) return jsonResponse(request, { error: "CONNECTION_UNAVAILABLE" }, 403);
  try {
    const fieldMapping = mapping.field_mapping as NotionFieldMapping;
    const [schema, remotePage] = await Promise.all([
      notionRequestWithContext<unknown>(context, `data_sources/${encodeURIComponent(mapping.external_source_id)}`),
      notionRequestWithContext<Record<string, unknown>>(context,
        withMappedPropertyFilters(`pages/${encodeURIComponent(task.external_record_id)}`, fieldMapping)),
    ]);
    if (!validateFieldMapping(fieldMapping, getNotionProperties(schema))) return jsonResponse(request, { error: "MAPPING_REQUIRES_REVIEW" }, 409);
    if (remotePage.archived === true || remotePage.in_trash === true) return jsonResponse(request, { error: "EXTERNAL_PAGE_REMOVED" }, 409);
    const remoteRecord = mapNotionPage(remotePage, fieldMapping);
    if (!remoteRecord || remoteRecord.external_record_id !== task.external_record_id) return jsonResponse(request, { error: "EXTERNAL_PAGE_INVALID" }, 409);
    const { error } = await context.service.rpc("resolve_notion_task_conflict", {
      p_actor_id: context.userId,
      p_task_id: task.id,
      p_resolution: body.resolution,
      p_remote_record: remoteRecord,
    });
    if (error) return jsonResponse(request, { error: "CONFLICT_RESOLUTION_FAILED" }, 409);
    return jsonResponse(request, { resolved: true, resolution: body.resolution });
  } catch (error) {
    const code = error instanceof NotionApiError ? error.code : "NOTION_CONFLICT_REFRESH_FAILED";
    if (code === "PROVIDER_ACCESS_REVOKED") {
      await context.client.rpc("mark_notion_connection_error", {
        p_connection_id: context.connectionId,
        p_safe_error_code: "provider_access_revoked",
      });
    }
    return jsonResponse(request, { error: code }, 502);
  }
});
