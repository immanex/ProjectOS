import type { TaskStatus } from "@/projects/project-data";
import { dayHeading } from "@/lib/format";

/* What the Activity page makes of the data, kept apart from the page so the rules can be read and tested alone. */

export type ProjectUpdate =
  | { kind: "message"; id: string; projectId: string; at: string; body: string; author: string | null }
  | { kind: "task"; id: string; projectId: string; at: string; title: string; status: TaskStatus }
  | { kind: "decision"; id: string; projectId: string; at: string; title: string; author: string | null };

type MessageRow = { id: string; project_id: string; sender_id: string | null; body: string; created_at: string };
type TaskRow = { id: string; project_id: string; title: string; status: TaskStatus; updated_at: string };
type DecisionRow = { id: string; project_id: string; title: string; author_id: string | null; created_at: string };

/** Messages, task changes and decisions as one list, newest first. */
export function toProjectUpdates(
  rows: { messages: MessageRow[]; tasks: TaskRow[]; decisions: DecisionRow[] },
  names: Record<string, string>,
  limit = 50,
): ProjectUpdate[] {
  const name = (id: string | null) => (id && names[id]) || null;
  const updates: ProjectUpdate[] = [
    ...rows.messages.map((row): ProjectUpdate => ({ kind: "message", id: row.id, projectId: row.project_id, at: row.created_at, body: row.body, author: name(row.sender_id) })),
    ...rows.tasks.map((row): ProjectUpdate => ({ kind: "task", id: row.id, projectId: row.project_id, at: row.updated_at, title: row.title, status: row.status })),
    ...rows.decisions.map((row): ProjectUpdate => ({ kind: "decision", id: row.id, projectId: row.project_id, at: row.created_at, title: row.title, author: name(row.author_id) })),
  ];
  return updates.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
}

/** A newest-first list split into days: "Today", "Yesterday", then the date. */
export function byDay<T>(items: readonly T[], at: (item: T) => string, now = new Date()) {
  const days: { key: string; label: string; items: T[] }[] = [];
  for (const item of items) {
    const date = new Date(at(item));
    const key = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    const last = days.at(-1);
    if (last?.key === key) last.items.push(item);
    else days.push({ key, label: dayHeading(at(item), now), items: [item] });
  }
  return days;
}

/* The workspace's own history, which only its owner can read. */

/**
 * The changes a person would recognize. The steps in between (signing in to an app, indexing, each stage of an
 * action) stay out: actions have their own list, and the rest would bury what matters.
 */
export const historyActions = [
  "workspace.settings.update",
  "workspace.owner.transfer",
  "workspace.member.role_change",
  "workspace.member.remove",
  "workspace.member.invite",
  "workspace.invitation.accept",
  "project.create",
  "project.delete",
  "project.member.add",
  "project.member.remove",
  "file.delete",
  "integration.notion.connect",
  "integration.notion.disconnect",
  "integration.google_calendar.connect",
  "integration.google_calendar.disconnect",
  "integration.google_gmail.connect",
  "integration.google_gmail.disconnect",
  "integration.connection.scope_changed",
  "integration.resource.share",
  "integration.resource.revoke",
  "integration.resource.restore",
  "whatsapp.import.completed",
  "whatsapp.import.audience_changed",
  "whatsapp.import.removed",
] as const;

export type HistoryEntry = {
  id: string;
  actorId: string | null;
  action: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  /** How many of the same change were made together, such as sources shared in one go. */
  count: number;
};

/** Changes made many at a time, which read better as one line. */
const countable = new Set(["integration.resource.share", "integration.resource.revoke", "integration.resource.restore", "file.delete"]);
const TOGETHER = 5 * 60_000;

/** What the change was, leaving out whether it was made in one go: a bulk share reads the same as single ones. */
const detail = (metadata: Record<string, unknown>) =>
  JSON.stringify(Object.entries(metadata).filter(([key]) => key !== "bulk").sort(([a], [b]) => a.localeCompare(b)));

/** Joins runs of the same change by the same person, each within a few minutes of the last, into one entry. */
export function collapseHistory(entries: readonly HistoryEntry[]): HistoryEntry[] {
  const result: HistoryEntry[] = [];
  let previous = 0;
  for (const entry of entries) {
    const last = result.at(-1);
    const at = Date.parse(entry.createdAt);
    if (
      last && countable.has(entry.action) && last.action === entry.action && last.actorId === entry.actorId
      && detail(last.metadata) === detail(entry.metadata) && previous - at <= TOGETHER
    ) {
      last.count += entry.count;
    } else {
      result.push({ ...entry });
    }
    previous = at;
  }
  return result;
}

const providerNames: Record<string, string> = { notion: "Notion", google_calendar: "Google Calendar", google_gmail: "Gmail" };

type Lookup = {
  person: (id: string) => string | null;
  /** Null for projects that were deleted, or that you can't open. */
  project: (id: string) => string | null;
};

const several = (count: number, one: string, many: string) => (count === 1 ? one : `${new Intl.NumberFormat().format(count)} ${many}`);
const text = (value: unknown) => (typeof value === "string" ? value : null);

/** "Ama Owusu" and "connected Notion": who made the change, and what they did, in words. */
export function describeHistory(entry: HistoryEntry, lookup: Lookup): { actor: string; text: string } {
  // Accounts that were deleted, and people you no longer share a workspace with, have no readable name.
  const actor = (entry.actorId && lookup.person(entry.actorId)) || "A former member";
  const say = (what: string) => ({ actor, text: what });
  const project = (id: unknown) => (typeof id === "string" ? lookup.project(id) : null);

  const app = /^integration\.(notion|google_calendar|google_gmail)\.(connect|disconnect)$/u.exec(entry.action);
  if (app) return say(`${app[2] === "connect" ? "connected" : "disconnected"} ${providerNames[app[1]]}`);

  const sources = several(entry.count, "a source", "sources");
  switch (entry.action) {
    case "workspace.settings.update": return say("changed the workspace settings");
    case "workspace.owner.transfer": {
      const to = entry.targetId ? lookup.person(entry.targetId) : null;
      return say(to ? `made ${to} the owner` : "made someone else the owner");
    }
    case "workspace.member.role_change": {
      const role = text(entry.metadata.role);
      return say(role === "admin" || role === "member" ? `changed someone's role to ${role}` : "changed someone's role");
    }
    case "workspace.member.remove": return say("removed someone from the workspace");
    case "workspace.member.invite": return say("invited someone to join");
    case "workspace.invitation.accept": return say("joined the workspace");
    case "project.create": {
      const name = project(entry.targetId);
      return say(name ? `created the project ${name}` : "created a project");
    }
    case "project.delete": return say("deleted a project");
    case "project.member.add": return say("added someone to a project");
    // Leaving a project is recorded the same way as being taken off one.
    case "project.member.remove": return say("changed who's in a project");
    case "file.delete": return say(`deleted ${several(entry.count, "a file", "files")}`);
    case "integration.connection.scope_changed":
      return say(text(entry.metadata.scope) === "shared" ? "shared a connected account with the workspace" : "made a connected account personal");
    case "integration.resource.share": {
      if (text(entry.metadata.audience) === "workspace") return say(`shared ${sources} with everyone in the workspace`);
      const name = project(entry.metadata.project_id);
      return say(`shared ${sources} with ${name ?? "a project"}`);
    }
    case "integration.resource.revoke": {
      const name = project(entry.metadata.project_id);
      return say(name ? `stopped sharing ${sources} with ${name}` : `stopped sharing ${sources}`);
    }
    case "integration.resource.restore": return say(`made ${sources} available again`);
    case "whatsapp.import.completed": {
      const messages = typeof entry.metadata.messages === "number" ? entry.metadata.messages : null;
      return say(messages === null ? "imported a WhatsApp chat" : `imported a WhatsApp chat with ${several(messages, "1 message", "messages")}`);
    }
    case "whatsapp.import.audience_changed": return say("changed who can see an imported WhatsApp chat");
    case "whatsapp.import.removed": return say("removed an imported WhatsApp chat");
    default: return say("made a change");
  }
}
