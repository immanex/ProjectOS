import { describe, expect, it } from "vitest";
import { assertCompleteNotionListPage, buildNotionPageCreate, buildNotionPageUpdate, getNotionProperties, mapNotionPage, validateFieldMapping } from "./notion.ts";

describe("Notion list completeness", () => {
  it("rejects a capped or cursorless provider response before cataloging rows", () => {
    expect(() => assertCompleteNotionListPage({ has_more: false, next_cursor: null })).not.toThrow();
    expect(() => assertCompleteNotionListPage({ has_more: true, next_cursor: "cursor" })).not.toThrow();
    expect(() => assertCompleteNotionListPage({ has_more: false, request_status: { type: "incomplete" } }))
      .toThrow("PROVIDER_RESULT_INCOMPLETE");
    expect(() => assertCompleteNotionListPage({ has_more: true, next_cursor: null }))
      .toThrow("PROVIDER_PAGINATION_INCOMPLETE");
  });
});

const schema = {
  properties: {
    Name: { id: "title_id", type: "title", title: {} },
    Notes: { id: "notes_id", type: "rich_text", rich_text: {} },
    Stage: { id: "status_id", type: "status", status: { options: [{ name: "Not started" }, { name: "In progress" }, { name: "Done" }] } },
    Priority: { id: "priority_id", type: "select", select: { options: [{ name: "Low" }, { name: "Medium" }, { name: "Urgent" }] } },
    Due: { id: "date_id", type: "date", date: {} },
  },
};
const mapping = { title: "title_id", description: "notes_id", status: "status_id", priority: "priority_id", deadline: "date_id" };

describe("Notion property mapping", () => {
  it("checks property identity and supported property kinds", () => {
    const properties = getNotionProperties(schema);
    expect(validateFieldMapping(mapping, properties)).toBe(true);
    expect(validateFieldMapping({ ...mapping, title: "notes_id" }, properties)).toBe(false);
    expect(validateFieldMapping({ ...mapping, priority: "date_id" }, properties)).toBe(false);
    expect(validateFieldMapping({ ...mapping, deadline: "status_id" }, properties)).toBe(false);
    expect(validateFieldMapping({ ...mapping, sync_marker: "notes_id" }, properties)).toBe(false);
  });

  it("maps pages by provider property IDs and normalizes supported task values", () => {
    const record = mapNotionPage({
      id: "notion-page-1",
      last_edited_time: "2026-12-03T10:00:00.000Z",
      properties: {
        Name: { id: "title_id", type: "title", title: [{ plain_text: "Release checklist" }] },
        Notes: { id: "notes_id", type: "rich_text", rich_text: [{ plain_text: "Confirm approvals" }] },
        Stage: { id: "status_id", type: "status", status: { name: "In progress" } },
        Priority: { id: "priority_id", type: "select", select: { name: "Urgent" } },
        Due: { id: "date_id", type: "date", date: { start: "2026-12-10" } },
      },
    }, mapping);
    expect(record).toEqual({
      external_record_id: "notion-page-1",
      title: "Release checklist",
      description: "Confirm approvals",
      status: "in_progress",
      priority: "high",
      deadline: "2026-12-10",
      remote_modified_at: "2026-12-03T10:00:00.000Z",
    });
    expect(mapNotionPage({ id: "page-2", properties: { Name: { type: "title", title: [{ plain_text: "Task" }] }, Stage: { type: "status", status: { name: "On hold" } } } }, mapping)).toBeNull();
  });

  it("builds idempotent page property updates using the selected property IDs", () => {
    const payload = buildNotionPageUpdate(schema, mapping, {
      title: "Release checklist",
      description: "Confirm approvals",
      status: "in_progress",
      priority: "high",
      deadline: "2026-12-10",
    }, "update");
    expect(payload).toEqual({
      properties: {
        title_id: { title: [{ type: "text", text: { content: "Release checklist" } }] },
        notes_id: { rich_text: [{ type: "text", text: { content: "Confirm approvals" } }] },
        status_id: { status: { name: "In progress" } },
        priority_id: { select: { name: "Urgent" } },
        date_id: { date: { start: "2026-12-10" } },
      },
    });
    expect(buildNotionPageUpdate(schema, mapping, {}, "delete")).toEqual({ archived: true });
  });

  it("includes an operation marker for safe reconciliation of page creation", () => {
    const createMapping = { ...mapping, sync_marker: "notes_id" };
    const properties = getNotionProperties(schema);
    expect(validateFieldMapping(createMapping, properties)).toBe(false);

    const markerSchema = { properties: { ...schema.properties, Marker: { id: "marker_id", type: "rich_text", rich_text: {} } } };
    const safeMapping = { ...mapping, sync_marker: "marker_id" };
    expect(validateFieldMapping(safeMapping, getNotionProperties(markerSchema))).toBe(true);
    expect(buildNotionPageCreate(markerSchema, safeMapping, {
      title: "Checklist", description: null, status: "todo", priority: "medium", deadline: null,
    }, "source-id", "projectos-operation-123")).toEqual({
      parent: { type: "data_source_id", data_source_id: "source-id" },
      properties: {
        title_id: { title: [{ type: "text", text: { content: "Checklist" } }] },
        notes_id: { rich_text: [] },
        status_id: { status: { name: "Not started" } },
        priority_id: { select: { name: "Medium" } },
        date_id: { date: null },
        marker_id: { rich_text: [{ type: "text", text: { content: "projectos-operation-123" } }] },
      },
    });
  });
});


describe("validateFieldMapping — data source schema compatibility", () => {
  // Mirrors the exact property shape returned by GET /v1/data_sources/{id}
  // which notion-map-source fetches to validate a user-submitted mapping.
  const dataSourceSchema = {
    object: "data_source",
    id: "ds-abc-123",
    properties: {
      "Task Name": { id: "title%7Cid", type: "title" },
      "Description": { id: "rtxt%7Cid", type: "rich_text" },
      "Status":      { id: "stat%7Cid", type: "status" },
      "Priority":    { id: "pri%7Cid",  type: "select" },
      "Due Date":    { id: "date%7Cid", type: "date" },
    },
  };
  const properties = getNotionProperties(dataSourceSchema);

  it("extracts properties from a data source schema (URL-encoded IDs preserved)", () => {
    expect(properties).toHaveLength(5);
    expect(properties.find((p) => p.id === "title%7Cid")?.type).toBe("title");
    expect(properties.find((p) => p.id === "stat%7Cid")?.type).toBe("status");
  });

  it("accepts a title-only mapping (minimum valid mapping)", () => {
    expect(validateFieldMapping({ title: "title%7Cid" }, properties)).toBe(true);
  });

  it("accepts a complete five-field mapping", () => {
    expect(validateFieldMapping({
      title:       "title%7Cid",
      description: "rtxt%7Cid",
      status:      "stat%7Cid",
      priority:    "pri%7Cid",
      deadline:    "date%7Cid",
    }, properties)).toBe(true);
  });

  it("rejects a mapping where title is mapped to a non-title property", () => {
    expect(validateFieldMapping({ title: "rtxt%7Cid" }, properties)).toBe(false);
  });

  it("rejects a mapping with duplicate property IDs", () => {
    expect(validateFieldMapping({
      title:       "title%7Cid",
      description: "title%7Cid",
    }, properties)).toBe(false);
  });

  it("rejects a mapping with an unknown property ID", () => {
    expect(validateFieldMapping({ title: "nonexistent-id" }, properties)).toBe(false);
  });

  it("rejects a mapping with an incorrect property type (date mapped to title slot)", () => {
    expect(validateFieldMapping({ title: "date%7Cid" }, properties)).toBe(false);
  });

  it("rejects optional fields mapped with empty string (must be omitted entirely)", () => {
    // Empty string is not a valid property ID
    expect(validateFieldMapping({ title: "title%7Cid", description: "" }, properties)).toBe(false);
  });

  it("omitting optional fields is valid (no empty strings or nulls submitted)", () => {
    // Optional fields must simply not be present — not set to "" or null
    const mappingWithOptionals: Record<string, string> = { title: "title%7Cid" };
    expect(validateFieldMapping(mappingWithOptionals, properties)).toBe(true);
  });
});
