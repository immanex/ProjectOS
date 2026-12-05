import { useId, useState, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Tooltip } from "@/components/ui/tooltip";
import { useAppConnections } from "@/integrations/use-app-connections";
import { cn } from "@/lib/cn";
import type { Workspace } from "@/workspaces/workspace-context";
import { useSetupProgress } from "./home-data";

const storageKey = (workspaceId: string) => `projectos-setup-hidden:${workspaceId}`;

function storedAsHidden(workspaceId: string) {
  try {
    return window.localStorage.getItem(storageKey(workspaceId)) === "1";
  } catch {
    return false;
  }
}

type Step = { key: string; title: string; detail: string; done: boolean; action: ReactNode };

type SetupChecklistProps = {
  workspace: Workspace;
  hasProjects: boolean;
  onCreateProject: () => void;
  /** Brings you to the question box. Left out while the assistant is turned off. */
  onAsk?: () => void;
  className?: string;
};

/**
 * The first few things a new workspace needs, shown to owners and admins until they're done or hidden.
 * Give it the workspace's id as its key, so switching workspaces starts it afresh.
 */
export function SetupChecklist({ workspace, hasProjects, onCreateProject, onAsk, className }: SetupChecklistProps) {
  const headingId = useId();
  const [hidden, setHidden] = useState(() => storedAsHidden(workspace.id));
  const progress = useSetupProgress(workspace.id, !hidden);
  const connections = useAppConnections(workspace.id);
  if (hidden || !progress.data || !connections.data) return null;

  const link = buttonVariants({ size: "sm", variant: "outline" });
  const steps: Step[] = [
    { key: "project", title: "Create a project", detail: "Keep the messages, tasks and decisions for one piece of work together.", done: hasProjects, action: <Button onClick={onCreateProject} size="sm" variant="outline">Create a project</Button> },
    { key: "apps", title: "Connect an app", detail: "Bring in Notion, Gmail, Google Calendar or a WhatsApp chat.", done: Object.values(connections.data).includes("connected"), action: <Link className={link} to="/integrations">Connect an app</Link> },
    { key: "team", title: "Invite your team", detail: "People only see the projects they're part of.", done: progress.data.invited, action: <Link className={link} to="/team">Invite people</Link> },
    ...(onAsk ? [{ key: "ask", title: "Ask your first question", detail: "Every answer shows where it came from.", done: progress.data.asked, action: <Button onClick={onAsk} size="sm" variant="outline">Ask a question</Button> }] : []),
  ];
  const done = steps.filter((step) => step.done).length;
  if (done === steps.length) return null;

  function hide() {
    try {
      window.localStorage.setItem(storageKey(workspace.id), "1");
    } catch {
      // Without storage it stays hidden until the next visit.
    }
    setHidden(true);
  }

  return (
    <section aria-labelledby={headingId} className={cn("rounded-xl border bg-card shadow-xs", className)}>
      <div className="flex items-start justify-between gap-4 px-4 pt-4 sm:px-5">
        <div>
          <h2 className="text-15 font-semibold tracking-[-0.01em]" id={headingId}>Get {workspace.name} ready</h2>
          <p className="mt-0.5 text-13 text-muted-foreground">{done} of {steps.length} done</p>
        </div>
        <Tooltip content="Hide">
          <Button aria-label="Hide these steps" className="-mt-1 -mr-1.5" onClick={hide} size="icon-sm" variant="ghost"><X aria-hidden="true" /></Button>
        </Tooltip>
      </div>
      <ol className={cn("mt-4 grid gap-px overflow-hidden rounded-b-xl border-t bg-border", steps.length === 4 ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3")}>
        {steps.map((step) => (
          <li className="flex gap-3 bg-card px-4 py-4 sm:px-5" key={step.key}>
            <span
              aria-hidden="true"
              className={cn("mt-px grid size-5 shrink-0 place-items-center rounded-full border", step.done ? "border-success bg-success text-background" : "border-border-strong")}
            >
              {step.done && <Check className="size-3.5 stroke-[2.5]" />}
            </span>
            <div className="min-w-0">
              <p className={cn("text-sm font-medium", step.done && "text-muted-foreground")}>
                {step.title}{step.done && <span className="sr-only"> (done)</span>}
              </p>
              {!step.done && (
                <>
                  <p className="mt-0.5 text-13 text-pretty text-muted-foreground">{step.detail}</p>
                  <div className="mt-3">{step.action}</div>
                </>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
