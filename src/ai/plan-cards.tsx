import type { ReactNode } from "react";
import { ArrowUpRight, Video } from "lucide-react";
import { GoogleCalendarLogo, NotionLogo } from "@/components/brand/app-logos";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Notice } from "@/components/ui/notice";
import { Status, type StatusTone } from "@/components/ui/status";
import { clockTime, count, eventTime, nearbyDate } from "@/lib/format";
import { ActionCard, type ActionFact, type ActionStage } from "./action-card";

/* What the assistant has prepared, shown for approval and then as a result. The plan itself, and everything that
   happens to it, belongs to ai-question-panel.tsx. */

type PlanStatus = "pending_confirmation" | "executing" | "succeeded" | "failed" | "reconciliation_required";
/** What is running for this plan right now: approving it, or asking the app what became of it. */
export type PlanWork = "approve" | "check";
type Handlers = {
  working: PlanWork | null;
  /** Something else is running, such as another plan from the same request. */
  disabled: boolean;
  onApprove: () => void;
  onCancel: () => void;
  onCheck: () => void;
};

function stageOf(status: PlanStatus, working: PlanWork | null): ActionStage {
  if (status === "succeeded") return "done";
  if (status === "failed") return "failed";
  if (working) return "working";
  return status === "pending_confirmation" ? "review" : "unclear";
}

const ResultLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className={buttonVariants({ variant: "outline" })} href={href} rel="noreferrer" target="_blank">{children}</a>
);

function Controls({ stage, approveLabel, working, disabled, onApprove, onCancel, onCheck }: Handlers & { stage: ActionStage; approveLabel: string }) {
  if (stage === "unclear" || working === "check") {
    return <Button disabled={disabled} loading={working === "check"} onClick={onCheck} variant="outline">Check the result</Button>;
  }
  if (stage !== "review" && working !== "approve") return null;
  return (
    <>
      <Button disabled={disabled} loading={working === "approve"} onClick={onApprove}>{approveLabel}</Button>
      {stage === "review" && <Button disabled={disabled} onClick={onCancel} variant="ghost">Cancel</Button>}
    </>
  );
}

export type CalendarPlanView = {
  calendarName: string;
  input: {
    summary: string; description?: string | null; location?: string | null; start_iso: string; end_iso: string;
    attendees?: string[]; reminders_minutes?: number[] | null; create_meet?: boolean;
  };
  busy: Array<{ start: string; end: string }>;
  rationale: string | null;
  status: PlanStatus;
  eventUrl?: string | null;
  meetUrl?: string | null;
  meetLinkPending?: boolean;
};

function reminderText(minutes: number[]) {
  return new Intl.ListFormat().format(minutes.map((value) => value === 0 ? "when it starts"
    : value % 1_440 === 0 ? `${count(value / 1_440, "day")} before`
      : value % 60 === 0 ? `${count(value / 60, "hour")} before`
        : `${count(value, "minute")} before`));
}

export function CalendarPlanCard({ plan, ...handlers }: Handlers & { plan: CalendarPlanView }) {
  const { input, calendarName, busy: overlaps } = plan;
  const stage = stageOf(plan.status, handlers.working);
  const status: Record<ActionStage, string> = {
    review: "Waiting for your approval",
    working: handlers.working === "check" ? "Checking with Google Calendar" : "Creating the event",
    done: "Created. Google Calendar confirmed it.",
    failed: "Not created",
    unclear: "We don't know yet if this was created",
  };
  const facts: ActionFact[] = [
    { label: "When", value: eventTime(input.start_iso, input.end_iso) },
    { label: "Calendar", value: calendarName },
    ...(input.location ? [{ label: "Where", value: input.location }] : []),
    ...(input.attendees?.length ? [{ label: "Invites", value: input.attendees.join(", ") }] : []),
    ...(input.create_meet ? [{ label: "Video call", value: plan.meetLinkPending ? "Google is still making the Meet link" : "Google Meet" }] : []),
    ...(input.reminders_minutes?.length ? [{ label: "Reminder", value: reminderText(input.reminders_minutes) }] : []),
    ...(plan.rationale && stage === "review" ? [{ label: "Reason", value: <span className="font-normal text-muted-foreground">{plan.rationale}</span> }] : []),
  ];
  return (
    <ActionCard
      action="New event in Google Calendar"
      description={input.description}
      facts={facts}
      footer={stage === "done"
        ? (plan.eventUrl || plan.meetUrl) && (
          <>
            {plan.eventUrl && <ResultLink href={plan.eventUrl}>Open in Google Calendar<ArrowUpRight aria-hidden="true" /></ResultLink>}
            {plan.meetUrl && <ResultLink href={plan.meetUrl}><Video aria-hidden="true" />Google Meet link</ResultLink>}
          </>
        )
        : stage !== "failed" && <Controls approveLabel={input.attendees?.length ? "Approve and send invites" : "Approve and create"} stage={stage} {...handlers} />}
      logo={<GoogleCalendarLogo />}
      stage={stage}
      status={status[stage]}
      title={input.summary}
      warning={stage === "review" && overlaps.length > 0 && (
        <Notice tone="warning">
          {overlaps.length === 1
            ? `${calendarName} already has something from ${clockTime(overlaps[0].start)} to ${clockTime(overlaps[0].end)}.`
            : `${calendarName} already has ${overlaps.length} things at that time.`}
        </Notice>
      )}
    />
  );
}

export type NotionPlanView = {
  mappingName: string;
  input: { title: string; description?: string | null; status: string; priority: string; deadline?: string };
  status: PlanStatus;
  url?: string | null;
};

const sentence = (value: string) => { const words = value.replaceAll("_", " "); return words.charAt(0).toUpperCase() + words.slice(1); };
const taskStatus: Record<string, string> = { todo: "To do" };

export function NotionPlanCard({ plan, ...handlers }: Handlers & { plan: NotionPlanView }) {
  const { input } = plan;
  const stage = stageOf(plan.status, handlers.working);
  const status: Record<ActionStage, string> = {
    review: "Waiting for your approval",
    working: handlers.working === "check" ? "Checking with Notion" : "Creating the task",
    done: "Created. Notion confirmed it.",
    failed: "Not created",
    unclear: "We don't know yet if this was created",
  };
  return (
    <ActionCard
      action="New task in Notion"
      description={input.description}
      facts={[
        { label: "Database", value: plan.mappingName },
        { label: "Status", value: taskStatus[input.status] ?? sentence(input.status) },
        { label: "Priority", value: sentence(input.priority) },
        ...(input.deadline ? [{ label: "Due", value: sentence(nearbyDate(input.deadline)) }] : []),
      ]}
      footer={stage === "done"
        ? plan.url && <ResultLink href={plan.url}>Open in Notion<ArrowUpRight aria-hidden="true" /></ResultLink>
        : stage !== "failed" && <Controls approveLabel="Approve and create" stage={stage} {...handlers} />}
      logo={<NotionLogo />}
      stage={stage}
      status={status[stage]}
      title={input.title}
    />
  );
}

type PlanChoiceProps = { label: string; options: Array<{ id: string; name: string }>; disabled: boolean; onChoose: (id: string) => void };

/** When a request could go to more than one place, the person picks. */
export function PlanChoice({ label, options, disabled, onChoose }: PlanChoiceProps) {
  return (
    <div aria-label={label} className="flex flex-wrap gap-2" role="group">
      {options.map((option) => <Button disabled={disabled} key={option.id} onClick={() => onChoose(option.id)} variant="outline">{option.name}</Button>)}
    </div>
  );
}

type PlanOutcomeProps = {
  app: "google-calendar" | "notion";
  title: string;
  /** When an event happens. */
  when?: string | null;
  status: PlanStatus;
  /** Cancelled here, which only means it was never approved. */
  cancelled: boolean;
  url?: string | null;
};

/** What became of a plan, once the conversation has moved past it. */
export function PlanOutcome({ app, title, when, status, cancelled, url }: PlanOutcomeProps) {
  const [tone, label]: [StatusTone, string] = status === "succeeded" ? ["success", "Created"]
    : status === "failed" ? ["danger", "Not created"]
      : status === "pending_confirmation" ? ["neutral", cancelled ? "Cancelled" : "Not approved"]
        : ["warning", "Needs checking"];
  const Logo = app === "notion" ? NotionLogo : GoogleCalendarLogo;
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-card px-3.5 py-2.5 shadow-xs">
      <Logo className="size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="flex flex-wrap items-center gap-x-2 text-13 text-muted-foreground"><Status tone={tone}>{label}</Status>{when && <span>{when}</span>}</p>
      </div>
      {status === "succeeded" && url && (
        <a aria-label={`Open ${title} in ${app === "notion" ? "Notion" : "Google Calendar"}`} className="inline-flex shrink-0 items-center gap-1 rounded-sm text-13 font-semibold text-brand hover:underline" href={url} rel="noreferrer" target="_blank">
          Open<ArrowUpRight aria-hidden="true" className="size-3.5" />
        </a>
      )}
    </div>
  );
}
