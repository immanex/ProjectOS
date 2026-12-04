import { describe, expect, it } from "vitest";
import { describeSource, numberCitations, orderSources, type SourceReference } from "./sources";

const source = (overrides: Partial<SourceReference>): SourceReference => ({
  id: "6f1c0c6e-0000-4000-8000-000000000001", type: "knowledge", title: "Opening checklist", excerpt: "", citation_id: "S1", url: null, locator: null, ...overrides,
});

describe("describeSource", () => {
  it.each([
    [{ title: "WhatsApp export · Fit-out crew", locator: "imported chat message" }, { kind: "whatsapp", label: "WhatsApp chat", title: "Fit-out crew", place: null }],
    [{ title: "Riverside · Inspection", locator: "live Google Calendar event" }, { kind: "google-calendar", label: "Google Calendar event", title: "Riverside · Inspection", place: null }],
    [{ title: "Launch tasks · structured report", locator: "authorized indexed database rows" }, { kind: "notion", label: "Notion database", title: "Launch tasks", place: null }],
    [{ title: "Permit", locator: "row in Launch tasks" }, { kind: "notion", label: "Notion entry", title: "Permit", place: "in Launch tasks" }],
    [{ url: "https://www.notion.so/abc", locator: "Week one" }, { kind: "notion", label: "Notion page", title: "Opening checklist", place: "Week one" }],
    [{ url: "https://mail.example.com/thread" }, { kind: "document", label: "Connected document", title: "Opening checklist", place: null }],
    [{ title: "Dairy order", url: "https://mail.google.com/mail/u/0/#all/18c", locator: "Email message 18c, Email message 18d" }, { kind: "gmail", label: "Email conversation", title: "Dairy order", place: null }],
    [{ title: "Riverside · native task report", locator: "authorized native task records" }, { kind: "task", label: "Task list", title: "Tasks in Riverside", place: null }],
    [{ title: "Workspace · native task report", locator: "authorized native task records" }, { kind: "task", label: "Task list", title: "Tasks in this workspace", place: null }],
    [{ type: "decision" as const }, { kind: "decision", label: "Decision", title: "Opening checklist", place: null }],
  ])("describes %o", (overrides, expected) => {
    expect(describeSource(source(overrides))).toEqual(expected);
  });

  it("does not treat a lookalike domain as Notion", () => {
    expect(describeSource(source({ url: "https://notion.so.example.com/page" })).kind).toBe("document");
  });
});

describe("citation numbering", () => {
  it("numbers labels by first appearance and reuses the number when one repeats", () => {
    expect([...numberCitations("Moved [S7]. Counters wait [S2][S7].")]).toEqual([["S7", 1], ["S2", 2]]);
  });

  it("lists sources in the same order as the marks in the answer", () => {
    const listed = orderSources("First [S7], then [S2].", [source({ id: "a", citation_id: "S2" }), source({ id: "b", citation_id: "S7" }), source({ id: "c", citation_id: "S9" })]);
    expect(listed.map(({ number, source: item }) => [number, item.id])).toEqual([[1, "b"], [2, "a"], [3, "c"]]);
  });
});
