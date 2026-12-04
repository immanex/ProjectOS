import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { CitationMark } from "./citations";
import { parseMarkdownBlocks, type MarkdownBlock } from "./markdown-blocks";
import { numberCitations, type NumberedSource } from "./sources";

type CitationOptions = {
  sources?: NumberedSource[];
  openSourceId?: string | null;
  onOpenSource?: (id: string) => void;
};

type InlineRenderer = (value: string) => ReactNode[];

/** One or more citations in a row, with the space before them and the punctuation that closes them. */
const CITATIONS = /^\s*((?:\[S\d{1,2}\]\s*)+)([.,;:!?)]*)$/u;
const INLINE = /(\*\*[^*]+?\*\*|__[^_]+?__|`[^`]+`|\*[^*\n]+?\*|\s*\[S\d{1,2}\](?:\s*\[S\d{1,2}\])*[.,;:!?)]*|(?<!!)\[[^\]]+\]\(https:\/\/[^)\s]+\))/gu;

function createInlineRenderer(text: string, { sources = [], openSourceId, onOpenSource }: CitationOptions): InlineRenderer {
  const numbers = numberCitations(text);
  const byNumber = new Map(sources.map((item) => [item.number, item.source]));

  const renderInline: InlineRenderer = (value) => value.split(INLINE).filter(Boolean).map((part, index) => {
    const citations = part.match(CITATIONS);
    if (citations) {
      return (
        // The no-break space ties the numbers to the word they support, so neither ends up alone on a line.
        <span className="whitespace-nowrap" key={index}>
          {index > 0 && <>&nbsp;</>}
          {[...citations[1].matchAll(/S\d{1,2}/gu)].map(([label], position) => {
            const number = numbers.get(label)!;
            const source = byNumber.get(number);
            return <CitationMark active={Boolean(source) && source?.id === openSourceId} key={position} number={number} onOpen={source && onOpenSource ? () => onOpenSource(source.id) : undefined} source={source} />;
          })}
          {citations[2]}
        </span>
      );
    }
    if ((part.startsWith("**") && part.endsWith("**")) || (part.startsWith("__") && part.endsWith("__"))) {
      return <strong className="font-semibold text-foreground" key={index}>{renderInline(part.slice(2, -2))}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <em key={index}>{renderInline(part.slice(1, -1))}</em>;
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[0.88em] text-secondary-foreground" key={index}>{part.slice(1, -1)}</code>;
    }
    const link = part.match(/^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/u);
    if (link) return <a className="font-medium text-brand underline underline-offset-3 hover:decoration-2" href={link[2]} key={index} rel="noreferrer" target="_blank">{link[1]}</a>;
    return part;
  });
  return renderInline;
}

function Block({ block, renderInline, nested = false }: { block: MarkdownBlock; renderInline: InlineRenderer; nested?: boolean }) {
  switch (block.kind) {
    case "heading": {
      const Heading = block.level <= 2 ? "h4" : "h5";
      return <Heading className={cn("font-semibold text-foreground not-first:pt-2", block.level <= 2 ? "text-base tracking-[-0.01em]" : "text-15")}>{renderInline(block.text)}</Heading>;
    }
    case "paragraph":
      return <p>{renderInline(block.text)}</p>;
    case "quote":
      return <blockquote className="border-l-2 border-accent-strong pl-4 text-muted-foreground">{renderInline(block.text)}</blockquote>;
    case "code":
      return <pre className="overflow-x-auto rounded-lg border bg-muted p-3.5 font-mono text-13 leading-relaxed text-foreground"><code>{block.text}</code></pre>;
    case "rule":
      return <hr className="my-5" />;
    case "table":
      return (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="border-b bg-muted/60"><tr>{block.header.map((cell, index) => <th className="px-3.5 py-2 text-13 font-semibold" key={index} scope="col">{renderInline(cell)}</th>)}</tr></thead>
            <tbody className="divide-y">{block.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, index) => <td className="px-3.5 py-2 align-top" key={index}>{renderInline(cell)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List className={cn("space-y-1.5 pl-5 marker:text-subtle-foreground", block.ordered ? "list-decimal marker:tabular-nums" : "list-disc", nested && "mt-1.5")} start={block.ordered ? block.start : undefined}>
          {block.items.map((item, index) => (
            <li className="pl-1" key={index}>
              {renderInline(item.text)}
              {item.children.map((child, childIndex) => <Block block={child} key={childIndex} nested renderInline={renderInline} />)}
            </li>
          ))}
        </List>
      );
    }
  }
}

export function AssistantMarkdown({ text, className, ...citations }: { text: string; className?: string } & CitationOptions) {
  const renderInline = createInlineRenderer(text, citations);
  return (
    <div className={cn("space-y-3 text-15 leading-[1.65] text-foreground wrap-break-word", className)}>
      {parseMarkdownBlocks(text).map((block, index) => <Block block={block} key={index} renderInline={renderInline} />)}
    </div>
  );
}
