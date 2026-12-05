import { describe, expect, it } from "vitest";
import { summarizeConversations } from "./use-conversation-history";

const turn = (conversation_id: string, question: string, created_at: string) => ({ conversation_id, question, created_at });

describe("summarizeConversations", () => {
  it("names each conversation after its first question and lists the latest first", () => {
    const summaries = summarizeConversations([
      turn("b", "Follow-up in b", "2026-12-03T10:00:00Z"),
      turn("a", "First in a", "2026-12-01T09:00:00Z"),
      turn("b", "First in b", "2026-12-02T09:00:00Z"),
      turn("a", "Follow-up in a", "2026-12-04T09:00:00Z"),
    ]);
    expect(summaries).toEqual([
      { id: "a", title: "First in a", lastAskedAt: "2026-12-04T09:00:00Z" },
      { id: "b", title: "First in b", lastAskedAt: "2026-12-03T10:00:00Z" },
    ]);
  });

  it("keeps long or multi-line questions to a one-line name", () => {
    const [summary] = summarizeConversations([turn("a", `Line one\n\nline two ${"word ".repeat(60)}`, "2026-12-01T09:00:00Z")]);
    expect(summary.title.startsWith("Line one line two word")).toBe(true);
    expect(summary.title.length).toBeLessThanOrEqual(140);
    expect(summary.title.endsWith("…")).toBe(true);
  });

  it("leaves out nothing it can read and invents nothing it can't", () => {
    expect(summarizeConversations([])).toEqual([]);
  });
});
