import { cn } from "@/lib/cn";
import { daysFromNow, nearbyDate } from "@/lib/format";
import type { TaskStatus } from "./project-data";

/** "Due Friday", or "Was due Tuesday" in red once it has passed. Finished work is never late. */
export function Due({ deadline, done = false, className }: { deadline: string; done?: boolean; className?: string }) {
  const days = daysFromNow(deadline);
  if (days < 0 && !done) return <span className={cn("font-medium text-danger", className)}>Was due {nearbyDate(deadline)}</span>;
  return <span className={cn(days === 0 && !done && "font-medium text-foreground", className)}>Due {nearbyDate(deadline)}</span>;
}

/**
 * A ring that fills as the task moves along. Always shown beside the status in words. Its colour is marked important
 * so menus, which tint their icons grey, keep it.
 */
export function TaskStatusIcon({ status, className }: { status: TaskStatus; className?: string }) {
  return (
    <svg aria-hidden="true" className={cn("size-4 shrink-0", status === "completed" ? "text-success!" : status === "todo" ? "text-subtle-foreground!" : "text-brand!", className)} fill="none" viewBox="0 0 16 16">
      {status === "completed" ? (
        <>
          <circle cx="8" cy="8" fill="currentColor" r="7" />
          <path d="m5.2 8.2 1.9 1.9 3.8-4" stroke="var(--background)" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
        </>
      ) : (
        <>
          <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeDasharray={status === "todo" ? "2.6 1.6" : undefined} strokeWidth="1.5" />
          {status === "in_progress" && <path d="M8 4.25a3.75 3.75 0 0 1 0 7.5Z" fill="currentColor" />}
          {status === "in_review" && <path d="M8 4.25a3.75 3.75 0 1 1-3.75 3.75H8Z" fill="currentColor" />}
        </>
      )}
    </svg>
  );
}
