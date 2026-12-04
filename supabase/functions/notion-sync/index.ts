import { getCorsHeaders, jsonResponse, optionsResponse, readJsonBody, isUuid } from "../_shared/ai.ts";
import { authorizeProjectAdmin, getNotionContext, notionPostWithContext, notionRequestWithContext } from "../_shared/notion-auth.ts";
import { buildNotionPageCreate, buildNotionPageUpdate, getNotionProperties, mapNotionPage, NotionApiError, validateFieldMapping, withMappedPropertyFilters, type NotionFieldMapping } from "../_shared/notion.ts";

type NotionPage = { id?: string; last_edited_time?: string };
type PageResult<T> = { results?: T[]; has_more?: boolean; next_cursor?: string | null };
type Operation = { id: string; local_operation_key: string; operation_type: "create" | "update" | "delete"; external_record_id: string | null; request_payload: Record<string, unknown>; attempt_count: number };
type ExistingTask = { external_record_id: string | null };
type CreateReviewItem = { operationId: string; title: string };

function safeError(error: unknown) {
  if (error instanceof NotionApiError) return error.code;
  if (error instanceof Error && error.message === "PAGINATION_INCOMPLETE") return "PAGINATION_INCOMPLETE";
  if (error instanceof Error && error.message === "NOTION_REFRESH_REVOKED") return "PROVIDER_ACCESS_REVOKED";
  if (error instanceof Error && error.message === "MAPPING_REQUIRES_REVIEW") return "MAPPING_REQUIRES_REVIEW";
  if (error instanceof Error && error.message === "MAPPING_REQUIRES_OPTION_REVIEW") return "MAPPING_REQUIRES_OPTION_REVIEW";
  return "NOTION_SYNC_FAILED";
}

function safeOperationCode(error: unknown) {
  const code = safeError(error).toLocaleLowerCase().replace(/[^a-z_]/gu, "_").slice(0, 80);
  return code || "provider_request_failed";
}

async function markConnectionRevoked(context: Awaited<ReturnType<typeof getNotionContext>>) {
  if (!context) return;
  await context.client.rpc("mark_notion_connection_error", {
    p_connection_id: context.connectionId,
    p_safe_error_code: "provider_access_revoked",
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 8_000);
  if (!body || !isUuid(body.workspaceId) || !isUuid(body.projectId) || !isUuid(body.projectIntegrationId)) return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);

  const authorized = await authorizeProjectAdmin(request, body.workspaceId, body.projectId);
  if (!authorized) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const { data: mapping, error: mappingError } = await authorized.client.from("project_integrations")
    .select("id, project_id, connection_id, external_source_id, field_mapping, status")
    .eq("id", body.projectIntegrationId)
    .eq("project_id", body.projectId)
    .maybeSingle();
  if (mappingError || !mapping || mapping.status !== "connected") return jsonResponse(request, { error: "MAPPING_UNAVAILABLE" }, 404);
  const context = await getNotionContext(request, body.workspaceId, mapping.connection_id, body.projectId);
  if (!context) return jsonResponse(request, { error: "CONNECTION_UNAVAILABLE" }, 403);

  try {
    const source = await notionRequestWithContext<unknown>(context, `data_sources/${encodeURIComponent(mapping.external_source_id)}`);
    const properties = getNotionProperties(source);
    const fieldMapping = mapping.field_mapping as NotionFieldMapping;
    if (!validateFieldMapping(fieldMapping, properties)) {
      console.error("notion-sync: MAPPING_REQUIRES_REVIEW");
      return jsonResponse(request, { error: "MAPPING_REQUIRES_REVIEW" }, 409);
    }

    const pages: NotionPage[] = [];
    let cursor: string | null = null;
    let pageCount = 0;
    const queryPath = withMappedPropertyFilters(
      `data_sources/${encodeURIComponent(mapping.external_source_id)}/query`,
      fieldMapping,
    );
    do {
      const result: PageResult<NotionPage> = await notionPostWithContext<PageResult<NotionPage>>(context,
        queryPath,
        { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) },
      );
      if (!Array.isArray(result.results)) throw new NotionApiError("PROVIDER_INVALID_RESPONSE", 502);
      pages.push(...result.results);
      pageCount += 1;
      if (pages.length > 1000) throw new Error("PAGINATION_INCOMPLETE");
      cursor = result.has_more && typeof result.next_cursor === "string" ? result.next_cursor : null;
      if (result.has_more && !cursor) throw new Error("PAGINATION_INCOMPLETE");
    } while (cursor && pageCount < 10);
    if (cursor) throw new Error("PAGINATION_INCOMPLETE");

    const records = pages.map((page) => mapNotionPage(page, fieldMapping));
    if (records.some((record) => record === null)) {
      console.error("notion-sync: UNSUPPORTED_OR_INVALID_TASK_VALUES", {
        invalidRecordCount: records.filter((record) => record === null).length,
      });
      return jsonResponse(request, { error: "UNSUPPORTED_OR_INVALID_TASK_VALUES" }, 409);
    }
    const { data: existingTasks, error: existingError } = await authorized.client.from("tasks")
      .select("external_record_id")
      .eq("project_integration_id", mapping.id)
      .eq("is_external", true)
      .is("deleted_at", null);
    if (existingError) return jsonResponse(request, { error: "LOCAL_SYNC_STATE_UNAVAILABLE" }, 500);
    const currentIds = new Set(records.map((record) => record!.external_record_id));
    const missingIds = [...new Set((existingTasks as ExistingTask[]).flatMap((task) =>
      task.external_record_id && !currentIds.has(task.external_record_id) ? [task.external_record_id] : []
    ))];
    const confirmedDeletedIds: string[] = [];
    for (let index = 0; index < Math.min(missingIds.length, 30); index += 1) {
      const externalId = missingIds[index]!;
      try {
        const externalPage = await notionRequestWithContext<Record<string, unknown>>(context, `pages/${encodeURIComponent(externalId)}`);
        if (externalPage.archived === true || externalPage.in_trash === true) confirmedDeletedIds.push(externalId);
      } catch (error) {
        if (!(error instanceof NotionApiError) || error.code !== "PROVIDER_RESOURCE_MISSING") throw error;
      }
      if (index + 1 < Math.min(missingIds.length, 30)) await new Promise((resolve) => setTimeout(resolve, 350));
    }
    const { data: syncResult, error: importError } = await context.service.rpc("apply_notion_sync_batch", {
      p_actor_id: context.userId,
      p_project_integration_id: mapping.id,
      p_records: records,
      p_complete: true,
      p_confirmed_deleted_ids: confirmedDeletedIds,
    });
    if (importError || !syncResult) return jsonResponse(request, { error: "IMPORT_FAILED" }, 500);

    const { data: operations, error: claimError } = await context.service.rpc("claim_notion_operations", {
      p_actor_id: context.userId,
      p_project_integration_id: mapping.id,
      p_limit: 50,
    });
    if (claimError) return jsonResponse(request, { error: "IMPORT_COMPLETED_WRITEBACK_CLAIM_FAILED", imported: syncResult }, 500);
    let written = 0;
    let writebackFailed = 0;
    let writebackUncertain = 0;
    let reconciliationRequired = 0;
    const createReviewItems: CreateReviewItem[] = [];
    for (const operation of (operations ?? []) as Operation[]) {
      let createAttempted = false;
      let pageLocated = false;
      try {
        let page: NotionPage;
        if (operation.operation_type === "create") {
          const markerPropertyId = fieldMapping.sync_marker;
          if (!markerPropertyId) throw new NotionApiError("CREATE_MARKER_NOT_CONFIGURED", 400);
          const marker = `projectos:${operation.local_operation_key}`;
          const matches = await notionPostWithContext<PageResult<NotionPage>>(context,
            `data_sources/${encodeURIComponent(mapping.external_source_id)}/query`,
            { filter: { property: markerPropertyId, rich_text: { equals: marker } }, page_size: 2 },
          );
          if (matches.has_more || (matches.results?.length ?? 0) > 1) {
            await context.service.rpc("complete_notion_operation", {
              p_actor_id: context.userId,
              p_operation_id: operation.id,
              p_status: "reconciliation_required",
              p_safe_error_code: "duplicate_sync_marker",
            });
            writebackFailed += 1;
            reconciliationRequired += 1;
            createReviewItems.push({ operationId: operation.id, title: String(operation.request_payload.title ?? "Untitled task") });
            continue;
          }
          const existing = matches.results?.[0];
          if (existing?.id) {
            page = existing;
            pageLocated = true;
          } else if (operation.attempt_count === 1) {
            createAttempted = true;
            page = await notionPostWithContext<NotionPage>(context, "pages",
              buildNotionPageCreate(source, fieldMapping, operation.request_payload, mapping.external_source_id, marker));
            pageLocated = true;
          }
          else {
            await context.service.rpc("complete_notion_operation", {
              p_actor_id: context.userId,
              p_operation_id: operation.id,
              p_status: "reconciliation_required",
              p_safe_error_code: "create_marker_not_found",
            });
            writebackFailed += 1;
            reconciliationRequired += 1;
            createReviewItems.push({ operationId: operation.id, title: String(operation.request_payload.title ?? "Untitled task") });
            continue;
          }
        } else {
          if (!operation.external_record_id) throw new NotionApiError("EXTERNAL_PAGE_ID_MISSING", 400);
          const patch = buildNotionPageUpdate(source, fieldMapping, operation.request_payload, operation.operation_type);
          page = await notionRequestWithContext<NotionPage>(context, `pages/${encodeURIComponent(operation.external_record_id)}`, {
            method: "PATCH",
            body: JSON.stringify(patch),
          });
        }
        if (operation.operation_type === "create" && !page.id) throw new NotionApiError("PROVIDER_INVALID_RESPONSE", 502);
        const { error: completeError } = await context.service.rpc("complete_notion_operation", {
          p_actor_id: context.userId,
          p_operation_id: operation.id,
          p_status: "succeeded",
          ...(operation.operation_type === "create" ? { p_external_record_id: page.id } : {}),
          p_remote_modified_at: typeof page.last_edited_time === "string" ? page.last_edited_time : null,
        });
        if (completeError) throw new Error("OUTBOX_ACK_FAILED");
        written += 1;
      } catch (error) {
        if (safeError(error) === "PROVIDER_ACCESS_REVOKED") await markConnectionRevoked(context);
        const uncertainCreate = operation.operation_type === "create" && (pageLocated || (createAttempted && ["PROVIDER_UNAVAILABLE", "PROVIDER_INVALID_RESPONSE"].includes(safeError(error))));
        const status = safeError(error) === "PROVIDER_UNAVAILABLE" || uncertainCreate ? "uncertain" : "failed";
        await context.service.rpc("complete_notion_operation", {
          p_actor_id: context.userId,
          p_operation_id: operation.id,
          p_status: status,
          p_safe_error_code: safeOperationCode(error),
        });
        writebackFailed += 1;
        if (status === "uncertain") writebackUncertain += 1;
      }
    }
    return jsonResponse(request, { ...syncResult, writeback: {
      attempted: (operations ?? []).length, written, failed: writebackFailed,
      uncertain: writebackUncertain, reconciliationRequired, reviewItems: createReviewItems,
    } });
  } catch (error) {
    const code = safeError(error);
    console.error("notion-sync: sync failed", code);
    if (code === "PROVIDER_ACCESS_REVOKED") await markConnectionRevoked(context);
    return jsonResponse(request, { error: code }, code === "PAGINATION_INCOMPLETE" ? 409 : 502);
  }
});
