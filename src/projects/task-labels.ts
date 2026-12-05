import type { StatusTone } from "@/components/ui/status";
import type { ProjectTask, TaskPriority, TaskStatus } from "./project-data";

export const taskStatuses: TaskStatus[] = ["todo", "in_progress", "in_review", "completed"];

export const statusLabels: Record<TaskStatus, string> = { todo: "To do", in_progress: "In progress", in_review: "In review", completed: "Done" };

export const priorityLabels: Record<TaskPriority, string> = { high: "High", medium: "Medium", low: "Low" };

const priorityRank: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };

/** Soonest deadline first, so anything late leads, then the more urgent. Tasks with no deadline come last. */
export function byUrgency(a: Pick<ProjectTask, "deadline" | "priority">, b: Pick<ProjectTask, "deadline" | "priority">) {
  if (a.deadline !== b.deadline) {
    if (!a.deadline) return 1;
    if (!b.deadline) return -1;
    return a.deadline < b.deadline ? -1 : 1;
  }
  return priorityRank[a.priority] - priorityRank[b.priority];
}

/** How a task kept in step with Notion stands. Nothing to say while it's simply in sync. */
export function describeSync(status: string | null): { tone: StatusTone; label: string } | null {
  switch (status) {
    case "pending": return { tone: "info", label: "Syncing with Notion" };
    case "failed": return { tone: "danger", label: "Couldn't sync with Notion" };
    case "conflict": return { tone: "warning", label: "Changed in Notion and here" };
    case "disconnected": return { tone: "neutral", label: "Notion isn't connected" };
    case "missing":
    case "deleted_externally": return { tone: "warning", label: "Removed from Notion" };
    case "uncertain":
    case "reconciliation_required": return { tone: "warning", label: "Sync needs checking" };
    default: return null;
  }
}
