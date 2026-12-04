import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Session, User } from "@supabase/supabase-js";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AuthContext, type AuthContextValue } from "@/auth/auth-context";
import { useAppStore } from "@/state/app-store";

const mocks = vi.hoisted(() => ({ signOut: vi.fn() }));

vi.mock("@/lib/supabase", () => ({
  getSupabaseClient: () => ({
    from: (table: string) => makeQuery(table),
  }),
}));

import WorkspaceLayout from "@/layouts/workspace-layout";

const workspaces = [
  { id: "workspace-design", name: "Design", description: null, owner_id: "user-1", assistant_disabled: false },
  { id: "workspace-marketing", name: "Marketing", description: null, owner_id: "user-1", assistant_disabled: false },
];
let workspaceRows = [...workspaces];
const projects = [
  { id: "project-design", workspace_id: "workspace-design", name: "Design system", description: null, color: "#8270ff", status: "active", visibility: "workspace-visible" },
  { id: "project-marketing", workspace_id: "workspace-marketing", name: "Launch plan", description: null, color: "#43c9ad", status: "active", visibility: "workspace-visible" },
];

function makeQuery(table: string) {
  let workspaceFilter: string | null = null;
  const result = () => {
    if (table === "workspaces") return workspaceRows;
    if (table === "projects") return projects.filter((project) => project.workspace_id === workspaceFilter);
    return { role: "owner" };
  };
  const query = {
    select: () => query,
    eq: (column: string, value: string) => {
      if (table === "projects" && column === "workspace_id") workspaceFilter = value;
      return query;
    },
    order: () => query,
    limit: () => query,
    maybeSingle: async () => ({ data: { role: "owner" }, error: null }),
    then: (resolve: (value: { data: unknown; error: null }) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve({ data: result(), error: null }).then(resolve, reject),
  };
  return query;
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="current-path">{location.pathname}</output>;
}

function RouteContent({ label }: { label: string }) {
  return <h1>{label}</h1>;
}

function makeAuthValue(): AuthContextValue {
  const user = {
    id: "user-1",
    email: "alex@example.test",
    app_metadata: {},
    user_metadata: {},
    aud: "authenticated",
    created_at: "2026-01-01T00:00:00Z",
  } as User;
  const session = { user, access_token: "test-token", refresh_token: "test-refresh", token_type: "bearer" } as Session;
  return {
    client: null,
    session,
    user,
    loading: false,
    configurationMissing: false,
    signOut: mocks.signOut,
  };
}

function renderLayout() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={makeAuthValue()}>
        <MemoryRouter initialEntries={["/"]}>
          <LocationProbe />
          <Routes>
            <Route element={<WorkspaceLayout />}>
              <Route path="/" element={<RouteContent label="Dashboard route" />} />
              <Route path="/tasks" element={<RouteContent label="Tasks route" />} />
              <Route path="/assistant" element={<RouteContent label="Assistant route" />} />
              <Route path="/knowledge" element={<RouteContent label="Knowledge route" />} />
              <Route path="/integrations" element={<RouteContent label="Integrations route" />} />
              <Route path="/activity" element={<RouteContent label="Activity route" />} />
              <Route path="/team" element={<RouteContent label="Team route" />} />
              <Route path="/settings" element={<RouteContent label="Settings route" />} />
              <Route path="/projects/:projectId/overview" element={<RouteContent label="Project route" />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe("WorkspaceLayout navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().clearSession();
    workspaceRows = [...workspaces];
  });

  afterEach(cleanup);

  it("renders all sidebar controls and navigates to every workspace section and project", async () => {
    const user = userEvent.setup();
    renderLayout();

    const navigation = await screen.findByRole("navigation", { name: "Workspace navigation" });
    expect(navigation).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Design system" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Create project" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Switch workspace" })).toBeInTheDocument();
    expect(screen.getAllByText("alex@example.test").length).toBeGreaterThan(0);

    const sections = [
      ["Home", "/", "Dashboard route"],
      ["AI Assistant", "/assistant", "Assistant route"],
      ["Knowledge", "/knowledge", "Knowledge route"],
      ["Integrations", "/integrations", "Integrations route"],
      ["Activity", "/activity", "Activity route"],
      ["Team", "/team", "Team route"],
      ["Settings", "/settings", "Settings route"],
    ] as const;
    for (const [label, path, content] of sections) {
      await user.click(screen.getByRole("link", { name: label }));
      await waitFor(() => expect(screen.getByTestId("current-path")).toHaveTextContent(path));
      expect(screen.getByRole("heading", { name: content })).toBeInTheDocument();
    }

    await user.click(screen.getByRole("link", { name: "Design system" }));
    await waitFor(() => expect(screen.getByTestId("current-path")).toHaveTextContent("/projects/project-design/overview"));
    expect(screen.getByRole("heading", { name: "Project route" })).toBeInTheDocument();

    await user.selectOptions(screen.getByRole("combobox", { name: "Switch workspace" }), "workspace-marketing");
    expect(await screen.findByRole("link", { name: "Launch plan" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Design system" })).not.toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "Sign out" })[0]);
    expect(mocks.signOut).toHaveBeenCalledOnce();
  });

  it("opens project creation from the sidebar button", async () => {
    const user = userEvent.setup();
    renderLayout();

    await user.click(await screen.findByRole("button", { name: "Create project" }));
    expect(await screen.findByRole("dialog", { name: "Create a project" })).toBeInTheDocument();
  });

  it("keeps the current workspace visible when it is the only workspace", async () => {
    workspaceRows = [workspaces[0]];
    renderLayout();

    const switcher = await screen.findByRole("combobox", { name: "Switch workspace" });
    expect(switcher).toBeDisabled();
    expect(switcher).toHaveValue("workspace-design");
  });
});
