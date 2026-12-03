import { getCorsHeaders, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { getNotionContext, notionPostWithContext, notionRequestWithContext } from "../_shared/notion-auth.ts";
import type { NotionProperty } from "../_shared/notion.ts";
import { isUuid } from "../_shared/ai.ts";

type DatabaseObject = {
  id?: string;
  object?: string;
  title?: { plain_text?: string }[];
  properties?: Record<string, unknown>;
};
type Page<T> = { results?: T[]; has_more?: boolean; next_cursor?: string | null };

function displayTitle(title: unknown) {
  if (!Array.isArray(title)) return "Untitled database";
  const value = title
    .map((part) =>
      part && typeof part === "object" && typeof (part as Record<string, unknown>).plain_text === "string"
        ? (part as { plain_text: string }).plain_text
        : ""
    )
    .join("")
    .trim();
  return value.slice(0, 200) || "Untitled database";
}

function extractProperties(database: DatabaseObject): NotionProperty[] {
  const raw = database.properties;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw).flatMap(([name, property]) => {
    if (!property || typeof property !== "object") return [];
    const p = property as Record<string, unknown>;
    return typeof p.id === "string" && typeof p.type === "string"
      ? [{ id: p.id, name, type: p.type }]
      : [];
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 4_000);
  if (!body || !isUuid(body.workspaceId) || !isUuid(body.connectionId) || !isUuid(body.projectId)) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  const context = await getNotionContext(request, body.workspaceId, body.connectionId, body.projectId);
  if (!context) return jsonResponse(request, { error: "FORBIDDEN_OR_CONNECTION_UNAVAILABLE" }, 403);

  const sources: { id: string; name: string; databaseId: string; databaseName: string; properties: NotionProperty[] }[] = [];
  let cursor: string | null = null;
  let searchPages = 0;
  try {
    do {
      // Search returns database objects with their properties inline — no separate
      // data_sources endpoint needed. Each database IS the data source.
      const search = await notionPostWithContext<Page<DatabaseObject>>(context, "search", {
        filter: { property: "object", value: "database" },
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      const databases = (search.results ?? []).filter(
        (item) => item.object === "database" && typeof item.id === "string"
      );
      for (const database of databases) {
        if (sources.length >= 200) break;
        // The search result already contains the database schema (properties).
        // Fetch the full database object only if properties are absent (e.g. partial search result).
        let fullDatabase = database;
        if (!database.properties) {
          fullDatabase = await notionRequestWithContext<DatabaseObject>(
            context,
            `databases/${encodeURIComponent(database.id!)}`,
          );
        }
        const name = displayTitle(fullDatabase.title ?? database.title);
        const properties = extractProperties(fullDatabase);
        // Use the database ID as both the source ID and the database ID.
        // The sync functions query this database directly via databases/{id}/query.
        sources.push({
          id: database.id!,
          name,
          databaseId: database.id!,
          databaseName: name,
          properties,
        });
      }
      searchPages += 1;
      cursor = search.has_more && typeof search.next_cursor === "string" ? search.next_cursor : null;
      if (search.has_more && !cursor) throw new Error("PAGINATION_INCOMPLETE");
    } while (cursor && searchPages < 10 && sources.length < 200);
    if (cursor) throw new Error("PAGINATION_INCOMPLETE");
  } catch (error) {
    const code =
      error instanceof Error && "code" in error
        ? String((error as Error & { code: string }).code)
        : error instanceof Error && error.message === "PAGINATION_INCOMPLETE"
          ? "PAGINATION_INCOMPLETE"
          : "NOTION_SOURCE_DISCOVERY_FAILED";
    console.error("notion-data-sources: discovery failed:", code, error instanceof Error ? error.message : error);
    return jsonResponse(request, { error: code }, 502);
  }
  return jsonResponse(request, { sources });
});
