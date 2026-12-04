export type ListItem = { text: string; children: MarkdownBlock[] };

export type MarkdownBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "quote"; text: string }
  | { kind: "code"; text: string }
  | { kind: "rule" }
  | { kind: "table"; header: string[]; rows: string[][] }
  | { kind: "list"; ordered: boolean; start: number; items: ListItem[] };

const FENCE = /^\s*```/u;
const HEADING = /^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/u;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/u;
const QUOTE = /^\s*>\s?(.*)$/u;
const LIST_ITEM = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(.+)$/u;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/u;

function normalize(value: string) {
  return value.replace(/\\(?=[#*`>+-])/gu, "").replace(/\r\n?/gu, "\n");
}

function tableCells(line: string) {
  return line.trim().replace(/^\|/u, "").replace(/\|$/u, "").split("|").map((cell) => cell.trim());
}

function startsTable(lines: string[], index: number) {
  return lines[index].includes("|") && index + 1 < lines.length && lines[index + 1].includes("-") && TABLE_DIVIDER.test(lines[index + 1])
    && tableCells(lines[index]).length === tableCells(lines[index + 1]).length;
}

function parseList(lines: string[], from: number): { block: MarkdownBlock; next: number } {
  const first = lines[from].match(LIST_ITEM)!;
  const indent = first[1].length;
  const ordered = first[2] !== undefined;
  const items: ListItem[] = [];
  let index = from;

  while (index < lines.length) {
    const line = lines[index];
    const match = line.match(LIST_ITEM);
    if (match) {
      const depth = match[1].length;
      if (depth < indent) break;
      if (depth >= indent + 2 && items.length > 0) {
        const nested = parseList(lines, index);
        items[items.length - 1].children.push(nested.block);
        index = nested.next;
        continue;
      }
      if ((match[2] !== undefined) !== ordered) break;
      items.push({ text: match[3].trim(), children: [] });
      index++;
      continue;
    }
    if (!line.trim()) {
      // Models often put blank lines between items. Only end the list if it really ends here.
      const following = lines[index + 1]?.match(LIST_ITEM);
      const continues = following && (following[1].length >= indent + 2
        || (following[1].length >= indent && (following[2] !== undefined) === ordered));
      if (!continues) break;
      index++;
      continue;
    }
    if (line.search(/\S/u) < indent + 2) break;
    items[items.length - 1].text += ` ${line.trim()}`;
    index++;
  }

  return { block: { kind: "list", ordered, start: ordered ? Number(first[2]) : 1, items }, next: index };
}

/** Parses the Markdown subset the assistant uses. There is no HTML or image support, by design. */
export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = normalize(markdown).split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index++;
      continue;
    }
    if (FENCE.test(line)) {
      const body: string[] = [];
      index++;
      while (index < lines.length && !FENCE.test(lines[index])) body.push(lines[index++]);
      blocks.push({ kind: "code", text: body.join("\n") });
      index++;
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      index++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: "rule" });
      index++;
      continue;
    }
    if (startsTable(lines, index)) {
      const header = tableCells(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].trim() && lines[index].includes("|")) {
        const cells = tableCells(lines[index++]);
        rows.push(header.map((_, column) => cells[column] ?? ""));
      }
      blocks.push({ kind: "table", header, rows });
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const { block, next } = parseList(lines, index);
      blocks.push(block);
      index = next;
      continue;
    }
    if (QUOTE.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && QUOTE.test(lines[index])) quote.push(lines[index++].match(QUOTE)![1]);
      blocks.push({ kind: "quote", text: quote.join(" ").trim() });
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() && !FENCE.test(lines[index]) && !HEADING.test(lines[index])
      && !LIST_ITEM.test(lines[index]) && !QUOTE.test(lines[index]) && !(paragraph.length > 0 && startsTable(lines, index))) {
      paragraph.push(lines[index++].trim());
    }
    blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
  }

  return blocks;
}
