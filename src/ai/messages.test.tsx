import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { AssistantAnswer } from "./messages";
import type { SourceReference } from "./sources";

const source = (citation: number, overrides: Partial<SourceReference> = {}): SourceReference => ({
  id: `source-${citation}`, citation_id: `S${citation}`, type: "knowledge", title: `Source ${citation}`, excerpt: `Passage ${citation}`, url: null, locator: null, ...overrides,
});

afterEach(cleanup);

describe("AssistantAnswer", () => {
  it("numbers citations in reading order and keeps a run of them together with its punctuation", () => {
    render(<AssistantAnswer sources={[source(4), source(9)]} text="It moved to Thursday [S9] [S4], so the counters wait [S9]." />);
    const first = screen.getAllByRole("button", { name: /^Source 1: Source 9/u })[0];
    expect(first.parentElement).toHaveTextContent(/^12,$/u);
    expect(screen.getAllByRole("button", { name: /^Source 1:/u })).toHaveLength(2);
  });

  it("opens the passage behind a citation, and closes it again", async () => {
    const user = userEvent.setup();
    render(<AssistantAnswer sources={[source(1, { title: "Opening checklist", url: "https://www.notion.so/abc" })]} text="Counters wait [S1]." />);
    const mark = screen.getByRole("button", { name: "Source 1: Opening checklist, Notion page" });
    await user.click(mark);
    expect(mark).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Passage 1")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open original" })).toHaveAttribute("href", "https://www.notion.so/abc");
    await user.click(within(screen.getByRole("list", { name: "Sources" })).getByRole("button"));
    expect(screen.queryByText("Passage 1")).not.toBeInTheDocument();
  });

  it("shows plain numbers, not dead buttons, while sources are still on their way", () => {
    render(<AssistantAnswer sources={[]} text="It moved to Thursday [S3]." />);
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
