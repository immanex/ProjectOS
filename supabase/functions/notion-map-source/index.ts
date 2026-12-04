import { getCorsHeaders, jsonResponse, optionsResponse, readJsonBody, isUuid } from "../_shared/ai.ts";
import { getNotionContext, notionRequestWithContext } from "../_shared/notion-auth.ts";
import { getNotionProperties, validateFieldMapping } from "../_shared/notion.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 8_000);
  if (!body || !isUuid(body.workspaceId) || !isUuid(body.projectId) || !isUuid(body.connectionId)
    || typeof body.dataSourceId !== "string" || body.dataSourceId.length > 200) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  const context = await getNotionContext(request, body.workspaceId, body.connectionId, body.projectId);
  if (!context) return jsonResponse(request, { error: "FORBIDDEN_OR_CONNECTION_UNAVAILABLE" }, 403);
  try {
    const dataSource = await notionRequestWithContext<unknown>(context, `data_sources/${encodeURIComponent(body.dataSourceId)}`);
    const properties = getNotionProperties(dataSource);
    if (!validateFieldMapping(body.fieldMapping, properties)) {
      console.error("notion-map-source: INVALID_PROPERTY_MAPPING");
      console.error("Selected mapping:", JSON.stringify(body.fieldMapping));
      console.error("Available properties:", JSON.stringify(properties));
      return jsonResponse(request, { error: "INVALID_PROPERTY_MAPPING" }, 409);
    }
    const { data, error } = await context.client.rpc("save_notion_mapping", {
      p_project_id: body.projectId,
      p_connection_id: body.connectionId,
      p_data_source_id: body.dataSourceId,
      p_field_mapping: body.fieldMapping,
    });
    if (error || typeof data !== "string") {
      const code = error?.code === "42501"
        ? "MAPPING_NOT_AUTHORIZED"
        : error?.code === "P0001"
          ? "WRITE_RATE_LIMITED"
          : "MAPPING_SAVE_FAILED";
      console.error("notion-map-source: MAPPING_SAVE_FAILED", {
        code: error?.code,
        message: error?.message,
        resultType: typeof data,
      });
      return jsonResponse(request, { error: code }, code === "WRITE_RATE_LIMITED" ? 429 : 400);
    }
    return jsonResponse(request, { projectIntegrationId: data });
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String((error as Error & { code: string }).code) : "NOTION_SCHEMA_UNAVAILABLE";
    return jsonResponse(request, { error: code }, 502);
  }
});
