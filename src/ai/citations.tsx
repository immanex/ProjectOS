import { ArrowUpRight } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { SourceIcon } from "./source-icon";
import { describeSource, type NumberedSource, type SourceReference } from "./sources";

const mark = "mx-px inline-grid h-[1.125rem] min-w-[1.125rem] -translate-y-px place-items-center rounded-[5px] px-1 align-middle text-[0.6875rem] leading-none font-bold tabular-nums";

type CitationMarkProps = { number: number; source?: SourceReference; active?: boolean; onOpen?: () => void };

/** The small number after a claim. Until its source arrives, it is plain text rather than a dead button. */
export function CitationMark({ number, source, active = false, onOpen }: CitationMarkProps) {
  if (!source) return <span className={cn(mark, "bg-secondary text-muted-foreground")}>{number}</span>;
  const { label, title } = describeSource(source);
  return (
    <Tooltip content={<><span className="block">{title}</span><span className="block font-normal opacity-75">{label}</span></>}>
      <button
        aria-label={`Source ${number}: ${title}, ${label}`}
        aria-pressed={active}
        className={cn(mark, "transition-colors", active ? "bg-primary text-primary-foreground" : "bg-accent text-accent-foreground hover:bg-accent-strong")}
        onClick={onOpen}
        type="button"
      >
        {number}
      </button>
    </Tooltip>
  );
}

type SourceListProps = { items: NumberedSource[]; openId: string | null; onToggle: (id: string) => void; panelId: string };

/** Sources as one compact row; opening one shows the passage that was used and a way to the original. */
export function SourceList({ items, openId, onToggle, panelId }: SourceListProps) {
  if (items.length === 0) return null;
  const open = items.find(({ source }) => source.id === openId);
  return (
    <div className="mt-4">
      <ul aria-label="Sources" className="flex flex-wrap gap-1.5">
        {items.map(({ number, source }) => {
          const { kind, title } = describeSource(source);
          const active = source.id === openId;
          return (
            <li className="max-w-full min-w-0" key={source.id}>
              <button
                aria-controls={active ? panelId : undefined}
                aria-expanded={active}
                className={cn(
                  "flex h-8 max-w-full items-center gap-1.5 rounded-lg border bg-card pr-2.5 pl-2 text-13 text-muted-foreground transition-colors hover:border-input hover:text-foreground pointer-coarse:h-10",
                  active && "border-primary text-foreground hover:border-primary",
                )}
                onClick={() => onToggle(source.id)}
                type="button"
              >
                <span className="text-xs font-bold text-subtle-foreground tabular-nums">{number}</span>
                <SourceIcon kind={kind} />
                <span className="truncate">{title}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {open && <SourcePassage id={panelId} source={open.source} />}
    </div>
  );
}

function SourcePassage({ id, source }: { id: string; source: SourceReference }) {
  const { kind, label, title, place } = describeSource(source);
  return (
    <div className="mt-2 animate-rise-in rounded-xl border bg-card p-4" id={id}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <SourceIcon className="mt-0.5" kind={kind} />
          <div className="min-w-0">
            <p className="text-sm font-semibold wrap-anywhere">{title}</p>
            <p className="text-xs text-subtle-foreground">{place ? `${label}, ${place}` : label}</p>
          </div>
        </div>
        {source.url && (
          <a className="inline-flex items-center gap-1 rounded-sm text-13 font-semibold text-brand hover:underline" href={source.url} rel="noreferrer" target="_blank">
            Open original<ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>
        )}
      </div>
      {source.excerpt && <p className="mt-3 max-h-48 overflow-y-auto text-13 leading-relaxed whitespace-pre-wrap text-muted-foreground wrap-anywhere">{source.excerpt}</p>}
    </div>
  );
}
