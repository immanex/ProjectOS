import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({
  getSupabaseClient: vi.fn(),
  insert: vi.fn(),
  writeSelect: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({ getSupabaseClient: mocks.getSupabaseClient }));

import AIExtractionReview from "@/projects/ai-extraction-review";
import type { ExtractedProposal } from "@/projects/ai-extraction-review";
import type { ProjectRecord } from "@/projects/project-context";

const project: ProjectRecord = {
  id: "project-123",
  workspace_id: "workspace-456",
  name: "Research",
  description: null,
  color: "#8270ff",
  status: "active",
  visibility: "workspace-visible",
  start_date: null,
  deadline: null,
  creator_id: "user-789",
};

const proposal: ExtractedProposal = {
  kind: "task",
  title: "Prepare the release checklist",
  description: "Confirm the required release steps.",
  rationale: "",
  deadline: "2026-12-04",
  suggested_assignee_id: null,
  source: { id: "message-202", project_sequence: 9, excerpt: "Prepare the release checklist by 2026-12-04." },
};

function makeQuery(data: unknown) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(() => query),
    order: vi.fn(() => query),
    then: (resolve: (value: { data: unknown; error: null }) => unknown) => Promise.resolve({ data, error: null }).then(resolve),
  };
  return query;
}

describe("AIExtractionReview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSupabaseClient.mockReturnValue({
      from: (table: string) => table === "tasks" ? { insert: mocks.insert } : makeQuery(
        table === "workspace_members"
          ? [{ user_id: "member-1" }]
          : [{ id: "member-1", display_name: "Jordan Lee" }],
      ),
    });
    mocks.insert.mockReturnValue({ select: mocks.writeSelect });
    mocks.writeSelect.mockReturnValue({ maybeSingle: mocks.maybeSingle });
    mocks.maybeSingle.mockResolvedValue({ data: { id: "task-101" }, error: null });
  });

  afterEach(cleanup);

  function renderReview() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onClose = vi.fn();
    render(<QueryClientProvider client={client}><AIExtractionReview onClose={onClose} project={project} proposals={[proposal]} /></QueryClientProvider>);
    return onClose;
  }

  it("does not write an AI proposal until the user approves it", async () => {
    const user = userEvent.setup();
    renderReview();

    expect(mocks.insert).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "Edited release checklist");
    await user.selectOptions(screen.getByLabelText("Assignee"), "member-1");
    await user.click(screen.getByRole("button", { name: "Approve and create" }));

    await waitFor(() => expect(mocks.insert).toHaveBeenCalledWith({
      project_id: "project-123",
      title: "Edited release checklist",
      description: "Confirm the required release steps.",
      assignee_id: "member-1",
      deadline: "2026-12-04",
      source_message_id: "message-202",
    }));
    expect(await screen.findByText("Created")).toBeInTheDocument();
  });

  it("lets the user reject a proposal without writing a project record", async () => {
    const user = userEvent.setup();
    renderReview();

    await user.click(screen.getByRole("button", { name: "Reject" }));

    expect(await screen.findByText("Rejected")).toBeInTheDocument();
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
