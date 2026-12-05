import { describe, expect, it } from "vitest";
import type { ActionRecord } from "@/actions/action-records";
import { nearbyDate } from "@/lib/format";
import type { WorkspaceTask } from "./home-data";
import { buildAttention, greeting, openWorkByProject, yourNextTasks } from "./home-model";

const now = new Date(2026, 11, 5, 10, 0);
const me = "user-me";
const names: Record<string, string> = { riverside: "Riverside opening", wholesale: "Wholesale" };
const projectName = (id: string) => names[id] ?? null;

const task = (id: string, extra: Partial<WorkspaceTask> = {}): WorkspaceTask => ({
  id, project_id: "riverside", title: `Task ${id}`, status: "todo", priority: "medium", deadline: null, assignee_id: me, sync_status: null, ...extra,
});

const action = (id: string, extra: Partial<ActionRecord> = {}): ActionRecord => ({
  id, app: "google-calendar", change: "create", title: `Action ${id}`, startsAt: null, status: "pending_confirmation", errorCode: null,
  projectId: null, requestedBy: me, createdAt: new Date(now.getTime() - 60_000).toISOString(), expiresAt: new Date(now.getTime() + 300_000).toISOString(), url: null, ...extra,
});

const attention = (input: Partial<Parameters<typeof buildAttention>[0]>) =>
  buildAttention({ actions: [], tasks: [], problems: [], userId: me, canManage: false, projectName, now, ...input });

describe("buildAttention", () => {
  it("puts approvals first, then results to check, late work and broken apps", () => {
    const items = attention({
      canManage: true,
      actions: [action("unclear", { status: "reconciliation_required", errorCode: "provider_result_unconfirmed", expiresAt: null }), action("waiting", { projectId: "riverside" })],
      tasks: [task("late", { deadline: "2026-12-04" }), task("conflict", { sync_status: "conflict", assignee_id: "someone-else" })],
      problems: [{ kind: "source", id: "page", provider: "notion", name: "Signage brief" }, { kind: "connection", id: "calendar", provider: "google_calendar" }],
    });
    expect(items.map((item) => item.label)).toEqual(["Review", "Check", "Open", "Reconnect", "Resolve", "Fix"]);
    expect(items[0]).toMatchObject({ title: "Action waiting", to: "/assistant?project=riverside", state: { action: { app: "google-calendar", id: "waiting" } } });
    expect(items[1]).toMatchObject({ to: "/assistant", detail: "Google Calendar didn't confirm it." });
    expect(items[2]).toMatchObject({ title: "Task late", detail: "Riverside opening", to: "/projects/riverside/tasks" });
    expect(items[3].title).toBe("Google Calendar stopped working");
    expect(items[5]).toMatchObject({ title: "Signage brief", status: "Couldn't be read from Notion" });
  });

  it("leaves out what no longer needs anyone", () => {
    const items = attention({
      actions: [
        action("expired", { expiresAt: new Date(now.getTime() - 1_000).toISOString() }),
        action("done", { status: "succeeded" }),
        action("failed", { status: "failed" }),
      ],
      tasks: [task("finished", { status: "completed", deadline: "2026-12-01" }), task("later", { deadline: "2026-12-09" })],
    });
    expect(items).toEqual([]);
  });

  it("sums up several late tasks in one line, from the oldest", () => {
    const items = attention({ tasks: [task("a", { deadline: "2026-12-04" }), task("b", { deadline: "2026-12-01" }), task("c", { deadline: "2026-12-03" })] });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: "3 of your tasks are overdue", status: `The oldest was due ${nearbyDate("2026-12-01", now)}`, to: "/tasks" });
  });

  it("counts only work that is yours", () => {
    expect(attention({ tasks: [task("theirs", { assignee_id: "someone-else", deadline: "2026-12-01" })] })).toEqual([]);
    expect(attention({ userId: null, tasks: [task("unassigned", { assignee_id: null, deadline: "2026-12-01" })] })).toEqual([]);
  });

  it("shows sync conflicts only to people who can resolve them", () => {
    const tasks = [task("x", { sync_status: "conflict" }), task("y", { sync_status: "conflict" })];
    expect(attention({ tasks })).toEqual([]);
    expect(attention({ tasks, canManage: true })).toMatchObject([{ title: "2 tasks changed in Notion and ProjectOS", label: "Resolve" }]);
  });
});

describe("yourNextTasks", () => {
  it("lists your open tasks by deadline, with undated ones last", () => {
    const next = yourNextTasks([
      task("undated"),
      task("friday", { deadline: "2026-12-11" }),
      task("done", { status: "completed", deadline: "2026-12-02" }),
      task("late", { deadline: "2026-12-02" }),
      task("theirs", { assignee_id: "someone-else", deadline: "2026-12-06" }),
    ], me);
    expect(next.map((item) => item.id)).toEqual(["late", "friday", "undated"]);
  });
});

describe("openWorkByProject", () => {
  it("counts open and overdue tasks in each project", () => {
    const counts = openWorkByProject([
      task("a", { deadline: "2026-12-01" }),
      task("b"),
      task("c", { status: "completed" }),
      task("d", { project_id: "wholesale", status: "in_review" }),
    ], now);
    expect(counts.get("riverside")).toEqual({ open: 2, overdue: 1 });
    expect(counts.get("wholesale")).toEqual({ open: 1, overdue: 0 });
  });
});

describe("greeting", () => {
  it("follows the time of day and keeps the name as given", () => {
    expect(greeting("Ama Owusu", new Date(2026, 11, 5, 8))).toBe("Good morning, Ama Owusu");
    expect(greeting(null, new Date(2026, 11, 5, 14))).toBe("Good afternoon");
    expect(greeting("Kofi", new Date(2026, 11, 5, 23))).toBe("Good evening, Kofi");
  });
});
