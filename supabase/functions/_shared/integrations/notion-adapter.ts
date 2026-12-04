import type { IntegrationProviderAdapter, IntegrationResourceDescriptor } from "./contracts.ts";

type NotionProperty = { id: string; name: string; type: string };
type DiscoveredNotionDataSource = {
  id?: unknown;
  name?: unknown;
  databaseId?: unknown;
  databaseName?: unknown;
  properties?: unknown;
};

function isProperty(value: unknown): value is NotionProperty {
  return Boolean(
    value && typeof value === "object" &&
    typeof (value as NotionProperty).id === "string" &&
    typeof (value as NotionProperty).name === "string" &&
    typeof (value as NotionProperty).type === "string",
  );
}

export const notionIntegrationAdapter: IntegrationProviderAdapter = {
  provider: "notion",
  operations: [{
    name: "create_task",
    description: "Create a task in a configured Notion task database.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "A concise task title." },
        description: { type: "string", description: "Optional task details." },
        status: { type: "string", enum: ["todo", "in_progress", "in_review", "completed"] },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        deadline: { type: "string", description: "Optional ISO calendar date in YYYY-MM-DD format." },
      },
      required: ["title"],
      additionalProperties: false,
    },
    effect: "write",
    confirmation: "always",
    idempotency: "reconcile_before_retry",
  }],

  normalizeResource(value: unknown): IntegrationResourceDescriptor | null {
    if (!value || typeof value !== "object") return null;
    const source = value as DiscoveredNotionDataSource;
    if (
      typeof source.id !== "string" || !source.id.trim() || source.id.length > 300 ||
      typeof source.databaseId !== "string" || !source.databaseId.trim() || source.databaseId.length > 300 ||
      typeof source.name !== "string" || !source.name.trim() || source.name.length > 200 ||
      typeof source.databaseName !== "string" || !source.databaseName.trim() || source.databaseName.length > 200 ||
      !Array.isArray(source.properties) || !source.properties.every(isProperty)
    ) return null;

    const properties = source.properties.map(({ id, name, type }) => ({ id, name, type }));
    return {
      resource_kind: "notion_data_source",
      provider_resource_id: source.id,
      container_resource_id: source.databaseId,
      display_name: `${source.databaseName} / ${source.name}`.slice(0, 300),
      canonical_url: null,
      schema_snapshot: { properties },
    };
  },
};
