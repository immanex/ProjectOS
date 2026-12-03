import { getCorsHeaders, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { getNotionContext, notionPostWithContext, notionRequestWithContext } from "../_shared/notion-auth.ts";
import type { NotionProperty } from "../_shared/notion.ts";
import { isUuid } from "../_shared/ai.ts";

type SearchResult = { id?: string; object?: string; title?: { plain_text?: string }[]; data_sources?: { id?: string; name?: string }[] };
type Page<T> = { results?: T[]; has_more?: boolean; next_cursor?: string | null };

function displayTitle(title: unknown) {
  if (!Array.isArray(title)) return "Untitled database";
  const value = title.map((part) => part && typeof part === "object" && typeof (part as Record<string, unknown>).plain_text === "string"
    ? (part as { plain_text: string }).plain_text : "").join("").trim();
  return value.slice(0, 200) || "Untitled database";
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 4_000);
  if (!body || !isUuid(body.workspaceId) || !isUuid(body.connectionId) || !isUuid(body.projectId)) return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  const context = await getNotionContext(request, body.workspaceId, body.connectionId, body.projectId);
  if (!context) return jsonResponse(request, { error: "FORBIDDEN_OR_CONNECTION_UNAVAILABLE" }, 403);
  const sources: { id: string; name: string; databaseId: string; databaseName: string; properties: NotionProperty[] }[] = [];
  let cursor: string | null = null;
  let searchPages = 0;
  try {
    do {
      const search: Page<SearchResult> = await notionPostWithContext<Page<SearchResult>>(context, "search", {
        filter: { property: "object", value: "database" },
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      const databases = (search.results ?? []).filter((item: SearchResult) => item.object === "database" && typeof item.id === "string");
      for (const item of databases) {
        if (sources.length >= 200) break;
        const database = await notionRequestWithContext<SearchResult>(context, `databases/${encodeURIComponent(item.id!)}`);
        const dataSources = database.data_sources ?? [];
        for (const dataSource of dataSources) {
          if (!dataSource.id || sources.length >= 200) continue;
          const source = await notionRequestWithContext<Record<string, unknown>>(context, `data_sources/${encodeURIComponent(dataSource.id)}`);
          const propertiesValue = source.properties;
          const properties: NotionProperty[] = propertiesValue && typeof propertiesValue === "object" && !Array.isArray(propertiesValue)
            ? Object.entries(propertiesValue as Record<string, unknown>).flatMap(([name, raw]) => {
              if (!raw || typeof raw !== "object") return [];
              const property = raw as Record<string, unknown>;
              return typeof property.id === "string" && typeof property.type === "string" ? [{ id: property.id, name, type: property.type }] : [];
            }) : [];
          sources.push({
            id: dataSource.id,
            name: (dataSource.name ?? "Untitled data source").slice(0, 200),
            databaseId: item.id!,
            databaseName: displayTitle(database.title),
            properties,
          });
        }
      }
      searchPages += 1;
      cursor = search.has_more && typeof search.next_cursor === "string" ? search.next_cursor : null;
      if (search.has_more && !cursor) throw new Error("PAGINATION_INCOMPLETE");
    } while (cursor && searchPages < 10 && sources.length < 200);
    if (cursor) throw new Error("PAGINATION_INCOMPLETE");
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String((error as Error & { code: string }).code) :
      error instanceof Error && error.message === "PAGINATION_INCOMPLETE" ? "PAGINATION_INCOMPLETE" : "NOTION_SOURCE_DISCOVERY_FAILED";
    return jsonResponse(request, { error: code }, 502);
  }
  return jsonResponse(request, { sources });
});
