import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({
  getSupabaseClient: vi.fn(),
  insert: vi.fn(),
  select: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({ getSupabaseClient: mocks.getSupabaseClient }));

import MessageTaskDialog from "@/projects/message-task-dialog";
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

describe("MessageTaskDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSupabaseClient.mockReturnValue({
      from: vi.fn(() => ({ insert: mocks.insert })),
    });
    mocks.insert.mockReturnValue({ select: mocks.select });
    mocks.select.mockReturnValue({ maybeSingle: mocks.maybeSingle });
    mocks.maybeSingle.mockResolvedValue({ data: { id: "task-101" }, error: null });
  });

  afterEach(cleanup);

  it("requires review and saves a task with its source message and no automatic assignee", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MessageTaskDialog
          project={project}
          message={{ id: "message-202", body: "Prepare the launch checklist\nInclude support steps." }}
          onClose={onClose}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByLabelText("Task title")).toHaveValue("Prepare the launch checklist");
    expect(screen.getByLabelText("Description")).toHaveValue("Prepare the launch checklist\nInclude support steps.");
    await user.clear(screen.getByLabelText("Task title"));
    await user.type(screen.getByLabelText("Task title"), "Review launch checklist");
    await user.click(screen.getByRole("button", { name: "Create task" }));

    expect(mocks.insert).toHaveBeenCalledWith({
      project_id: "project-123",
      title: "Review launch checklist",
      description: "Prepare the launch checklist\nInclude support steps.",
      priority: "medium",
      deadline: null,
      source_message_id: "message-202",
    });
    expect(mocks.insert.mock.calls[0][0]).not.toHaveProperty("assignee_id");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
