import { describe, expect, it } from "vitest";
import { chatAccess, describeAccess, excerptAround, highlight, readState, searchTerms, sourceAccess, type Access } from "./knowledge-model";

const projectName = (id: string) => ({ p1: "Riverside opening", p2: "Wholesale" })[id] ?? null;

describe("readState", () => {
  it.each([["indexed", "ready"], ["indexing", "reading"], ["failed", "failed"], ["queued", "waiting"]])("%s is %s", (stored, state) => {
    expect(readState(stored)).toBe(state);
  });
});

describe("sourceAccess", () => {
  it("says only that it was shared with you when you can't see with whom", () => {
    expect(sourceAccess({ manages: false, personalToYou: false, grants: [] })).toEqual({ kind: "shared-with-you" });
  });

  it("prefers the whole workspace over single projects", () => {
    expect(sourceAccess({ manages: true, personalToYou: true, grants: [{ audience: "project", project_id: "p1" }, { audience: "workspace", project_id: null }] }))
      .toEqual({ kind: "workspace" });
  });

  it("lists the projects it's shared with", () => {
    expect(sourceAccess({ manages: true, personalToYou: false, grants: [{ audience: "project", project_id: "p1" }, { audience: "project", project_id: "p2" }] }))
      .toEqual({ kind: "projects", projectIds: ["p1", "p2"] });
  });

  it("tells your own unshared sources from shared accounts nobody can use yet", () => {
    expect(sourceAccess({ manages: true, personalToYou: true, grants: [] })).toEqual({ kind: "only-you" });
    expect(sourceAccess({ manages: true, personalToYou: false, grants: [] })).toEqual({ kind: "nobody-yet" });
  });
});

describe("chatAccess", () => {
  it.each([
    [{ audience: "workspace", project_id: null, owner_user_id: "tomas" }, { kind: "workspace" }],
    [{ audience: "project", project_id: "p1", owner_user_id: "tomas" }, { kind: "projects", projectIds: ["p1"] }],
    [{ audience: "private", project_id: null, owner_user_id: "ama" }, { kind: "only-you" }],
  ])("reads %o", (chat, access) => {
    expect(chatAccess(chat, "ama")).toEqual(access);
  });
});

describe("describeAccess", () => {
  it.each<[Access, string]>([
    [{ kind: "workspace" }, "Everyone in Harbour Coffee"],
    [{ kind: "projects", projectIds: ["p1"] }, "Riverside opening"],
    [{ kind: "projects", projectIds: ["p1", "p2"] }, "Riverside opening, Wholesale"],
    [{ kind: "projects", projectIds: ["p1", "hidden"] }, "Riverside opening and 1 other project"],
    [{ kind: "projects", projectIds: ["hidden"] }, "People in one project"],
    [{ kind: "projects", projectIds: ["hidden", "secret"] }, "People in 2 projects"],
    [{ kind: "only-you" }, "Only you"],
  ])("describes %o", (access, text) => {
    expect(describeAccess(access, "Harbour Coffee", projectName)).toBe(text);
  });
});

describe("searchTerms", () => {
  it("keeps the words and drops the search syntax", () => {
    expect(searchTerms('"fit counters" or espresso -milk')).toEqual(["fit", "counters", "espresso"]);
    expect(searchTerms("Café  café's a")).toEqual(["café", "café's"]);
  });
});

describe("highlight", () => {
  it("marks words that start with a term, in any case", () => {
    expect(highlight("Fitting the counters, then fit the machine.", ["fit"])).toEqual([
      { text: "Fitting", match: true },
      { text: " the counters, then ", match: false },
      { text: "fit", match: true },
      { text: " the machine.", match: false },
    ]);
  });

  it("doesn't mark a term inside another word", () => {
    expect(highlight("outfit", ["fit"])).toEqual([{ text: "outfit", match: false }]);
  });

  it("leaves text alone without terms", () => {
    expect(highlight("Anything", [])).toEqual([{ text: "Anything", match: false }]);
  });
});

describe("excerptAround", () => {
  const text = `${"Opening week. ".repeat(40)}The electrical inspection moved to Thursday. ${"Counters on Friday. ".repeat(40)}`;

  it("returns short text whole", () => {
    expect(excerptAround("Short and sweet.", ["sweet"])).toBe("Short and sweet.");
  });

  it("keeps fields and unfinished paragraphs apart, and joins wrapped lines", () => {
    expect(excerptAround("Status: Not started\nOwner: Kofi\n\nFit them. Then\n  test", [])).toBe("Status: Not started · Owner: Kofi · Fit them. Then test");
    expect(excerptAround("It passed.\nInstall it next.", [])).toBe("It passed. Install it next.");
    expect(excerptAround("Hi Ama,\n\nWe'd need your order by the end of\nWednesday.", [])).toBe("Hi Ama, We'd need your order by the end of Wednesday.");
  });

  it("shows the part around the first match, cut between words", () => {
    const excerpt = excerptAround(text, ["inspection"], 120);
    expect(excerpt).toContain("inspection");
    expect(excerpt.startsWith("…")).toBe(true);
    expect(excerpt.endsWith("…")).toBe(true);
    expect(excerpt.length).toBeLessThanOrEqual(122);
    expect(excerpt.slice(1, 2)).not.toBe(" ");
  });

  it("starts at the beginning when nothing matches", () => {
    expect(excerptAround(text, ["nowhere"], 60).startsWith("Opening week.")).toBe(true);
  });
});
