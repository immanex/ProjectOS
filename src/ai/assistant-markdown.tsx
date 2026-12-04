import type { ReactNode } from "react";

type MarkdownBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph" | "quote"; lines: string[] }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "code"; text: string };

function normalizeMarkdown(value: string) {
  return value
    .replace(/\\(?=[#*`>+\-])/gu, "")
    .replace(/\r\n?/gu, "\n");
}

function renderInline(value: string): ReactNode[] {
  const pattern = /(\*\*[^*]+?\*\*|__[^_]+?__|`[^`]+`|\*[^*\n]+?\*|(?<!!)\[[^\]]+\]\(https:\/\/[^)\s]+\))/gu;
  return value.split(pattern).filter(Boolean).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong className="font-bold text-[#f1f4ff]" key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("__") && part.endsWith("__")) {
      return <strong className="font-bold text-[#f1f4ff]" key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*")) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code className="rounded bg-[#101a2a] px-1.5 py-0.5 font-mono text-[0.92em] text-[#d7ceff]" key={index}>{part.slice(1, -1)}</code>;
    }
    const link = part.match(/^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/u);
    if (link) {
      return <a className="text-[#c2b8ff] underline underline-offset-2" href={link[2]} key={index} rel="noreferrer" target="_blank">{link[1]}</a>;
    }
    return part;
  });
}

function parseBlocks(markdown: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = normalizeMarkdown(markdown).split("\n");
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let quote: string[] = [];
  let code: string[] | null = null;

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ kind: "paragraph", lines: paragraph });
    paragraph = [];
  };
  const flushList = () => {
    if (list) blocks.push({ kind: "list", ...list });
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) blocks.push({ kind: "quote", lines: quote });
    quote = [];
  };

  for (const line of lines) {
    if (code) {
      if (/^\s*```/u.test(line)) {
        blocks.push({ kind: "code", text: code.join("\n") });
        code = null;
      } else {
        code.push(line);
      }
      continue;
    }
    if (/^\s*```/u.test(line)) {
      flushParagraph();
      flushList();
      flushQuote();
      code = [];
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/u);
    if (heading) {
      flushParagraph();
      flushList();
      flushQuote();
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      continue;
    }

    const unordered = line.match(/^\s*[-*+]\s+(.+)$/u);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/u);
    if (unordered || ordered) {
      flushParagraph();
      flushQuote();
      const nextList = { ordered: Boolean(ordered), item: (unordered ?? ordered)![1] };
      if (list && list.ordered !== nextList.ordered) flushList();
      list ??= { ordered: nextList.ordered, items: [] };
      list.items.push(nextList.item);
      continue;
    }

    const blockquote = line.match(/^\s*>\s?(.*)$/u);
    if (blockquote) {
      flushParagraph();
      flushList();
      quote.push(blockquote[1]);
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      flushList();
      flushQuote();
      continue;
    }

    flushList();
    flushQuote();
    paragraph.push(line.trim());
  }

  flushParagraph();
  flushList();
  flushQuote();
  if (code) blocks.push({ kind: "code", text: code.join("\n") });
  return blocks;
}

export function AssistantMarkdown({ text }: { text: string }) {
  return <div className="mt-3 space-y-3 text-sm leading-7 text-[#cfdaee]">
    {parseBlocks(text).map((block, index) => {
      if (block.kind === "heading") {
        const Heading = block.level <= 2 ? "h4" : "h5";
        return <Heading className="pt-1 text-sm font-bold text-[#e9edff]" key={index}>{renderInline(block.text)}</Heading>;
      }
      if (block.kind === "paragraph") {
        return <p key={index}>{renderInline(block.lines.join(" "))}</p>;
      }
      if (block.kind === "quote") {
        return <blockquote className="border-l-2 border-[#7568d7] pl-3 text-[#b7c4da]" key={index}>{renderInline(block.lines.join(" "))}</blockquote>;
      }
      if (block.kind === "code") {
        return <pre className="overflow-x-auto rounded-lg bg-[#101a2a] p-3 font-mono text-xs leading-5 text-[#d7ceff]" key={index}><code>{block.text}</code></pre>;
      }
      const List = block.ordered ? "ol" : "ul";
      return <List className={`${block.ordered ? "list-decimal" : "list-disc"} space-y-1 pl-5 marker:text-[#9c90ff]`} key={index}>
        {block.items.map((item, itemIndex) => <li key={itemIndex}>{renderInline(item)}</li>)}
      </List>;
    })}
  </div>;
}
