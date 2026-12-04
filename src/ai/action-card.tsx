import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, CircleHelp, ShieldCheck } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";

/** Where an action stands, in the terms a person cares about. */
export type ActionStage = "review" | "working" | "done" | "failed" | "unclear";

const stages = {
  review: { icon: ShieldCheck, bar: "bg-accent text-accent-foreground" },
  working: { icon: null, bar: "bg-secondary text-muted-foreground" },
  done: { icon: CircleCheck, bar: "bg-success-soft text-success" },
  failed: { icon: CircleAlert, bar: "bg-danger-soft text-danger" },
  unclear: { icon: CircleHelp, bar: "bg-warning-soft text-warning" },
} as const;

export type ActionFact = { label: string; value: ReactNode };

type ActionCardProps = {
  /** The connected app's logo. */
  logo: ReactNode;
  /** What will happen and where: "New event in Google Calendar". */
  action: string;
  title: string;
  stage: ActionStage;
  /** One line on the stage: "Waiting for your approval". */
  status: string;
  facts: ActionFact[];
  description?: string | null;
  /** Anything to weigh before approving, such as a conflict. */
  warning?: ReactNode;
  footer?: ReactNode;
  className?: string;
};

/** One proposed change to a connected app, from review through to the result the app confirmed. */
export function ActionCard({ logo, action, title, stage, status, facts, description, warning, footer, className }: ActionCardProps) {
  const { icon: Icon, bar } = stages[stage];
  return (
    <section aria-label={`${action}: ${title}`} className={cn("overflow-hidden rounded-xl border border-border-strong bg-card shadow-sm", className)}>
      <p aria-live="polite" className={cn("flex items-center gap-2 px-4 py-2 text-13 font-semibold transition-colors sm:px-5", bar)}>
        {Icon ? <Icon aria-hidden="true" className="size-4 shrink-0" /> : <Spinner />}
        {status}
      </p>
      <div className="p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg border bg-white dark:bg-popover">{logo}</span>
          <div className="min-w-0">
            <p className="text-13 text-muted-foreground">{action}</p>
            <h3 className="text-base font-semibold tracking-[-0.01em] text-pretty wrap-anywhere">{title}</h3>
          </div>
        </div>
        <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
          {facts.map((fact) => (
            <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 sm:col-span-2 sm:grid-cols-subgrid" key={fact.label}>
              <dt className="text-muted-foreground">{fact.label}</dt>
              <dd className="font-medium wrap-anywhere">{fact.value}</dd>
            </div>
          ))}
        </dl>
        {description && <p className="mt-3 text-sm whitespace-pre-wrap text-muted-foreground">{description}</p>}
        {warning && <div className="mt-4">{warning}</div>}
        {footer && <div className="mt-5 flex flex-wrap items-center gap-2">{footer}</div>}
      </div>
    </section>
  );
}
