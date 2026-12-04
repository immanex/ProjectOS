import { describe, expect, it, vi } from "vitest";
import { discoverAllNotionPages } from "./notion-bulk-discovery";

function page(id: string, indexStatus = "not_indexed") {
  return {
    id,
    providerResourceId: id,
    kind: "page" as const,
    title: id,
    url: null,
    parentDataSourceId: null,
    status: "available",
    indexStatus,
    lastIndexedAt: null,
  };
}

describe("discoverAllNotionPages", () => {
  it("paginates page search and database rows, then removes duplicate pages", async () => {
    const invoke = vi.fn()
      .mockResolvedValueOnce({ data: {
        items: [page("standalone"), page("row-1")],
        dataSources: [{ providerResourceId: "source-1", title: "Project database" }],
        nextCursors: { pages: "page-cursor", dataSources: null },
      }, error: null })
      .mockResolvedValueOnce({ data: {
        items: [page("standalone-2")],
        dataSources: [],
        nextCursors: { pages: null, dataSources: null },
      }, error: null })
      .mockResolvedValueOnce({ data: { items: [page("row-1"), page("row-2")], nextCursor: "db-cursor" }, error: null })
      .mockResolvedValueOnce({ data: { items: [page("row-3")], nextCursor: null }, error: null });

    const result = await discoverAllNotionPages({
      workspaceId: "workspace",
      connectionId: "connection",
      invoke,
    });

    expect(result.pages.map((resource) => resource.providerResourceId)).toEqual([
      "standalone", "row-1", "standalone-2", "row-2", "row-3",
    ]);
    expect(result.pages.every((resource) => resource.connectionId === "connection")).toBe(true);
    expect(result.databases).toBe(1);
    expect(result.failedDatabases).toEqual([]);
    expect(result.truncated).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(4);
    expect(invoke.mock.calls[1][0]).toMatchObject({ cursors: { pages: "page-cursor", dataSources: null } });
    expect(invoke.mock.calls[2][0]).toMatchObject({ action: "browse", dataSourceId: "source-1" });
  });

  it("reports the bounded result when the page safety limit is reached", async () => {
    const invoke = vi.fn().mockResolvedValue({
      data: {
        items: [page("one"), page("two")],
        dataSources: [],
        nextCursors: { pages: "more", dataSources: null },
      },
      error: null,
    });

    const result = await discoverAllNotionPages({
      workspaceId: "workspace",
      connectionId: "connection",
      invoke,
      pageLimit: 1,
    });

    expect(result.pages).toHaveLength(1);
    expect(result.truncated).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
