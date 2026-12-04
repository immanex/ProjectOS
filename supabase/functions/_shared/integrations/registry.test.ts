import { describe, expect, it } from "vitest";
import { notionIntegrationAdapter } from "./notion-adapter.ts";
import { validateOperationInput } from "./operation-validation.ts";
import { IntegrationProviderRegistry } from "./registry.ts";

describe("integration provider registry", () => {
  it("normalizes provider names and rejects duplicate adapters", () => {
    const registry = new IntegrationProviderRegistry();
    registry.register(notionIntegrationAdapter);

    expect(registry.get("NOTION")).toBe(notionIntegrationAdapter);
    expect(registry.list()).toEqual(["notion"]);
    expect(() => registry.register(notionIntegrationAdapter)).toThrow("INTEGRATION_PROVIDER_ALREADY_REGISTERED");
  });

  it("normalizes Notion resource identity within the provider adapter", () => {
    const resource = notionIntegrationAdapter.normalizeResource({
      id: "source-a",
      name: "Deliverables",
      databaseId: "database-a",
      databaseName: "Agency work",
      properties: [{ id: "p-title", name: "Activity", type: "title" }],
    });

    expect(resource).toEqual({
      resource_kind: "notion_data_source",
      provider_resource_id: "source-a",
      container_resource_id: "database-a",
      display_name: "Agency work / Deliverables",
      canonical_url: null,
      schema_snapshot: { properties: [{ id: "p-title", name: "Activity", type: "title" }] },
    });
  });

  it("rejects incomplete source identity or property schemas", () => {
    expect(notionIntegrationAdapter.normalizeResource({ id: "same-id-in-another-account" })).toBeNull();
    expect(notionIntegrationAdapter.normalizeResource({
      id: "source-a",
      name: "Deliverables",
      databaseId: "database-a",
      databaseName: "Agency work",
      properties: [{ id: "p-title", name: "Activity" }],
    })).toBeNull();
  });

  it("requires a valid structured create-task request and confirmation policy", () => {
    const operation = notionIntegrationAdapter.operations.find((item) => item.name === "create_task");
    expect(operation).toBeDefined();
    expect(operation).toMatchObject({ effect: "write", confirmation: "always", idempotency: "reconcile_before_retry" });
    expect(validateOperationInput(operation!, { title: "Review launch plan", priority: "high" })).toBe(true);
    expect(validateOperationInput(operation!, { title: "", property_id: "hidden schema detail" })).toBe(false);
    expect(validateOperationInput(operation!, { title: "Review launch plan", priority: "urgent" })).toBe(false);
  });
});
