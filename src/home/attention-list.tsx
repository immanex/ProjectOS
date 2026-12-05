import { CalendarClock, CircleCheck, Plug, RotateCw } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { List, ListRow, Section } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/states";
import { Status } from "@/components/ui/status";
import { apps } from "@/integrations/apps";
import { cn } from "@/lib/cn";
import type { AttentionItem } from "./home-model";

function Mark({ mark, className }: { mark: AttentionItem["mark"]; className?: string }) {
  const Logo = "app" in mark ? apps.find((app) => app.id === mark.app)?.logo : undefined;
  if (Logo) {
    return <span aria-hidden="true" className={cn("grid size-9 shrink-0 place-items-center rounded-lg border bg-card", className)}><Logo className="size-4.5" /></span>;
  }
  const Icon = "symbol" in mark && mark.symbol === "overdue" ? CalendarClock : Plug;
  return <span aria-hidden="true" className={cn("grid size-9 shrink-0 place-items-center rounded-lg bg-danger-soft text-danger", className)}><Icon className="size-4.5" /></span>;
}

type AttentionListProps = {
  items: AttentionItem[];
  loading: boolean;
  /** Tasks didn't load, so late work can't be shown. */
  failed: boolean;
  onRetry: () => void;
  retrying: boolean;
};

/** Everything that is waiting on you, each with the one control that deals with it. */
export function AttentionList({ items, loading, failed, onRetry, retrying }: AttentionListProps) {
  return (
    <Section title="Needs your attention">
      {failed && (
        <Notice
          action={<Button className="-my-1" loading={retrying} onClick={onRetry} size="sm" variant="outline">{!retrying && <RotateCw aria-hidden="true" />}Try again</Button>}
          className="mb-3"
          tone="danger"
        >
          Your tasks couldn't load, so late work may be missing here.
        </Notice>
      )}
      {loading ? (
        <SkeletonList label="Loading what needs your attention" rows={2} />
      ) : items.length === 0 ? (
        <div className="flex items-center gap-3.5 rounded-xl border border-dashed border-border-strong px-4 py-4 sm:px-5">
          <CircleCheck aria-hidden="true" className="size-5 shrink-0 text-success" />
          <div>
            <p className="text-sm font-medium">Nothing needs you right now</p>
            <p className="text-13 text-muted-foreground">Approvals, late work and problems with your apps show up here.</p>
          </div>
        </div>
      ) : (
        <List>
          {items.map((item) => (
            // On a phone the control moves under the words, so they keep the full width.
            <ListRow className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2.5 sm:grid-cols-[auto_minmax(0,1fr)_auto]" key={item.key}>
              <Mark className="max-sm:self-start" mark={item.mark} />
              <div>
                <p className="text-sm font-medium wrap-anywhere">{item.title}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-13 text-muted-foreground">
                  <Status tone={item.tone}>{item.status}</Status>
                  {item.detail && <><span aria-hidden="true" className="max-sm:hidden">·</span><span className="max-sm:basis-full">{item.detail}</span></>}
                </p>
              </div>
              <Link
                aria-label={`${item.label}, ${item.title}`}
                className={buttonVariants({ size: "sm", variant: "outline", className: "justify-self-start max-sm:col-start-2" })}
                state={item.state}
                to={item.to}
              >
                {item.label}
              </Link>
            </ListRow>
          ))}
        </List>
      )}
    </Section>
  );
}
