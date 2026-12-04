import { describe, expect, it } from "vitest";
import {
  addDocumentTitleToKnowledgeChunks,
  chunkNotionKnowledge,
  collectNotionKnowledgeSegments,
  completeNotionPageProperties,
  notionPagePropertySegments,
  notionPageStructuredProperties,
  NotionKnowledgeLimitError,
} from "./notion-knowledge.ts";

describe("Notion knowledge traversal", () => {
  it("follows block pagination and bounded nested children", async () => {
    const calls: string[] = [];
    const pages: Record<string, (cursor: string | null) => { results: Array<Record<string, unknown>>; has_more?: boolean; next_cursor?: string }> = {
      root: (cursor) => cursor === null
        ? { results: [{ id: "a", type: "paragraph", paragraph: { rich_text: [{ plain_text: "First" }] }, has_children: true }], has_more: true, next_cursor: "root-next" }
        : { results: [{ id: "b", type: "heading_1", heading_1: { rich_text: [{ plain_text: "Second" }] } }] },
      a: () => ({ results: [{ id: "c", type: "bulleted_list_item", bulleted_list_item: { rich_text: [{ plain_text: "Nested" }] } }] }),
    };
    const segments = await collectNotionKnowledgeSegments("root", async (id, cursor) => {
      calls.push(`${id}:${cursor ?? "first"}`);
      return pages[id](cursor);
    });
    expect(calls).toEqual(["root:first", "a:first", "root:root-next"]);
    expect(segments.map((item) => item.text)).toEqual(["First", "Nested", "Second"]);
  });

  it("fails closed on a page cursor without a next cursor", async () => {
    await expect(collectNotionKnowledgeSegments("root", async () => ({ results: [], has_more: true })))
      .rejects.toMatchObject({ code: "PAGINATION_INCOMPLETE" });
  });

  it("stops traversal at configured block and depth limits", async () => {
    await expect(collectNotionKnowledgeSegments("root", async () => ({
      results: [{ id: "a", type: "paragraph", paragraph: { rich_text: [{ plain_text: "a" }] } }],
    }), { maxBlocks: 0 })).rejects.toBeInstanceOf(NotionKnowledgeLimitError);
    await expect(collectNotionKnowledgeSegments("root", async (id) => ({
      results: [{ id: `${id}-child`, type: "toggle", has_children: true, toggle: { rich_text: [] } }],
    }), { maxDepth: 1 })).rejects.toMatchObject({ code: "CONTENT_LIMIT_EXCEEDED" });
  });

  it("preserves source block references while splitting long block text", () => {
    const chunks = chunkNotionKnowledge([{ blockId: "block-1", blockType: "paragraph", text: `${"A sentence. ".repeat(900)}` }]);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk, index) => chunk.block_id === "block-1" && chunk.ordinal === index)).toBe(true);
    expect(chunks.every((chunk) => chunk.content.length <= 4_500)).toBe(true);
  });

  it("extracts readable Notion database property values without exposing property IDs as content", () => {
    const segments = notionPagePropertySegments("page-1", {
      Name: { id: "title-id", type: "title", title: [{ plain_text: "2026-12-04" }] },
      Project: { id: "project-id", type: "rich_text", rich_text: [{ plain_text: "Project Atlas" }] },
      Status: { id: "status-id", type: "status", status: { name: "In progress" } },
      Due: { id: "due-id", type: "date", date: { start: "2026-12-05" } },
      Complete: { id: "complete-id", type: "checkbox", checkbox: false },
      Tags: { id: "tags-id", type: "multi_select", multi_select: [{ name: "Planning" }, { name: "Review" }] },
    });

    expect(segments.map((segment) => segment.text)).toEqual([
      "Project: Project Atlas",
      "Status: In progress",
      "Due: 2026-12-05",
      "Complete: No",
      "Tags: Planning, Review",
    ]);
    expect(segments.map((segment) => segment.blockId)).toEqual(["project-id", "status-id", "due-id", "complete-id", "tags-id"]);
  });

  it("retains typed field identities for exact database filters and citations", () => {
    const fields = notionPageStructuredProperties("page-1", {
      Name: { id: "title-id", type: "title", title: [{ plain_text: "Design homepage" }] },
      Status: { id: "status-id", type: "status", status: { name: "Not started" } },
      Priority: { id: "priority-id", type: "select", select: { name: "High" } },
      Assignee: { id: "people-id", type: "people", people: [{ name: "Ada Lovelace" }] },
      "Due Date": { id: "date-id", type: "date", date: { start: "2026-12-08" } },
    });

    expect(fields).toEqual([
      { id: "status-id", name: "Status", type: "status", value: "Not started" },
      { id: "priority-id", name: "Priority", type: "select", value: "High" },
      { id: "people-id", name: "Assignee", type: "people", value: "Ada Lovelace" },
      { id: "date-id", name: "Due Date", type: "date", value: "2026-12-08" },
    ]);
  });

  it("reads all pages of a truncated relation property before indexing", async () => {
    const cursors: Array<string | null> = [];
    const completed = await completeNotionPageProperties({
      Related: { id: "relation-id", type: "relation", relation: [{ id: "page-a" }], has_more: true },
    }, async (id, cursor) => {
      expect(id).toBe("relation-id");
      cursors.push(cursor);
      return cursor === null
        ? { object: "list", results: [{ type: "relation", relation: { id: "page-a" } }], has_more: true, next_cursor: "next" }
        : { object: "list", results: [{ type: "relation", relation: { id: "page-b" } }], has_more: false };
    });
    expect(cursors).toEqual([null, "next"]);
    expect(notionPageStructuredProperties("page", completed))
      .toEqual([{ id: "relation-id", name: "Related", type: "relation", value: "2 linked pages" }]);
  });

  it("fails instead of storing a partially paginated property or silently omitting fields", async () => {
    await expect(completeNotionPageProperties({
      Assignee: { id: "people-id", type: "people", people: Array.from({ length: 25 }, () => ({ name: "A" })) },
    }, async () => ({ object: "list", results: [], has_more: true })))
      .rejects.toMatchObject({ code: "PAGINATION_INCOMPLETE" });
    expect(() => notionPageStructuredProperties("page", Object.fromEntries(
      Array.from({ length: 101 }, (_, index) => [`Field ${index}`, { id: `id-${index}`, type: "number", number: index }]),
    ))).toThrow("CONTENT_LIMIT_EXCEEDED");
  });

  it("adds original and split title words to the searchable first chunk", () => {
    const [first, second] = addDocumentTitleToKnowledgeChunks("ProjectOS Test", [
      { ordinal: 0, block_id: "block-1", locator: "paragraph 1", content: "First section" },
      { ordinal: 1, block_id: "block-2", locator: "paragraph 2", content: "Second section" },
    ]);

    expect(first.content).toContain("Document title: ProjectOS Test");
    expect(first.content).toContain("Title keywords: Project OS Test");
    expect(first.content).toContain("First section");
    expect(second.content).toBe("Second section");
  });
});
