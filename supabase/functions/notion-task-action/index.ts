import { getCorsHeaders, isUuid, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { authorizeProjectAdmin, getNotionContext, getServiceClient, notionPostWithContext, notionRequestWithContext } from "../_shared/notion-auth.ts";
import {
  buildNotionPageCreate,
  getNotionProperties,
  mapNotionPage,
  NotionApiError,
  validateFieldMapping,
  withMappedPropertyFilters,
  type NotionFieldMapping,
} from "../_shared/notion.ts";
import { notionIntegrationAdapter } from "../_shared/integrations/notion-adapter.ts";
import { validateOperationInput } from "../_shared/integrations/operation-validation.ts";
import { IntegrationProviderRegistry } from "../_shared/integrations/registry.ts";
import type { NotionContext } from "../_shared/notion-auth.ts";

type ActionInput = {
  title: string;
  description: string | null;
  status: "todo" | "in_progress" | "in_review" | "completed";
  priority: "low" | "medium" | "high";
  deadline: string | null;
};
type ActionRecord = {
  action_id: string;
  workspace_id: string;
  project_id: string;
  project_integration_id: string;
  connection_id: string;
  data_source_id: string;
  field_mapping: NotionFieldMapping;
  input: ActionInput;
  status: string;
  attempt_count: number;
  newly_started: boolean;
};
type NotionPage = { id?: string; url?: unknown; properties?: Record<string, unknown>; last_edited_time?: string };
type PageList = { results?: NotionPage[]; has_more?: boolean };

const providers = new IntegrationProviderRegistry();
providers.register(notionIntegrationAdapter);
function getCreateTaskOperation() {
  const found = providers.require("notion").operations.find((candidate) => candidate.name === "create_task");
  if (!found) throw new Error("NOTION_CREATE_TASK_OPERATION_NOT_REGISTERED");
  return found;
}
const operation = getCreateTaskOperation();

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function normalizeInput(value: unknown): ActionInput | null {
  const candidate = asObject(value);
  if (!candidate || !validateOperationInput(operation, candidate)) return null;
  const title = (candidate.title as string).trim();
  const description = typeof candidate.description === "string" ? candidate.description.trim() : null;
  const status = typeof candidate.status === "string" ? candidate.status : "todo";
  const priority = typeof candidate.priority === "string" ? candidate.priority : "medium";
  const deadline = typeof candidate.deadline === "string" && candidate.deadline ? candidate.deadline : null;
  if (!title || title.length > 150 || (description?.length ?? 0) > 10_000
      || !["todo", "in_progress", "in_review", "completed"].includes(status)
      || !["low", "medium", "high"].includes(priority)
      || deadline !== null && !isCalendarDate(deadline)) return null;
  return {
    title,
    description: description || null,
    status: status as ActionInput["status"],
    priority: priority as ActionInput["priority"],
    deadline,
  };
}

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  try {
    return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
  } catch {
    return false;
  }
}

function safeNotionUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const isNotionHost = host === "notion.so" || host.endsWith(".notion.so")
      || host === "notion.site" || host.endsWith(".notion.site");
    return url.protocol === "https:" && isNotionHost && !url.username && !url.password && !url.hash
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

async function getActionMapping(context: NotionContext, projectId: string, mappingId: string) {
  const { data, error } = await context.client.from("project_integrations")
    .select("id, project_id, workspace_id, connection_id, external_source_id, field_mapping, status")
    .eq("id", mappingId).eq("project_id", projectId).eq("workspace_id", context.workspaceId)
    .maybeSingle();
  if (error || !data || data.status !== "connected" || data.connection_id !== context.connectionId) return null;
  const mapping = asObject(data.field_mapping);
  if (!mapping || typeof mapping.title !== "string" || typeof mapping.sync_marker !== "string"
      || Object.entries(mapping).some(([key, value]) =>
        !["title", "description", "status", "priority", "deadline", "sync_marker"].includes(key)
        || typeof value !== "string" || value.length < 1 || value.length > 200)) return null;
  return data as {
    id: string;
    project_id: string;
    workspace_id: string;
    connection_id: string;
    external_source_id: string;
    field_mapping: NotionFieldMapping;
    status: string;
  };
}

async function loadAndValidateSchema(context: NotionContext, dataSourceId: string, mapping: NotionFieldMapping) {
  const schema = await notionRequestWithContext<Record<string, unknown>>(
    context,
    `data_sources/${encodeURIComponent(dataSourceId)}`,
  );
  if (!validateFieldMapping(mapping, getNotionProperties(schema))) {
    throw new NotionApiError("MAPPING_REQUIRES_REVIEW", 409);
  }
  return schema;
}

function actionMatches(page: NotionPage, mapping: NotionFieldMapping, input: ActionInput) {
  const actual = mapNotionPage(page, mapping);
  return actual !== null
    && actual.title === input.title
    && actual.description === input.description
    && actual.status === input.status
    && actual.priority === input.priority
    && actual.deadline === input.deadline;
}

function pageQueryPath(dataSourceId: string, mapping: NotionFieldMapping) {
  return withMappedPropertyFilters(`data_sources/${encodeURIComponent(dataSourceId)}/query`, mapping);
}

async function findActionPages(
  context: NotionContext,
  action: ActionRecord,
  marker: string,
) {
  const mapping = action.field_mapping;
  const markerProperty = mapping.sync_marker;
  if (!markerProperty) throw new NotionApiError("MAPPING_REQUIRES_REVIEW", 409);
  return await notionPostWithContext<PageList>(context, pageQueryPath(action.data_source_id, mapping), {
    filter: { property: markerProperty, rich_text: { equals: marker } },
    page_size: 2,
  });
}

async function retrieveActionPage(context: NotionContext, action: ActionRecord, pageId: string) {
  const path = withMappedPropertyFilters(`pages/${encodeURIComponent(pageId)}`, action.field_mapping);
  return await notionRequestWithContext<NotionPage>(context, path);
}

async function failAction(
  context: NotionContext,
  action: ActionRecord,
  code: string,
  reconciliationRequired: boolean,
) {
  await context.service.rpc("fail_notion_task_action", {
    p_action_id: action.action_id,
    p_actor_id: context.userId,
    p_safe_error_code: code,
    p_reconciliation_required: reconciliationRequired,
  });
}

function providerErrorCode(error: unknown) {
  if (!(error instanceof NotionApiError)) return "notion_write_failed";
  if (error.code === "MAPPING_REQUIRES_REVIEW" || error.code === "MAPPING_REQUIRES_OPTION_REVIEW") return "mapping_requires_review";
  return "notion_write_failed";
}

async function planAction(request: Request, body: Record<string, unknown>) {
  const workspaceId = body.workspaceId as string;
  const projectId = body.projectId as string;
  const mappingId = body.mappingId as string;
  const idempotencyKey = body.idempotencyKey as string;
  const input = normalizeInput(body.input);
  if (!input || !isUuid(idempotencyKey)) return jsonResponse(request, { error: "INVALID_ACTION_INPUT" }, 400);

  const authorized = await authorizeProjectAdmin(request, workspaceId, projectId);
  if (!authorized) return jsonResponse(request, { error: "ACTION_NOT_AUTHORIZED" }, 403);
  // Resolve the connection through the selected mapping; no provider ID comes from the browser.
  const { data: mapping, error: mappingError } = await authorized.client.from("project_integrations")
    .select("id, connection_id, external_source_id, field_mapping, status")
    .eq("id", mappingId).eq("project_id", projectId).eq("workspace_id", workspaceId)
    .maybeSingle();
  if (mappingError || !mapping || mapping.status !== "connected") return jsonResponse(request, { error: "TASK_MAPPING_UNAVAILABLE" }, 409);
  const notion = await getNotionContext(request, workspaceId, mapping.connection_id, projectId, true);
  if (!notion) return jsonResponse(request, { error: "NOTION_CONNECTION_UNAVAILABLE" }, 409);
  const actionMapping = await getActionMapping(notion, projectId, mappingId);
  if (!actionMapping) return jsonResponse(request, { error: "TASK_MAPPING_UNAVAILABLE" }, 409);

  try {
    const schema = await loadAndValidateSchema(notion, actionMapping.external_source_id, actionMapping.field_mapping);
    buildNotionPageCreate(schema, actionMapping.field_mapping, input, actionMapping.external_source_id, "projectos-action:preview");
  } catch (error) {
    return jsonResponse(request, { error: providerErrorCode(error) }, 409);
  }

  const { data, error } = await authorized.client.rpc("plan_notion_task_action", {
    p_workspace_id: workspaceId,
    p_project_id: projectId,
    p_project_integration_id: mappingId,
    p_idempotency_key: idempotencyKey,
    p_input: input,
  });
  if (error || !data || typeof data !== "object") return jsonResponse(request, { error: "ACTION_PLAN_FAILED" }, 409);
  return jsonResponse(request, {
    actionId: (data as Record<string, unknown>).action_id,
    status: (data as Record<string, unknown>).status,
    title: (data as Record<string, unknown>).title,
    expiresAt: (data as Record<string, unknown>).expires_at,
    operation: operation.name,
    confirmationRequired: operation.confirmation === "always",
  });
}

async function executeAction(request: Request, body: Record<string, unknown>) {
  const workspaceId = body.workspaceId as string;
  const projectId = body.projectId as string;
  const actionId = body.actionId as string;
  const authorized = await authorizeProjectAdmin(request, workspaceId, projectId);
  if (!authorized) return jsonResponse(request, { error: "ACTION_NOT_AUTHORIZED" }, 403);

  const { data: confirmation, error: confirmationError } = await authorized.client.rpc("confirm_notion_task_action", {
    p_action_id: actionId,
  });
  if (confirmationError || !confirmation || typeof confirmation !== "object") {
    return jsonResponse(request, { error: "ACTION_CONFIRMATION_FAILED" }, 409);
  }
  if ((confirmation as Record<string, unknown>).status === "succeeded") {
    const { data: completed } = await authorized.client.from("integration_action_requests")
      .select("provider_page_url").eq("id", actionId).maybeSingle();
    return jsonResponse(request, { actionId, status: "succeeded", verified: true, url: completed?.provider_page_url ?? null });
  }

  const { data: beginData, error: beginError } = await authorized.client.rpc("begin_notion_task_action", {
    p_action_id: actionId,
  });
  const action = (Array.isArray(beginData) ? beginData[0] : beginData) as ActionRecord | null;
  if (beginError || !action || action.project_id !== projectId || action.workspace_id !== workspaceId) {
    return jsonResponse(request, { error: "ACTION_EXECUTION_UNAVAILABLE" }, 409);
  }
  if (action.status === "succeeded") return jsonResponse(request, { actionId, status: "succeeded", verified: true });

  const context = await getNotionContext(request, workspaceId, action.connection_id, projectId, true);
  if (!context) {
    // No provider request has started. Close the confirmed action cleanly so it
    // cannot remain stuck in `executing`; the user can reconnect and plan again.
    await getServiceClient().rpc("fail_notion_task_action", {
      p_action_id: action.action_id,
      p_actor_id: authorized.user.id,
      p_safe_error_code: "notion_write_failed",
      p_reconciliation_required: false,
    });
    return jsonResponse(request, { error: "NOTION_CONNECTION_UNAVAILABLE", actionId }, 409);
  }
  const actionMapping = await getActionMapping(context, projectId, action.project_integration_id);
  if (!actionMapping || actionMapping.external_source_id !== action.data_source_id) {
    await failAction(context, action, "mapping_requires_review", false);
    return jsonResponse(request, { error: "TASK_MAPPING_UNAVAILABLE" }, 409);
  }

  const mapping = action.field_mapping;
  const marker = `projectos-action:${action.action_id}`;
  let createAttempted = false;
  try {
    const schema = await loadAndValidateSchema(context, action.data_source_id, mapping);
    const matches = await findActionPages(context, action, marker);
    if (matches.has_more || (matches.results?.length ?? 0) > 1) {
      await failAction(context, action, "notion_duplicate_marker", true);
      return jsonResponse(request, { error: "ACTION_RECONCILIATION_REQUIRED", actionId }, 409);
    }

    let pageId = matches.results?.[0]?.id;
    if (!pageId) {
      if (!action.newly_started || action.attempt_count !== 1 || action.status !== "executing") {
        await failAction(context, action, "notion_request_uncertain", true);
        return jsonResponse(request, { error: "ACTION_RECONCILIATION_REQUIRED", actionId }, 409);
      }
      createAttempted = true;
      const created = await notionPostWithContext<NotionPage>(context, "pages", buildNotionPageCreate(
        schema, mapping, action.input, action.data_source_id, marker,
      ));
      pageId = typeof created.id === "string" ? created.id : undefined;
      if (!pageId) {
        const afterCreate = await findActionPages(context, action, marker);
        if (afterCreate.has_more || (afterCreate.results?.length ?? 0) !== 1 || typeof afterCreate.results?.[0]?.id !== "string") {
          await failAction(context, action, "notion_request_uncertain", true);
          return jsonResponse(request, { error: "ACTION_RECONCILIATION_REQUIRED", actionId }, 409);
        }
        pageId = afterCreate.results[0].id;
      }
    }

    const verifiedPage = await retrieveActionPage(context, action, pageId);
    if (verifiedPage.id !== pageId || !actionMatches(verifiedPage, mapping, action.input)) {
      await failAction(context, action, "notion_verification_failed", true);
      return jsonResponse(request, { error: "ACTION_VERIFICATION_FAILED", actionId }, 409);
    }
    const url = safeNotionUrl(verifiedPage.url);
    const { error: completeError } = await context.service.rpc("complete_notion_task_action", {
      p_action_id: action.action_id,
      p_actor_id: context.userId,
      p_provider_page_id: pageId,
      p_provider_page_url: url,
    });
    if (completeError) return jsonResponse(request, { error: "ACTION_RESULT_STORE_FAILED", actionId }, 500);
    return jsonResponse(request, { actionId, status: "succeeded", verified: true, url });
  } catch (error) {
    const code = providerErrorCode(error);
    await failAction(context, action, createAttempted ? "notion_request_uncertain" : code, createAttempted);
    return jsonResponse(request, {
      error: createAttempted ? "ACTION_RECONCILIATION_REQUIRED" : code.toUpperCase(),
      actionId,
    }, 409);
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 12_000);
  if (!body || (body.action !== "plan" && body.action !== "execute")
      || !isUuid(body.workspaceId) || !isUuid(body.projectId)) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  if (body.action === "plan" && (!isUuid(body.mappingId) || !isUuid(body.idempotencyKey))) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  if (body.action === "execute" && !isUuid(body.actionId)) return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  return body.action === "plan" ? await planAction(request, body) : await executeAction(request, body);
});
