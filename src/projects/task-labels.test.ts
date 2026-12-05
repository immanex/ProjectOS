import { describe, expect, it } from "vitest";
import { knownProjectColor, projectFormSchema } from "./project-form-schema";
import { byUrgency, describeSync, dueGroup } from "./task-labels";

describe("byUrgency", () => {
  it("puts the soonest deadline first, then the more urgent, and tasks with no deadline last", () => {
    const tasks = [
      { title: "no deadline, high", deadline: null, priority: "high" as const },
      { title: "friday, low", deadline: "2026-03-13", priority: "low" as const },
      { title: "late", deadline: "2026-03-02", priority: "medium" as const },
      { title: "friday, high", deadline: "2026-03-13", priority: "high" as const },
      { title: "no deadline, low", deadline: null, priority: "low" as const },
    ];
    expect([...tasks].sort(byUrgency).map((task) => task.title)).toEqual([
      "late", "friday, high", "friday, low", "no deadline, high", "no deadline, low",
    ]);
  });
});

describe("dueGroup", () => {
  const now = new Date(2026, 2, 10, 23, 30); // Tuesday 10 March, late evening
  it.each([
    ["2026-03-09", "overdue"],
    ["2026-03-10", "today"],
    ["2026-03-11", "week"],
    ["2026-03-17", "week"],
    ["2026-03-18", "later"],
    [null, "none"],
  ] as const)("%s falls in %s", (deadline, group) => expect(dueGroup(deadline, now)).toBe(group));
});

describe("describeSync", () => {
  it("says nothing while a task is simply in sync", () => {
    expect(describeSync("synced")).toBeNull();
    expect(describeSync(null)).toBeNull();
  });
  it("names the states that need someone", () => {
    expect(describeSync("conflict")).toEqual({ tone: "warning", label: "Changed in Notion and here" });
    expect(describeSync("failed")?.tone).toBe("danger");
    expect(describeSync("deleted_externally")?.label).toBe("Removed from Notion");
  });
});

describe("project form", () => {
  const base = { name: "Spring menu", description: "", visibility: "private", color: "#8270ff", startDate: "", deadline: "" };

  it("accepts a project with no dates", () => {
    expect(projectFormSchema.safeParse(base).success).toBe(true);
  });
  it("refuses a deadline before the start, and says so on the deadline", () => {
    const result = projectFormSchema.safeParse({ ...base, startDate: "2026-03-10", deadline: "2026-03-01" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["deadline"]);
  });
  it("only offers the colors projects can have", () => {
    expect(projectFormSchema.safeParse({ ...base, color: "#000000" }).success).toBe(false);
    expect(knownProjectColor("#43c9ad")).toBe("#43c9ad");
    expect(knownProjectColor("#000000")).toBe("#8270ff");
    expect(knownProjectColor(null)).toBe("#8270ff");
  });
});
