import { describe, expect, it } from "vitest";
import {
  databaseIndexIsComplete,
  databaseTitle,
  needsKnowledgeChunkSearch,
  planStructuredKnowledgeQuestion,
  selectAuthorizedKnowledgeDatabases,
  structuredRowsForContext,
  type AuthorizedKnowledgeDatabase,
  type StructuredKnowledgeRow,
} from "./knowledge-intelligence.ts";

const catalog: AuthorizedKnowledgeDatabase[] = [
  {
    connection_id: "connection-a", data_source_id: "data-source-a",
    display_name: "ProjectOS Tasks. · ProjectOS Tasks.", source_resource_id: "resource-a",
    canonical_url: null, authorized_rows: 4, indexed_rows: 4, structured_rows: 4,
  },
  {
    connection_id: "connection-a", data_source_id: "data-source-b",
    display_name: "Journal Entries · Journal Entries", source_resource_id: "resource-b",
    canonical_url: null, authorized_rows: 20, indexed_rows: 20, structured_rows: 20,
  },
];

describe("structured knowledge planning", () => {
  it("keeps precise task answers on structured rows and simplifies source names", () => {
    const plan = planStructuredKnowledgeQuestion("Which tasks are not started?");
    expect(needsKnowledgeChunkSearch(plan, true)).toBe(false);
    expect(needsKnowledgeChunkSearch(plan, false)).toBe(true);
    expect(needsKnowledgeChunkSearch(planStructuredKnowledgeQuestion("Summarize the project"), true)).toBe(true);
    expect(databaseTitle("ProjectOS Tasks. · ProjectOS Tasks.")).toBe("ProjectOS Tasks.");
  });
  it("routes exact status and priority questions to a database row filter", () => {
    const plan = planStructuredKnowledgeQuestion("Which high-priority tasks have not started in ProjectOS Tasks?");
    expect(plan).toMatchObject({
      needed: true, countOnly: false, filterKind: "status",
      filterValues: ["not started"], priorityValues: ["high"],
    });
    expect(selectAuthorizedKnowledgeDatabases(plan, catalog, "Which high-priority tasks have not started in ProjectOS Tasks?"))
      .toEqual([catalog[0]]);
  });

  it("counts unfinished rows and continues an explicit database thread", () => {
    const plan = planStructuredKnowledgeQuestion("How many outstanding tasks are there?");
    expect(plan).toMatchObject({ needed: true, countOnly: true, filterKind: "unfinished" });
    expect(selectAuthorizedKnowledgeDatabases(plan, catalog, "How many outstanding tasks are there?", ["Show ProjectOS Tasks."]))
      .toEqual([catalog[0]]);
  });

  it("does not guess a database for an unrelated or ambiguous question", () => {
    const plan = planStructuredKnowledgeQuestion("How many records are there?");
    expect(selectAuthorizedKnowledgeDatabases(plan, catalog, "How many records are there?")).toEqual([]);
    expect(planStructuredKnowledgeQuestion("What did we decide in the chat?").needed).toBe(false);
  });

  it("keeps result completeness explicit when a report exceeds the context budget", () => {
    const row: StructuredKnowledgeRow = {
      document_id: "document-a", resource_id: "resource-a", title: "Design homepage",
      canonical_url: "https://notion.so/design-homepage", indexed_at: "2026-12-04T00:00:00Z",
      structured_properties: [
        { id: "status", name: "Status", type: "status", value: "Not started" },
        { id: "priority", name: "Priority", type: "select", value: "High" },
      ],
      total_count: 2, dataset_updated_at: "2026-12-04T00:00:00Z",
    };
    expect(structuredRowsForContext([row])).toMatchObject({ complete: true });
    expect(structuredRowsForContext([row, { ...row, title: "Develop dashboard" }], 80))
      .toMatchObject({ complete: false });
  });

  it("requires every authorized discovered row to be indexed with structured fields", () => {
    expect(databaseIndexIsComplete(catalog[0])).toBe(true);
    expect(databaseIndexIsComplete({ ...catalog[0], authorized_rows: 5 })).toBe(false);
    expect(databaseIndexIsComplete({ ...catalog[0], structured_rows: 3 })).toBe(false);
    expect(databaseIndexIsComplete({ ...catalog[0], authorized_rows: 3 })).toBe(false);
  });
});
