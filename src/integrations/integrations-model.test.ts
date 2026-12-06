import { describe, expect, it } from "vitest";
import { calendarAccessText, itemState, linkState, problemText, setupHeadline, setupSummary, syncResultText } from "./integrations-model";

describe("linkState", () => {
  it.each([["connected", "Connected"], ["error", "Needs reconnecting"], ["disconnected", "Disconnected"]])("%s reads %s", (status, label) => {
    expect(linkState(status).label).toBe(label);
  });
});

describe("itemState", () => {
  it("tells pages found but not added from pages being read", () => {
    expect(itemState("not_indexed")).toMatchObject({ label: "Not added yet", busy: false });
    expect(itemState("queued")).toMatchObject({ label: "Waiting to be read", busy: true });
    expect(itemState("indexing")).toMatchObject({ label: "Being read", busy: true });
    expect(itemState("indexed")).toMatchObject({ label: "Ready", tone: "success", busy: false });
    expect(itemState("failed")).toMatchObject({ label: "Couldn't be read", tone: "danger" });
  });
});

describe("problemText", () => {
  it("describes known codes in any case", () => {
    expect(problemText("PROVIDER_RESOURCE_MISSING", "Fallback")).toBe("It was moved or deleted.");
    expect(problemText("reauthentication_required", "Fallback")).toBe("The sign-in has expired.");
  });

  it("never shows a code nobody described", () => {
    expect(problemText("WEIRD_NEW_CODE", "It couldn't be read.")).toBe("It couldn't be read.");
  });

  it("says nothing when there's no problem", () => {
    expect(problemText(null, "Fallback")).toBeNull();
  });
});

describe("calendarAccessText", () => {
  it.each([["owner", "You own it"], ["writer", "You can edit it"], ["freeBusyReader", "You can see when it's busy"], [undefined, "You can see it"]])("%s", (role, text) => {
    expect(calendarAccessText(role)).toBe(text);
  });
});

describe("syncResultText", () => {
  it("says what came in and what went out", () => {
    expect(syncResultText({ imported: 2, updated: 3, conflicts: 1 }, { attempted: 1, written: 1, failed: 0, uncertain: 0, reconciliationRequired: 0 }))
      .toBe("Brought in 2 new tasks and updated 3. 1 task was changed in both places, so choose which version to keep. Sent 1 change to Notion.");
  });

  it("is plain about nothing changing", () => {
    expect(syncResultText({ imported: 0, updated: 0, conflicts: 0 })).toBe("Nothing had changed in Notion.");
  });

  it("owns up to what it couldn't confirm", () => {
    expect(syncResultText({ updated: 1 }, { failed: 2, uncertain: 1, reconciliationRequired: 1 }))
      .toBe("Updated 1 task. 2 changes couldn't be sent. ProjectOS couldn't tell whether 2 new tasks reached Notion, so it won't send them again on its own.");
  });
});

describe("setup", () => {
  it("counts the pages as it reads them", () => {
    expect(setupHeadline({ phase: "indexing", processed: 3, total: 40 })).toBe("Reading pages: 3 of 40");
  });

  it("sums up, leaving out what didn't happen", () => {
    expect(setupSummary({ ready: 1, pending: 0, failed: 0, skipped: 0 })).toBe("1 page ready");
    // Joined the reader's way, so whether a comma comes before "and" depends on their locale.
    expect(setupSummary({ ready: 30, pending: 2, failed: 1, skipped: 4 })).toMatch(/^30 pages ready, 2 still being read, 1 couldn't be read,? and 4 ProjectOS can't open$/);
  });
});
