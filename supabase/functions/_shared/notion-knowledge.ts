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

export type NotionStructuredProperty = {
  id: string;
  name: string;
  type: string;
  value: string;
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

function typedPropertyText(value: unknown, hint = ""): string {
  if (hint === "rich_text" || hint === "title") return richText(value);
  if (hint === "date") {
    const date = asObject(value);
    if (typeof date?.start !== "string") return "";
    return typeof date.end === "string" ? `${date.start} to ${date.end}` : date.start;
  }
  if (hint === "select" || hint === "status") {
    const selected = asObject(value);
    return typeof selected?.name === "string" ? selected.name : "";
  }
  if (hint === "multi_select" || hint === "people" || hint === "files") {
    if (!Array.isArray(value)) return "";
    return value.map((entry) => {
      const child = asObject(entry);
      return typeof child?.name === "string" ? child.name : "";
    }).filter(Boolean).join(", ");
  }
  if (hint === "relation" && Array.isArray(value)) {
    return `${value.length} linked page${value.length === 1 ? "" : "s"}`;
  }
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  const item = asObject(value);
  if (!item) return "";
  const type = typeof item.type === "string" ? item.type : "";
  const typedValue = item[type];
  if (type === "array" && Array.isArray(typedValue)) {
    return typedValue.map((entry) => typedPropertyText(entry)).filter(Boolean).join(", ");
  }
  return typedPropertyText(typedValue, type);
}

/** Keep stable property identities for exact, permission-filtered database queries. */
export function notionPageStructuredProperties(pageId: string, properties: Record<string, unknown>): NotionStructuredProperty[] {
  const entries = Object.entries(properties);
  if (entries.length > 100) throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");
  return entries.flatMap(([rawName, rawProperty], index) => {
    const name = rawName.replace(/\s+/gu, " ").trim().slice(0, 120);
    const property = asObject(rawProperty);
    const type = typeof property?.type === "string" ? property.type : "";
    if (!name || !type || type === "title") return [];
    const text = typedPropertyText(property?.[type], type).replace(/\s+/gu, " ").trim();
    if (!text) return [];
    if (text.length > 10_000) throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");
    const propertyId = typeof property?.id === "string" && property.id.length > 0 && property.id.length <= 300
      ? property.id
      : `${pageId}:property:${index}`;
    return [{ id: propertyId, name, type: type.slice(0, 80), value: text }];
  });
}

type NotionPropertyListPage = {
  object?: unknown;
  results?: unknown;
  has_more?: unknown;
  next_cursor?: unknown;
};

export async function completeNotionPageProperties(
  properties: Record<string, unknown>,
  fetchPropertyPage: (propertyId: string, cursor: string | null) => Promise<NotionPropertyListPage>,
  maxPages = 20,
) {
  const completed = { ...properties };
  let pageCount = 0;
  for (const [name, raw] of Object.entries(properties)) {
    const property = asObject(raw);
    const type = typeof property?.type === "string" ? property.type : "";
    const propertyId = typeof property?.id === "string" ? property.id : "";
    const value = property?.[type];
    const mentionCount = Array.isArray(value)
      ? value.filter((part) => asObject(part)?.type === "mention").length : 0;
    const needsFullValue = type === "relation" && property?.has_more === true
      || type === "people" && Array.isArray(value) && value.length >= 25
      || (type === "title" || type === "rich_text") && mentionCount >= 25
      || type === "rollup" && asObject(value)?.type === "incomplete";
    if (!needsFullValue) continue;
    if (!propertyId) throw new NotionKnowledgeLimitError("INVALID_BLOCK_RESPONSE");
    if (type === "rollup") throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");

    const items: unknown[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    do {
      pageCount++;
      if (pageCount > maxPages) throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");
      const page = await fetchPropertyPage(propertyId, cursor);
      if (page.object !== "list" || !Array.isArray(page.results) || typeof page.has_more !== "boolean") {
        throw new NotionKnowledgeLimitError("INVALID_BLOCK_RESPONSE");
      }
      for (const rawItem of page.results) {
        const item = asObject(rawItem);
        if (item?.type !== type) throw new NotionKnowledgeLimitError("INVALID_BLOCK_RESPONSE");
        items.push(item[type]);
        if (items.length > 2_000) throw new NotionKnowledgeLimitError("CONTENT_LIMIT_EXCEEDED");
      }
      if (page.has_more) {
        if (typeof page.next_cursor !== "string" || !page.next_cursor
            || seenCursors.has(page.next_cursor)) {
          throw new NotionKnowledgeLimitError("PAGINATION_INCOMPLETE");
        }
        cursor = page.next_cursor;
        seenCursors.add(cursor);
      } else {
        cursor = null;
      }
    } while (cursor);
    completed[name] = { ...property, [type]: items };
  }
  return completed;
}

export function notionPagePropertySegments(pageId: string, properties: Record<string, unknown>): NotionKnowledgeSegment[] {
  return notionPageStructuredProperties(pageId, properties).map((property) => ({
    blockId: property.id,
    blockType: `property: ${property.name}`,
    text: `${property.name}: ${property.value}`,
  }));
}

export function addDocumentTitleToKnowledgeChunks(title: string, chunks: KnowledgeChunkInput[]): KnowledgeChunkInput[] {
  const normalizedTitle = title.replace(/\s+/gu, " ").trim().slice(0, 300);
  if (!normalizedTitle || chunks.length === 0) return chunks;
  const splitTitle = normalizedTitle.replace(/([a-z0-9])([A-Z])/gu, "$1 $2");
  const prefix = `Document title: ${normalizedTitle}\nTitle keywords: ${splitTitle}\n\n`;
  return [{ ...chunks[0], content: `${prefix}${chunks[0].content}` }, ...chunks.slice(1)];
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
