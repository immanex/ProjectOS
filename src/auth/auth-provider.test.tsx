import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { AuthProvider } from "@/auth/auth-provider";
import { useAuth } from "@/auth/auth-context";
import { useAppStore } from "@/state/app-store";

const mocks = vi.hoisted(() => ({
  getSupabaseClient: vi.fn(),
  authChange: vi.fn<(event: AuthChangeEvent, session: Session | null) => void>(),
  signOut: vi.fn(),
  unsubscribe: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({ getSupabaseClient: mocks.getSupabaseClient }));

function Consumer() {
  const { user, signOut } = useAuth();
  return (
    <div>
      <p>Current user: {user?.id ?? "none"}</p>
      <button onClick={() => void signOut()} type="button">Sign out</button>
    </div>
  );
}

function makeSession(userId: string): Session {
  return {
    access_token: `access-${userId}`,
    refresh_token: `refresh-${userId}`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: 1_900_000_000,
    user: { id: userId, email: `${userId}@example.test`, app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: "2026-01-01T00:00:00Z" },
  };
}

function renderProvider(queryClient: QueryClient) {
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Consumer />
      </AuthProvider>
    </QueryClientProvider>,
  );
}

describe("AuthProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().clearSession();
    mocks.signOut.mockResolvedValue({ error: null });
    mocks.getSupabaseClient.mockReturnValue({
      auth: {
        onAuthStateChange: (callback: typeof mocks.authChange) => {
          mocks.authChange.mockImplementation(callback);
          return { data: { subscription: { unsubscribe: mocks.unsubscribe } } };
        },
        signOut: mocks.signOut,
      },
    });
  });

  afterEach(cleanup);

  it("clears query and workspace state when the authenticated account changes or signs out", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["private-data"], "secret");
    useAppStore.getState().setActiveWorkspaceId("workspace-a");
    renderProvider(queryClient);

    act(() => mocks.authChange("INITIAL_SESSION", makeSession("user-a")));
    expect(screen.getByText("Current user: user-a")).toBeInTheDocument();

    act(() => mocks.authChange("SIGNED_IN", makeSession("user-b")));
    expect(screen.getByText("Current user: user-b")).toBeInTheDocument();
    await waitFor(() => expect(queryClient.getQueryData(["private-data"])).toBeUndefined());
    expect(useAppStore.getState().activeWorkspaceId).toBeNull();

    queryClient.setQueryData(["private-data"], "secret again");
    useAppStore.getState().setActiveWorkspaceId("workspace-b");
    act(() => mocks.authChange("SIGNED_OUT", null));
    await waitFor(() => expect(queryClient.getQueryData(["private-data"])).toBeUndefined());
    expect(useAppStore.getState().activeWorkspaceId).toBeNull();
  });

  it("clears local state after a user-initiated sign-out", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    queryClient.setQueryData(["private-data"], "secret");
    useAppStore.getState().setActiveWorkspaceId("workspace-a");
    renderProvider(queryClient);

    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(queryClient.getQueryData(["private-data"])).toBeUndefined();
    expect(useAppStore.getState().activeWorkspaceId).toBeNull();
  });
});
