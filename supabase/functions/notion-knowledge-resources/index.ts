import { getCorsHeaders, isUuid, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { getNotionContext, notionPostWithContext, notionRequestWithContext } from "../_shared/notion-auth.ts";
import type { NotionContext } from "../_shared/notion-auth.ts";
import { assertCompleteNotionListPage } from "../_shared/notion.ts";

type NotionItem = Record<string, unknown> & { id?: string; object?: string; parent?: Record<string, unknown> };
type SearchPage = { results?: NotionItem[]; has_more?: boolean; next_cursor?: string | null };

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function richText(value: unknown) {
  if (!Array.isArray(value)) return "";
  return value.map((part) => {
    const item = object(part);
    return typeof item?.plain_text === "string" ? item.plain_text : "";
  }).join("").trim();
}

function pageTitle(item: NotionItem, fallback: string) {
  const topTitle = richText(item.title);
  if (topTitle) return topTitle.slice(0, 300);
  const properties = object(item.properties);
  if (properties) {
    for (const property of Object.values(properties)) {
      const value = object(property);
      if (value?.type === "title") {
        const title = richText(value.title);
        if (title) return title.slice(0, 300);
      }
    }
  }
  return fallback;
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

function providerId(item: NotionItem, field: string) {
  const value = item[field];
  return typeof value === "string" && value.length <= 300 ? value : null;
}

function pageResource(item: NotionItem) {
  if (item.object !== "page" || typeof item.id !== "string") return null;
  const parent = object(item.parent);
  const parentDataSourceId = typeof parent?.data_source_id === "string"
    ? parent.data_source_id
    : typeof parent?.database_id === "string" ? parent.database_id : null;
  const title = pageTitle(item, "Untitled page");
  return {
    resource_kind: "notion_page",
    provider_resource_id: item.id,
    ...(parentDataSourceId ? { container_resource_id: parentDataSourceId } : {}),
    display_name: title,
    canonical_url: safeNotionUrl(item.url),
    schema_snapshot: {
      last_edited_time: typeof item.last_edited_time === "string" ? item.last_edited_time : null,
      parent_type: typeof parent?.type === "string" ? parent.type : null,
    },
  };
}

async function searchOne(context: NotionContext, value: "page" | "data_source", query: string, cursor: unknown) {
  return await notionPostWithContext<SearchPage>(context, "search", {
    filter: { property: "object", value },
    page_size: 100,
    ...(query ? { query } : {}),
    ...(typeof cursor === "string" && cursor.length <= 1_000 ? { start_cursor: cursor } : {}),
  });
}

async function registerResources(context: NotionContext, resources: Record<string, unknown>[]) {
  if (resources.length === 0) return [];
  const { data, error } = await context.client.rpc("register_integration_resources", {
    p_connection_id: context.connectionId,
    p_resources: resources,
  });
  if (error || !Array.isArray(data)) throw new Error("RESOURCE_CATALOG_STORE_FAILED");
  return data as Array<{
    id: string;
    resource_kind: string;
    provider_resource_id: string;
    display_name: string;
    status: string;
    index_status: string;
    last_indexed_at: string | null;
  }>;
}

async function discover(
  context: NotionContext,
  query: string,
  cursors?: { pages?: string | null; dataSources?: string | null },
  compact = false,
) {
  const noResults: SearchPage = { results: [], has_more: false, next_cursor: null };
  const [pages, dataSources] = await Promise.all([
    !cursors || typeof cursors.pages === "string" ? searchOne(context, "page", query, cursors?.pages) : noResults,
    !cursors || typeof cursors.dataSources === "string" ? searchOne(context, "data_source", query, cursors?.dataSources) : noResults,
  ]);
  if (!Array.isArray(pages.results) || !Array.isArray(dataSources.results)) throw new Error("INVALID_SEARCH_RESPONSE");
  assertCompleteNotionListPage(pages);
  assertCompleteNotionListPage(dataSources);

  const pageItems = pages.results.flatMap((item) => {
    const resource = pageResource(item);
    return resource ? [{ item, resource }] : [];
  });
  const sourceItems: Array<{ item: NotionItem; resource: Record<string, unknown>; databaseTitle: string }> = [];
  for (const source of dataSources.results) {
    if (source.object !== "data_source" || typeof source.id !== "string") continue;
    const parent = object(source.parent);
    const databaseId = providerId(parent ?? {}, "database_id");
    if (!databaseId) continue;
    const sourceName = typeof source.name === "string" && source.name.trim() ? source.name.trim() : null;
    const database = compact ? null : await notionRequestWithContext<Record<string, unknown>>(
      context,
      `databases/${encodeURIComponent(databaseId)}`,
    );
    const databaseTitle = database ? pageTitle(database as NotionItem, "Untitled database") : sourceName || pageTitle(source, "Untitled database");
    const resolvedSourceName = sourceName || pageTitle(source, databaseTitle);
    sourceItems.push({ item: source, databaseTitle, resource: {
      resource_kind: "notion_data_source",
      provider_resource_id: source.id,
      container_resource_id: databaseId,
      display_name: `${databaseTitle} · ${resolvedSourceName}`.slice(0, 300),
      canonical_url: safeNotionUrl(database?.url),
      schema_snapshot: { database_id: databaseId },
    } });
  }

  if (pageItems.length + sourceItems.length > 200) throw new Error("RESOURCE_PAGE_LIMIT_EXCEEDED");
  const catalog = await registerResources(context, [
    ...pageItems.map(({ resource }) => resource),
    ...sourceItems.map(({ resource }) => resource),
  ]);
  const byKey = new Map(catalog.map((item) => [`${item.resource_kind}:${item.provider_resource_id}`, item]));
  const items = [
    ...pageItems.map(({ item, resource }) => {
      const catalogItem = byKey.get(`notion_page:${String(resource.provider_resource_id)}`);
      return catalogItem && {
        id: catalogItem.id,
        providerResourceId: item.id,
        kind: "page",
        title: catalogItem.display_name,
        url: safeNotionUrl(item.url),
        parentDataSourceId: typeof resource.container_resource_id === "string" ? resource.container_resource_id : null,
        status: catalogItem.status,
        indexStatus: catalogItem.index_status,
        lastIndexedAt: catalogItem.last_indexed_at,
      };
    }),
    ...(!compact ? sourceItems.map(({ item, resource, databaseTitle }) => {
      const catalogItem = byKey.get(`notion_data_source:${String(resource.provider_resource_id)}`);
      return catalogItem && {
        id: catalogItem.id,
        providerResourceId: item.id,
        kind: "data_source",
        title: catalogItem.display_name,
        databaseTitle,
        url: safeNotionUrl(item.url),
        status: catalogItem.status,
        indexStatus: catalogItem.index_status,
        lastIndexedAt: catalogItem.last_indexed_at,
      };
    }) : []),
  ].filter(Boolean);
  return {
    items,
    ...(compact ? { dataSources: sourceItems.map(({ item, databaseTitle }) => ({
      providerResourceId: item.id!,
      title: databaseTitle,
    })) } : {}),
    nextCursors: {
      pages: pages.has_more && typeof pages.next_cursor === "string" ? pages.next_cursor : null,
      dataSources: dataSources.has_more && typeof dataSources.next_cursor === "string" ? dataSources.next_cursor : null,
    },
  };
}

async function browseDataSource(context: NotionContext, dataSourceId: string, cursor: string | null) {
  const page = await notionPostWithContext<SearchPage>(
    context,
    `data_sources/${encodeURIComponent(dataSourceId)}/query`,
    { page_size: 50, ...(cursor ? { start_cursor: cursor } : {}) },
  );
  if (!Array.isArray(page.results)) throw new Error("INVALID_QUERY_RESPONSE");
  assertCompleteNotionListPage(page);
  const pageItems = page.results.flatMap((item) => {
    const resource = pageResource({ ...item, parent: item.parent ?? { type: "data_source_id", data_source_id: dataSourceId } });
    return resource ? [{ item, resource }] : [];
  });
  const catalog = await registerResources(context, pageItems.map(({ resource }) => resource));
  const byExternalId = new Map(catalog.map((item) => [item.provider_resource_id, item]));
  return {
    items: pageItems.flatMap(({ item }) => {
      const catalogItem = byExternalId.get(item.id!);
      return catalogItem ? [{
        id: catalogItem.id,
        providerResourceId: item.id,
        kind: "page" as const,
        title: catalogItem.display_name,
        url: safeNotionUrl(item.url),
        parentDataSourceId: dataSourceId,
        status: catalogItem.status,
        indexStatus: catalogItem.index_status,
        lastIndexedAt: catalogItem.last_indexed_at,
      }] : [];
    }),
    nextCursor: page.has_more && typeof page.next_cursor === "string" ? page.next_cursor : null,
  };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 8_000);
  if (!body || !isUuid(body.workspaceId) || !isUuid(body.connectionId)
      || (body.action !== "search" && body.action !== "browse")) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  if (body.action === "browse" && (!isUuid(body.dataSourceId)
      || body.cursor !== undefined && (typeof body.cursor !== "string" || body.cursor.length > 1_000))) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  if (body.action === "search" && (body.query !== undefined
      && (typeof body.query !== "string" || body.query.length > 200)
      || body.cursors !== undefined && !object(body.cursors)
      || body.compact !== undefined && typeof body.compact !== "boolean")) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }

  const context = await getNotionContext(request, body.workspaceId, body.connectionId, undefined, true);
  if (!context) return jsonResponse(request, { error: "CONNECTION_UNAVAILABLE_OR_NOT_AUTHORIZED" }, 403);
  try {
    const result = body.action === "browse"
      ? await browseDataSource(context, body.dataSourceId as string, typeof body.cursor === "string" ? body.cursor : null)
      : await discover(
        context,
        typeof body.query === "string" ? body.query.trim() : "",
        object(body.cursors) as { pages?: string | null; dataSources?: string | null } | null ?? undefined,
        body.compact === true,
      );
    return jsonResponse(request, result);
  } catch (error) {
    const code = error instanceof Error ? error.message : "PROVIDER_UNAVAILABLE";
    const status = code === "PROVIDER_PERMISSION_DENIED" || code === "PROVIDER_ACCESS_REVOKED" ? 403
      : code === "PROVIDER_RESOURCE_MISSING" ? 404
      : code === "PROVIDER_RATE_LIMITED" ? 429
      : 502;
    console.error("notion-knowledge-resources: discovery failed:", code);
    return jsonResponse(request, { error: code }, status);
  }
});
