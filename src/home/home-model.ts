import { actionState, appNames, describeFailure, type ActionApp, type ActionRecord } from "@/actions/action-records";
import type { StatusTone } from "@/components/ui/status";
import { apps, type AppId } from "@/integrations/apps";
import { daysFromNow, eventTime, nearbyDate } from "@/lib/format";
import type { AppProblem, WorkspaceTask } from "./home-data";

/* What Home makes of the data. Kept apart from the page, so the rules can be read and tested on their own. */

export type AttentionItem = {
  key: string;
  /** An app's logo, or a symbol for work that lives in ProjectOS. */
  mark: { app: AppId } | { symbol: "overdue" | "app" };
  title: string;
  tone: StatusTone;
  status: string;
  detail: string | null;
  /** The way to deal with it: what the control says, and where it goes. */
  label: string;
  to: string;
  state?: { action: { app: ActionApp; id: string } };
};

type AttentionInput = {
  actions: ActionRecord[];
  tasks: WorkspaceTask[];
  problems: AppProblem[];
  userId: string | null;
  /** Owners and admins also see what only they can fix. */
  canManage: boolean;
  projectName: (projectId: string) => string | null;
  now?: Date;
};

const isOpen = (task: WorkspaceTask) => task.status !== "completed";
const isOverdue = (task: WorkspaceTask, now: Date) => isOpen(task) && task.deadline !== null && daysFromNow(task.deadline, now) < 0;
const appFor = (provider: string) => apps.find((app) => app.provider === provider);

/**
 * What needs you, most pressing first: approvals, which expire within minutes; results nobody has confirmed; your
 * late work; apps that stopped working; then tasks that changed in two places and sources that couldn't be read.
 * Several late tasks, or several conflicts, become one line, so the list stays short enough to act on.
 */
export function buildAttention({ actions, tasks, problems, userId, canManage, projectName, now = new Date() }: AttentionInput): AttentionItem[] {
  const items: AttentionItem[] = [];

  const unfinished = actions
    .map((action) => ({ action, state: actionState(action, now.getTime()) }))
    .filter(({ state }) => state === "waiting" || state === "unclear")
    .sort((a, b) => Number(b.state === "waiting") - Number(a.state === "waiting") || b.action.createdAt.localeCompare(a.action.createdAt));
  for (const { action, state } of unfinished) {
    const waiting = state === "waiting";
    items.push({
      key: `action:${action.app}:${action.id}`,
      mark: { app: action.app },
      title: action.title,
      tone: waiting ? "brand" : "warning",
      status: waiting ? "Waiting for your approval" : "Needs checking",
      detail: waiting
        ? (action.startsAt ? eventTime(action.startsAt, null) : action.projectId ? projectName(action.projectId) : null)
        : describeFailure(action.app, action.errorCode) ?? `${appNames[action.app]} hasn't confirmed it yet.`,
      label: waiting ? "Review" : "Check",
      to: action.projectId ? `/assistant?project=${action.projectId}` : "/assistant",
      state: { action: { app: action.app, id: action.id } },
    });
  }

  const late = userId === null ? [] : tasks
    .filter((task) => task.assignee_id === userId && isOverdue(task, now))
    .sort((a, b) => a.deadline!.localeCompare(b.deadline!));
  if (late.length === 1) {
    const [task] = late;
    items.push({
      key: `overdue:${task.id}`,
      mark: { symbol: "overdue" },
      title: task.title,
      tone: "danger",
      status: `Was due ${nearbyDate(task.deadline!, now)}`,
      detail: projectName(task.project_id),
      label: "Open",
      to: `/projects/${task.project_id}/tasks`,
    });
  } else if (late.length > 1) {
    items.push({
      key: "overdue",
      mark: { symbol: "overdue" },
      title: `${late.length} of your tasks are overdue`,
      tone: "danger",
      status: `The oldest was due ${nearbyDate(late[0].deadline!, now)}`,
      detail: null,
      label: "See them",
      to: "/tasks",
    });
  }

  for (const problem of problems) {
    if (problem.kind !== "connection") continue;
    const app = appFor(problem.provider);
    items.push({
      key: `connection:${problem.id}`,
      mark: app ? { app: app.id } : { symbol: "app" },
      title: `${app?.name ?? "A connected app"} stopped working`,
      tone: "danger",
      status: "Needs reconnecting",
      detail: null,
      label: "Reconnect",
      to: app ? `/integrations?app=${app.id}` : "/integrations",
    });
  }

  // Only owners and admins can choose between the two versions.
  const conflicts = canManage ? tasks.filter((task) => task.sync_status === "conflict") : [];
  if (conflicts.length === 1) {
    const [task] = conflicts;
    items.push({
      key: `conflict:${task.id}`,
      mark: { app: "notion" },
      title: task.title,
      tone: "warning",
      status: "Changed in Notion and ProjectOS",
      detail: projectName(task.project_id),
      label: "Resolve",
      to: "/integrations?app=notion#sync-conflicts",
    });
  } else if (conflicts.length > 1) {
    items.push({
      key: "conflicts",
      mark: { app: "notion" },
      title: `${conflicts.length} tasks changed in Notion and ProjectOS`,
      tone: "warning",
      status: "Choose which version of each to keep",
      detail: null,
      label: "Resolve",
      to: "/integrations?app=notion#sync-conflicts",
    });
  }

  for (const problem of problems) {
    if (problem.kind !== "source") continue;
    const app = appFor(problem.provider);
    items.push({
      key: `source:${problem.id}`,
      mark: app ? { app: app.id } : { symbol: "app" },
      title: problem.name,
      tone: "warning",
      status: `Couldn't be read from ${app?.name ?? "its app"}`,
      detail: "Answers can't use it yet",
      label: "Fix",
      to: app ? `/integrations?app=${app.id}` : "/integrations",
    });
  }

  return items;
}

/** Your open tasks, most pressing first: by deadline, overdue ones leading, then those without a deadline. */
export function yourNextTasks(tasks: WorkspaceTask[], userId: string | null, limit = 5) {
  if (userId === null) return [];
  return tasks
    .filter((task) => task.assignee_id === userId && isOpen(task))
    .sort((a, b) => (a.deadline ?? "9999-12-31").localeCompare(b.deadline ?? "9999-12-31"))
    .slice(0, limit);
}

/** Open and overdue tasks in each project. Projects with nothing open are left out. */
export function openWorkByProject(tasks: WorkspaceTask[], now = new Date()) {
  const counts = new Map<string, { open: number; overdue: number }>();
  for (const task of tasks) {
    if (!isOpen(task)) continue;
    const count = counts.get(task.project_id) ?? { open: 0, overdue: 0 };
    count.open += 1;
    if (isOverdue(task, now)) count.overdue += 1;
    counts.set(task.project_id, count);
  }
  return counts;
}

/** "Good morning, Ama Owusu". The whole name as it was given, since not every name starts with the given name. */
export function greeting(name: string | null, now = new Date()) {
  const hour = now.getHours();
  const part = hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 18 ? "afternoon" : "evening";
  return name ? `Good ${part}, ${name}` : `Good ${part}`;
}
