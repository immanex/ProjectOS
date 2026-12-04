import { describe, expect, it } from "vitest";
import { parseMarkdownBlocks } from "./markdown-blocks";

describe("parseMarkdownBlocks", () => {
  it("keeps numbering when the model leaves blank lines between items", () => {
    expect(parseMarkdownBlocks("1. Book the inspector\n\n2. Fit the counters")).toEqual([
      { kind: "list", ordered: true, start: 1, items: [{ text: "Book the inspector", children: [] }, { text: "Fit the counters", children: [] }] },
    ]);
  });

  it("nests indented bullets under their item and joins wrapped lines", () => {
    const [list] = parseMarkdownBlocks("1. **Inspection**\n   moved to Thursday\n   - Confirmed by Kofi\n2. Counters");
    expect(list).toEqual({
      kind: "list", ordered: true, start: 1, items: [
        { text: "**Inspection** moved to Thursday", children: [{ kind: "list", ordered: false, start: 1, items: [{ text: "Confirmed by Kofi", children: [] }] }] },
        { text: "Counters", children: [] },
      ],
    });
  });

  it("starts a numbered list where the text does", () => {
    expect(parseMarkdownBlocks("3. Third")[0]).toMatchObject({ kind: "list", ordered: true, start: 3 });
  });

  it("parses tables and pads short rows", () => {
    expect(parseMarkdownBlocks("| Task | Due |\n| --- | :---: |\n| Permit | 11 Mar |\n| Signage |\n\nAfter")).toEqual([
      { kind: "table", header: ["Task", "Due"], rows: [["Permit", "11 Mar"], ["Signage", ""]] },
      { kind: "paragraph", text: "After" },
    ]);
  });

  it("does not mistake prose with a pipe for a table", () => {
    expect(parseMarkdownBlocks("Open | closed\nStill one paragraph")).toEqual([{ kind: "paragraph", text: "Open | closed Still one paragraph" }]);
  });

  it("separates headings, quotes, rules and code, and removes escaped markers", () => {
    expect(parseMarkdownBlocks("## Risks\n> Wait for sign-off\n> first\n\n---\n```\nnpm run build\n```\n\\- literal")).toEqual([
      { kind: "heading", level: 2, text: "Risks" },
      { kind: "quote", text: "Wait for sign-off first" },
      { kind: "rule" },
      { kind: "code", text: "npm run build" },
      { kind: "list", ordered: false, start: 1, items: [{ text: "literal", children: [] }] },
    ]);
  });

  it("shows an unfinished code block while the answer is still streaming", () => {
    expect(parseMarkdownBlocks("```\npartial")).toEqual([{ kind: "code", text: "partial" }]);
  });
});
