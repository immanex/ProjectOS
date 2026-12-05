import { describe, expect, it } from "vitest";
import { byDay, collapseHistory, describeHistory, toProjectUpdates, type HistoryEntry } from "./activity-model";

const entry = (overrides: Partial<HistoryEntry>): HistoryEntry => ({
  id: "e1", actorId: "ama", action: "workspace.settings.update", targetId: null, metadata: {}, createdAt: "2026-12-05T10:00:00Z", count: 1, ...overrides,
});

const lookup = {
  person: (id: string) => ({ ama: "Ama Owusu", tomas: "Tomas Lindqvist" })[id] ?? null,
  project: (id: string) => ({ p1: "Riverside" })[id] ?? null,
};

describe("toProjectUpdates", () => {
  it("merges the three lists newest first, with names where they can be read", () => {
    const updates = toProjectUpdates({
      messages: [{ id: "m1", project_id: "p1", sender_id: "ama", body: "Can we move the tasting?", created_at: "2026-12-05T09:00:00Z" }],
      tasks: [{ id: "t1", project_id: "p1", title: "Order oat milk", status: "in_progress", updated_at: "2026-12-05T11:00:00Z" }],
      decisions: [{ id: "d1", project_id: "p1", title: "Switch roaster", author_id: "gone", created_at: "2026-12-05T10:00:00Z" }],
    }, { ama: "Ama Owusu" });
    expect(updates.map((item) => item.id)).toEqual(["t1", "d1", "m1"]);
    expect(updates[1]).toMatchObject({ kind: "decision", author: null });
    expect(updates[2]).toMatchObject({ kind: "message", author: "Ama Owusu" });
  });

  it("keeps only the newest", () => {
    const tasks = Array.from({ length: 5 }, (_, index) => ({ id: `t${index}`, project_id: "p1", title: "Task", status: "todo" as const, updated_at: `2026-12-0${index + 1}T10:00:00Z` }));
    expect(toProjectUpdates({ messages: [], tasks, decisions: [] }, {}, 2).map((item) => item.id)).toEqual(["t4", "t3"]);
  });
});

describe("byDay", () => {
  it("starts a new group each day, in the order given", () => {
    const now = new Date(2026, 11, 5, 18);
    const items = [new Date(2026, 11, 5, 9), new Date(2026, 11, 5, 8), new Date(2026, 11, 4, 20), new Date(2026, 10, 30, 12)].map((date) => date.toISOString());
    const days = byDay(items, (item) => item, now);
    expect(days.map((day) => [day.label, day.items.length])).toEqual([["Today", 2], ["Yesterday", 1], [expect.stringContaining("30"), 1]]);
  });
});

describe("collapseHistory", () => {
  it("joins sources shared together into one entry", () => {
    const shared = (id: string, time: string, bulk = true) => entry({ id, action: "integration.resource.share", metadata: { audience: "workspace", bulk }, createdAt: time });
    const result = collapseHistory([
      shared("a", "2026-12-05T10:03:00Z"),
      shared("b", "2026-12-05T10:02:00Z", false),
      shared("c", "2026-12-05T10:00:00Z"),
      // A day earlier, so it stays on its own.
      shared("d", "2026-12-04T10:00:00Z"),
    ]);
    expect(result.map((item) => [item.id, item.count])).toEqual([["a", 3], ["d", 1]]);
  });

  it("keeps different changes, people and audiences apart", () => {
    const result = collapseHistory([
      entry({ id: "a", action: "file.delete" }),
      entry({ id: "b", action: "file.delete", actorId: "tomas" }),
      entry({ id: "c", action: "integration.resource.share", metadata: { audience: "project", project_id: "p1" } }),
      entry({ id: "d", action: "integration.resource.share", metadata: { audience: "workspace" } }),
      entry({ id: "e", action: "workspace.settings.update" }),
      entry({ id: "f", action: "workspace.settings.update" }),
    ]);
    expect(result.map((item) => item.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });
});

describe("describeHistory", () => {
  it.each([
    [entry({ action: "integration.notion.connect" }), "connected Notion"],
    [entry({ action: "integration.google_gmail.disconnect" }), "disconnected Gmail"],
    [entry({ action: "workspace.owner.transfer", targetId: "tomas" }), "made Tomas Lindqvist the owner"],
    [entry({ action: "workspace.owner.transfer", targetId: "gone" }), "made someone else the owner"],
    [entry({ action: "workspace.member.role_change", metadata: { role: "admin" } }), "changed someone's role to admin"],
    [entry({ action: "project.create", targetId: "p1" }), "created the project Riverside"],
    [entry({ action: "project.create", targetId: "private-or-deleted" }), "created a project"],
    [entry({ action: "file.delete", count: 4 }), "deleted 4 files"],
    [entry({ action: "integration.resource.share", metadata: { audience: "project", project_id: "p1" } }), "shared a source with Riverside"],
    [entry({ action: "integration.resource.share", metadata: { audience: "workspace" }, count: 12 }), "shared 12 sources with everyone in the workspace"],
    [entry({ action: "integration.connection.scope_changed", metadata: { scope: "shared" } }), "shared a connected account with the workspace"],
    [entry({ action: "whatsapp.import.completed", metadata: { messages: 1 } }), "imported a WhatsApp chat with 1 message"],
    [entry({ action: "whatsapp.import.completed", metadata: { messages: 1200 } }), "imported a WhatsApp chat with 1,200 messages"],
  ])("describes %o", (item, text) => {
    expect(describeHistory(item, lookup)).toEqual({ actor: "Ama Owusu", text });
  });

  it("names someone it can't read as a former member", () => {
    expect(describeHistory(entry({ actorId: null }), lookup).actor).toBe("A former member");
    expect(describeHistory(entry({ actorId: "gone" }), lookup).actor).toBe("A former member");
  });
});
