import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { GoogleCalendarLogo, NotionLogo } from "@/components/brand/app-logos";
import { MetaList } from "@/components/ui/meta-list";
import { Status } from "@/components/ui/status";
import { TimeAgo } from "@/components/ui/time-ago";
import { cn } from "@/lib/cn";
import { eventTime } from "@/lib/format";
import { actionState, appNames, describeFailure, describeState, type ActionApp, type ActionRecord } from "./action-records";

export function ActionAppLogo({ app, className }: { app: ActionApp; className?: string }) {
  return app === "notion" ? <NotionLogo className={className} /> : <GoogleCalendarLogo className={className} />;
}

type ActionRowProps = {
  action: ActionRecord;
  /** More facts about it, after the time: which project, or who asked. Pass several in a fragment. */
  meta?: ReactNode;
  /** Replaces the link to the finished result, for actions that still need something. */
  control?: ReactNode;
  /** Like control, but under the words, for narrow places. */
  footer?: ReactNode;
  className?: string;
};

/** One action on one line: what it was, where it stands, and the way to the result. */
export function ActionRow({ action, meta, control, footer, className }: ActionRowProps) {
  const state = actionState(action);
  const { tone, label } = describeState(state, action.change);
  const reason = state === "failed" || state === "unclear" ? describeFailure(action.app, action.errorCode) : null;
  return (
    <div className={cn("flex items-start gap-3", className)}>
      <ActionAppLogo app={action.app} className="mt-0.5 size-5" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium wrap-anywhere">{action.title}</p>
        {action.startsAt && <p className="text-13 text-muted-foreground">{eventTime(action.startsAt, null)}</p>}
        <MetaList className="mt-0.5 text-13 text-subtle-foreground">
          <Status tone={tone}>{label}</Status>
          <TimeAgo value={action.createdAt} />
          {meta}
        </MetaList>
        {reason && <p className="mt-0.5 text-13 text-pretty text-muted-foreground">{reason}</p>}
        {footer && <div className="mt-2">{footer}</div>}
      </div>
      {control ?? (state === "done" && action.url && (
        <a aria-label={`Open ${action.title} in ${appNames[action.app]}`} className="inline-flex shrink-0 items-center gap-1 rounded-sm text-13 font-semibold text-brand hover:underline" href={action.url} rel="noreferrer" target="_blank">
          Open<ArrowUpRight aria-hidden="true" className="size-3.5" />
        </a>
      ))}
    </div>
  );
}
