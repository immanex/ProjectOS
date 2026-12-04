import { getCorsHeaders, isUuid, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { getNotionResourceContext, notionRequestWithContext } from "../_shared/notion-auth.ts";
import { NotionApiError } from "../_shared/notion.ts";
import { addDocumentTitleToKnowledgeChunks, chunkNotionKnowledge, collectNotionKnowledgeSegments, completeNotionPageProperties, notionPagePropertySegments, notionPageStructuredProperties, NotionKnowledgeLimitError } from "../_shared/notion-knowledge.ts";

type NotionPage = {
  id?: string;
  object?: string;
  properties?: Record<string, unknown>;
  title?: unknown;
  url?: unknown;
  last_edited_time?: unknown;
};

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function richText(value: unknown) {
  if (!Array.isArray(value)) return "";
  return value.map((part) => {
    const item = asObject(part);
    return typeof item?.plain_text === "string" ? item.plain_text : "";
  }).join("").trim();
}

function pageTitle(page: NotionPage) {
  const direct = richText(page.title);
  if (direct) return direct.slice(0, 300);
  for (const raw of Object.values(page.properties ?? {})) {
    const property = asObject(raw);
    if (property?.type === "title") {
      const title = richText(property.title);
      if (title) return title.slice(0, 300);
    }
  }
  return "Untitled page";
}

function safeNotionUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const notionHost = host === "notion.so" || host.endsWith(".notion.so")
      || host === "notion.site" || host.endsWith(".notion.site");
    return url.protocol === "https:" && notionHost && !url.username && !url.password && !url.hash
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function failJob(context: NonNullable<Awaited<ReturnType<typeof getNotionResourceContext>>>, jobId: string, code: string) {
  await context.service.rpc("fail_knowledge_ingestion", {
    p_actor_id: context.userId,
    p_job_id: jobId,
    p_safe_error_code: code.slice(0, 80),
  });
}

async function databaseTitleForResource(context: NonNullable<Awaited<ReturnType<typeof getNotionResourceContext>>>) {
  const { data: pageResource, error: pageResourceError } = await context.service.from("integration_resources")
    .select("container_resource_id")
    .eq("id", context.resource.id)
    .eq("workspace_id", context.workspaceId)
    .maybeSingle();
  const containerId = pageResource?.container_resource_id;
  if (pageResourceError || typeof containerId !== "string" || !containerId) return null;

  const { data: sourceResource, error: sourceResourceError } = await context.service.from("integration_resources")
    .select("display_name")
    .eq("connection_id", context.connectionId)
    .eq("resource_kind", "notion_data_source")
    .eq("provider_resource_id", containerId)
    .maybeSingle();
  if (sourceResourceError || typeof sourceResource?.display_name !== "string") return null;
  const name = sourceResource.display_name.split(/\s[·/]\s/u, 1)[0].trim();
  return name ? name.slice(0, 240) : null;
}

function qualifyPageTitle(title: string, databaseTitle: string | null) {
  if (!databaseTitle) return title;
  const suffix = ` · ${databaseTitle}`;
  return `${title.slice(0, Math.max(1, 300 - suffix.length))}${suffix}`.slice(0, 300);
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 4_000);
  if (!body || !isUuid(body.workspaceId) || !isUuid(body.resourceId)) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }

  const context = await getNotionResourceContext(request, body.workspaceId, body.resourceId, true);
  if (!context) return jsonResponse(request, { error: "RESOURCE_ACCESS_DENIED_OR_UNAVAILABLE" }, 403);
  if (context.resource.resource_kind !== "notion_page") return jsonResponse(request, { error: "RESOURCE_KIND_NOT_INDEXABLE" }, 400);

  const { data: startData, error: startError } = await context.service.rpc("begin_knowledge_ingestion", {
    p_actor_id: context.userId,
    p_resource_id: context.resource.id,
  });
  if (startError || !startData || typeof startData !== "object") {
    return jsonResponse(request, { error: "INGESTION_START_FAILED" }, 409);
  }
  const start = startData as { job_id?: unknown; already_running?: unknown };
  if (typeof start.job_id !== "string") return jsonResponse(request, { error: "INGESTION_START_FAILED" }, 409);
  if (start.already_running === true) return jsonResponse(request, { jobId: start.job_id, status: "indexing" }, 202);

  try {
    const page = await notionRequestWithContext<NotionPage>(
      context,
      `pages/${encodeURIComponent(context.resource.provider_resource_id)}`,
    );
    if (!page || page.id !== context.resource.provider_resource_id) throw new Error("INVALID_PAGE_RESPONSE");

    let apiCalls = 0;
    const properties = await completeNotionPageProperties(page.properties ?? {}, async (propertyId, cursor) => {
      apiCalls++;
      if (apiCalls > 140) throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");
      const parameters = new URLSearchParams({ page_size: "100" });
      if (cursor) parameters.set("start_cursor", cursor);
      return await notionRequestWithContext(
        context,
        `pages/${encodeURIComponent(context.resource.provider_resource_id)}/properties/${encodeURIComponent(propertyId)}?${parameters.toString()}`,
      );
    });
    const blockSegments = await collectNotionKnowledgeSegments(context.resource.provider_resource_id, async (blockId, cursor) => {
      apiCalls++;
      if (apiCalls > 140) throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");
      const parameters = new URLSearchParams({ page_size: "100" });
      if (cursor) parameters.set("start_cursor", cursor);
      return await notionRequestWithContext(
        context,
        `blocks/${encodeURIComponent(blockId)}/children?${parameters.toString()}`,
      );
    }, { maxDepth: 8, maxBlocks: 2_000, maxPages: 120 });

    const title = qualifyPageTitle(pageTitle({ ...page, properties }), await databaseTitleForResource(context));
    const structuredProperties = notionPageStructuredProperties(context.resource.provider_resource_id, properties);
    const propertySegments = notionPagePropertySegments(context.resource.provider_resource_id, properties);
    const propertyText = propertySegments.map((segment) => segment.text).join("\n");
    const segments = [
      ...(propertyText ? [{ blockId: context.resource.provider_resource_id, blockType: "database properties", text: propertyText }] : []),
      ...blockSegments,
    ];
    if (segments.length === 0 && title) {
      segments.push({ blockId: context.resource.provider_resource_id, blockType: "page_title", text: title });
    }
    const chunks = addDocumentTitleToKnowledgeChunks(title, chunkNotionKnowledge(segments));
    const serializedChunks = JSON.stringify(chunks);
    const contentBytes = new TextEncoder().encode(serializedChunks).byteLength;
    if (contentBytes > 900_000) throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");

    const canonicalUrl = safeNotionUrl(page.url);
    const editedAt = typeof page.last_edited_time === "string" && Number.isFinite(Date.parse(page.last_edited_time))
      ? new Date(page.last_edited_time).toISOString()
      : null;
    const contentHash = await sha256(JSON.stringify({ title, chunks, structuredProperties }));
    const { data: stored, error: storeError } = await context.service.rpc("store_knowledge_document_structured", {
      p_actor_id: context.userId,
      p_job_id: start.job_id,
      p_resource_id: context.resource.id,
      p_provider_document_id: context.resource.provider_resource_id,
      p_title: title,
      p_canonical_url: canonicalUrl,
      p_source_last_edited_at: editedAt,
      p_content_hash: contentHash,
      p_chunks: chunks,
      p_properties: structuredProperties,
    });
    if (storeError || !stored) throw new Error("KNOWLEDGE_STORE_FAILED");
    return jsonResponse(request, { jobId: start.job_id, status: "indexed", ...stored as object });
  } catch (error) {
    const code = error instanceof NotionApiError
      ? error.code
      : error instanceof NotionKnowledgeLimitError
        ? error.code
        : error instanceof Error ? error.message : "KNOWLEDGE_INGESTION_FAILED";
    if (code === "PROVIDER_PERMISSION_DENIED" || code === "PROVIDER_RESOURCE_MISSING") {
      await context.service.rpc("revoke_integration_resource_provider", {
        p_resource_id: context.resource.id,
        p_safe_error_code: code === "PROVIDER_PERMISSION_DENIED" ? "provider_permission_denied" : "provider_resource_missing",
      });
    } else if (code === "PROVIDER_ACCESS_REVOKED") {
      await context.service.rpc("mark_notion_connection_unavailable", {
        p_connection_id: context.connectionId,
        p_safe_error_code: "provider_access_revoked",
      });
    } else {
      await failJob(context, start.job_id, code);
    }
    const status = code === "PROVIDER_PERMISSION_DENIED" || code === "PROVIDER_ACCESS_REVOKED" ? 403
      : code === "PROVIDER_RESOURCE_MISSING" ? 404
      : code === "PROVIDER_RATE_LIMITED" ? 429
      : 502;
    console.error("notion-knowledge-ingest: ingestion failed:", code);
    return jsonResponse(request, { error: code }, status);
  }
});
