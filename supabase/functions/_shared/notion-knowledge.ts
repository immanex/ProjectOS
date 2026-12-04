export type NotionKnowledgeBlock = {
  id?: string;
  type?: string;
  has_children?: boolean;
  [key: string]: unknown;
};

export type NotionKnowledgeSegment = {
  blockId: string;
  blockType: string;
  text: string;
};

export type BlockPage = {
  results?: NotionKnowledgeBlock[];
  has_more?: boolean;
  next_cursor?: string | null;
};

export type FetchBlockPage = (blockId: string, cursor: string | null) => Promise<BlockPage>;

export class NotionKnowledgeLimitError extends Error {
  constructor(readonly code: "PAGINATION_INCOMPLETE" | "CONTENT_LIMIT_EXCEEDED" | "INVALID_BLOCK_RESPONSE") {
    super(code);
  }
}

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function richText(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value.map((part) => {
    const item = asObject(part);
    if (!item) return "";
    if (typeof item.plain_text === "string") return item.plain_text;
    const text = asObject(item.text);
    return typeof text?.content === "string" ? text.content : "";
  }).join("");
}

export function notionBlockText(block: NotionKnowledgeBlock): string {
  const type = typeof block.type === "string" ? block.type : "";
  const value = asObject(block[type]);
  if (!value) return "";

  for (const key of ["rich_text", "title", "caption"]) {
    const text = richText(value[key]);
    if (text) return text;
  }

  if (type === "table_row" && Array.isArray(value.cells)) {
    return value.cells.map(richText).filter(Boolean).join(" | ");
  }
  if (type === "child_page" || type === "child_database") {
    return typeof value.title === "string" ? value.title : "";
  }
  if (["bookmark", "embed", "link_preview"].includes(type) && typeof value.url === "string") {
    return value.url;
  }
  return "";
}

export async function collectNotionKnowledgeSegments(
  rootId: string,
  fetchPage: FetchBlockPage,
  limits: { maxDepth?: number; maxBlocks?: number; maxPages?: number } = {},
): Promise<NotionKnowledgeSegment[]> {
  const maxDepth = limits.maxDepth ?? 8;
  const maxBlocks = limits.maxBlocks ?? 2_000;
  const maxPages = limits.maxPages ?? 120;
  const segments: NotionKnowledgeSegment[] = [];
  let totalBlocks = 0;
  let totalPages = 0;

  async function visit(parentId: string, depth: number): Promise<void> {
    if (depth > maxDepth) throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");
    let cursor: string | null = null;
    do {
      totalPages++;
      if (totalPages > maxPages) throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");
      const page = await fetchPage(parentId, cursor);
      if (!Array.isArray(page.results)) throw new NotionKnowledgeLimitError("INVALID_BLOCK_RESPONSE");

      for (const block of page.results) {
        totalBlocks++;
        if (totalBlocks > maxBlocks || typeof block.id !== "string" || typeof block.type !== "string") {
          throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");
        }
        const text = notionBlockText(block).replace(/\s+/gu, " ").trim();
        if (text) segments.push({ blockId: block.id, blockType: block.type, text });
        if (block.has_children) await visit(block.id, depth + 1);
      }

      if (page.has_more) {
        if (typeof page.next_cursor !== "string" || !page.next_cursor) {
          throw new NotionKnowledgeLimitError("PAGINATION_INCOMPLETE");
        }
        cursor = page.next_cursor;
      } else {
        cursor = null;
      }
    } while (cursor);
  }

  await visit(rootId, 0);
  return segments;
}

export type KnowledgeChunkInput = {
  ordinal: number;
  block_id: string;
  locator: string;
  content: string;
};

export function chunkNotionKnowledge(
  segments: NotionKnowledgeSegment[],
  maxChunkChars = 4_500,
): KnowledgeChunkInput[] {
  const chunks: KnowledgeChunkInput[] = [];
  for (const [segmentIndex, segment] of segments.entries()) {
    const normalized = segment.text.replace(/\s+/gu, " ").trim();
    if (!normalized) continue;
    let offset = 0;
    let part = 1;
    while (offset < normalized.length) {
      let end = Math.min(offset + maxChunkChars, normalized.length);
      if (end < normalized.length) {
        const boundary = Math.max(
          normalized.lastIndexOf(". ", end),
          normalized.lastIndexOf("? ", end),
          normalized.lastIndexOf("! ", end),
          normalized.lastIndexOf("; ", end),
        );
        if (boundary > offset + Math.floor(maxChunkChars * 0.55)) end = boundary + 1;
      }
      const content = normalized.slice(offset, end).trim();
      if (content) {
        chunks.push({
          ordinal: chunks.length,
          block_id: segment.blockId,
          locator: `${segment.blockType} ${segmentIndex + 1}${part > 1 ? `, part ${part}` : ""}`,
          content,
        });
        if (chunks.length > 300) throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");
      }
      offset = end;
      while (normalized[offset] === " ") offset++;
      part++;
    }
  }
  return chunks;
}
