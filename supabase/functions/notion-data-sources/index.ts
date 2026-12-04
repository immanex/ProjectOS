
import { getCorsHeaders, jsonResponse, optionsResponse, readJsonBody, isUuid } from "../_shared/ai.ts";
import { getNotionContext, notionPostWithContext, notionRequestWithContext } from "../_shared/notion-auth.ts";
import type { NotionProperty } from "../_shared/notion.ts";
import { notionIntegrationAdapter } from "../_shared/integrations/notion-adapter.ts";
import { IntegrationProviderRegistry } from "../_shared/integrations/registry.ts";

const integrationProviders = new IntegrationProviderRegistry();
integrationProviders.register(notionIntegrationAdapter);

type DataSource = {
  id?: string;
  object?: string;
  title?: unknown;
  parent?: { database_id?: string };
  properties?: Record<string, unknown>;
};

type Database = {
  title?: unknown;
  data_sources?: { id: string; name: string }[];
};

type Page<T> = {
  results?: T[];
  has_more?: boolean;
  next_cursor?: string | null;
};

function displayTitle(title: unknown, fallback: string) {
  if (!Array.isArray(title)) return fallback;

  const value = title
    .map((part) =>
      part && typeof part.plain_text === "string"
        ? part.plain_text
        : ""
    )
    .join("")
    .trim();

  return value.slice(0, 200) || fallback;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);

  if (request.method !== "POST") {
    return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  }

  if (!getCorsHeaders(request).allowed) {
    return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  }

  const body = await readJsonBody(request, 4_000);

  if (
    !body ||
    !isUuid(body.workspaceId) ||
    !isUuid(body.connectionId) ||
    !isUuid(body.projectId)
  ) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }

  const context = await getNotionContext(
    request,
    body.workspaceId,
    body.connectionId,
    body.projectId
  );

  if (!context) {
    console.error("notion-data-sources: context unavailable");
    return jsonResponse(
      request,
      { error: "FORBIDDEN_OR_CONNECTION_UNAVAILABLE" },
      403
    );
  }

  const sources: {
    id: string;
    name: string;
    databaseId: string;
    databaseName: string;
    properties: NotionProperty[];
  }[] = [];

  const databaseCache = new Map<string, Database>();

  let cursor: string | null = null;
  let searchPages = 0;

  try {
    do {
      const search: Page<DataSource> = await notionPostWithContext<Page<DataSource>>(
        context,
        "search",
        {
          filter: {
            property: "object",
            value: "data_source",
          },
          page_size: 100,
          ...(cursor ? { start_cursor: cursor } : {}),
        }
      );

      if (!Array.isArray(search.results)) {
        throw new Error("INVALID_SEARCH_RESPONSE");
      }

      for (const source of search.results) {
        if (
          source.object !== "data_source" ||
          typeof source.id !== "string"
        ) continue;

        if (sources.length >= 200) {
          throw new Error("PAGINATION_INCOMPLETE");
        }

        const databaseId = source.parent?.database_id;

        if (typeof databaseId !== "string") {
          throw new Error("INVALID_DATA_SOURCE_PARENT");
        }

        let database = databaseCache.get(databaseId);

        if (!database) {
          database = await notionRequestWithContext<Database>(
            context,
            `databases/${encodeURIComponent(databaseId)}`
          );

          databaseCache.set(databaseId, database);
        }

        const fullSource = source.properties
          ? source
          : await notionRequestWithContext<DataSource>(
              context,
              `data_sources/${encodeURIComponent(source.id)}`
            );

        if (
          !fullSource.properties ||
          typeof fullSource.properties !== "object" ||
          Array.isArray(fullSource.properties)
        ) {
          throw new Error("INVALID_DATA_SOURCE_SCHEMA");
        }

        const properties: NotionProperty[] =
          Object.entries(fullSource.properties).flatMap(
            ([name, raw]) => {
              if (!raw || typeof raw !== "object") return [];

              const property = raw as Record<string, unknown>;

              return typeof property.id === "string" &&
                typeof property.type === "string"
                ? [{ id: property.id, name, type: property.type }]
                : [];
            }
          );

        const databaseName = displayTitle(
          database.title,
          "Untitled database"
        );

        const sourceName = database.data_sources
          ?.find((item) => item.id === source.id)?.name;

        sources.push({
          id: source.id,
          name: sourceName || displayTitle(fullSource.title, databaseName),
          databaseId,
          databaseName,
          properties,
        });
      }

      searchPages++;

      cursor =
        search.has_more && typeof search.next_cursor === "string"
          ? search.next_cursor
          : null;

      if (search.has_more && !cursor) {
        throw new Error("PAGINATION_INCOMPLETE");
      }
    } while (cursor && searchPages < 10);

    if (cursor) throw new Error("PAGINATION_INCOMPLETE");
  } catch (error) {
    const knownErrors = [
      "PAGINATION_INCOMPLETE",
      "INVALID_SEARCH_RESPONSE",
      "INVALID_DATA_SOURCE_PARENT",
      "INVALID_DATA_SOURCE_SCHEMA",
    ];

    const code =
      error instanceof Error && "code" in error
        ? String((error as Error & { code: string }).code)
        : error instanceof Error && knownErrors.includes(error.message)
          ? error.message
          : "NOTION_SOURCE_DISCOVERY_FAILED";

    console.error("notion-data-sources: discovery failed:", code);

    return jsonResponse(request, { error: code }, 502);
  }

  const notionProvider = integrationProviders.require("notion");
  const resourceDescriptors = sources.map((source) => notionProvider.normalizeResource(source));
  if (resourceDescriptors.some((resource) => resource === null)) {
    return jsonResponse(request, { error: "INVALID_RESOURCE_CATALOG" }, 502);
  }
  const { error: catalogError } = await context.client.rpc("register_integration_resources", {
    p_connection_id: context.connectionId,
    p_resources: resourceDescriptors,
  });
  if (catalogError) {
    console.error("notion-data-sources: resource catalog registration failed");
    return jsonResponse(request, { error: "RESOURCE_CATALOG_UNAVAILABLE" }, 502);
  }

  return jsonResponse(request, { sources });
});
