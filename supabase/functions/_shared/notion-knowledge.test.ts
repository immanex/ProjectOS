import { describe, expect, it } from "vitest";
import {
  chunkNotionKnowledge,
  collectNotionKnowledgeSegments,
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
});
