import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { daysFromNow, nearbyDate } from "@/lib/format";
import type { TaskStatus } from "./project-data";
import { statusLabels, taskStatuses } from "./task-labels";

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

/** The status ring as a button that opens the four statuses. Wherever a task can be changed, this is how. */
export function TaskStatusMenu({ title, status, onChange }: { title: string; status: TaskStatus; onChange: (status: TaskStatus) => void }) {
  return (
    <DropdownMenu>
      <Tooltip content="Change status">
        <DropdownMenuTrigger asChild>
          <button
            aria-label={`Change the status of ${title}, now ${statusLabels[status]}`}
            className="-m-1 grid size-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-secondary pointer-coarse:size-10 pointer-coarse:-m-2.5"
            type="button"
          >
            <TaskStatusIcon status={status} />
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>Status</DropdownMenuLabel>
        <DropdownMenuRadioGroup onValueChange={(value) => { if (value !== status) onChange(value as TaskStatus); }} value={status}>
          {taskStatuses.map((option) => (
            <DropdownMenuRadioItem key={option} value={option}><TaskStatusIcon status={option} />{statusLabels[option]}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
