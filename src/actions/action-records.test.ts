import { describe, expect, it } from "vitest";
import { actionState, describeFailure, describeState, fromCalendarRow, fromNotionRow } from "./action-records";

const now = Date.parse("2026-03-10T12:00:00Z");
const minutes = (value: number) => new Date(now + value * 60_000).toISOString();

describe("actionState", () => {
  it.each([
    ["pending_confirmation", -2, 8, "waiting"],
    ["pending_confirmation", -20, -10, "expired"],
    ["confirmed", -1, 9, "working"],
    ["confirmed", -5, 5, "expired"],
    ["executing", -1, 9, "working"],
    ["executing", -30, -20, "unclear"],
    ["reconciliation_required", -1, 9, "unclear"],
    ["succeeded", -60, -50, "done"],
    ["failed", -60, -50, "failed"],
  ] as const)("%s, asked for %i minutes ago, is %s", (status, created, expires, expected) => {
    expect(actionState({ status, createdAt: minutes(created), expiresAt: minutes(expires) }, now)).toBe(expected);
  });
});

describe("records from the two action tables", () => {
  it("reads a calendar event", () => {
    const action = fromCalendarRow({
      id: "1", operation: "create_calendar_event", input: { summary: "Barista training", start_iso: minutes(60) }, status: "succeeded",
      result: { event_url: "https://calendar.google.com/event" }, safe_error_code: null, created_at: minutes(-5),
    });
    expect(action).toMatchObject({ app: "google-calendar", change: "create", title: "Barista training", url: "https://calendar.google.com/event" });
  });

  it("tells a change to an event from a new one", () => {
    const action = fromCalendarRow({ id: "1", operation: "update_calendar_event", input: { summary: "Barista training" }, status: "failed", result: null, safe_error_code: "provider_event_conflict", created_at: minutes(-5) });
    expect(describeState("failed", action.change).label).toBe("Not changed");
    expect(describeFailure(action.app, action.errorCode)).toBe("The event had already changed, so it was left alone.");
  });

  it("copes with a Notion request that has no title", () => {
    expect(fromNotionRow({ id: "1", input: null, status: "failed", safe_error_code: "something_new", created_at: minutes(-5), provider_page_url: null }).title).toBe("Notion task");
    expect(describeFailure("notion", "something_new")).toBeNull();
  });
});
