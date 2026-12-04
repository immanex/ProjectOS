import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "@/auth/auth-context";
import { useAppStore } from "@/state/app-store";

const mocks = vi.hoisted(() => ({
  signInWithPassword: vi.fn(), signUp: vi.fn(), resend: vi.fn(), resetPasswordForEmail: vi.fn(), rpc: vi.fn(), signOut: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  getSupabaseClient: () => ({
    auth: { signInWithPassword: mocks.signInWithPassword, signUp: mocks.signUp, resend: mocks.resend, resetPasswordForEmail: mocks.resetPasswordForEmail },
    rpc: mocks.rpc,
  }),
}));

import AcceptInvitePage from "@/pages/accept-invite-page";
import AuthPage from "@/pages/auth-page";

const invitation = `/accept-invite?token=${"a".repeat(40)}`;

function Address() {
  const { pathname, search } = useLocation();
  return <p data-testid="address">{pathname + search}</p>;
}

function renderAuth(path: string, state: object | null = null) {
  render(
    <MemoryRouter initialEntries={[{ pathname: path, state }]}>
      <Routes><Route element={<AuthPage />}><Route element={null} path="/login" /><Route element={null} path="/signup" /><Route element={null} path="/forgot-password" /></Route><Route element={null} path="*" /></Routes>
      <Address />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.signInWithPassword.mockResolvedValue({ error: null });
  mocks.signUp.mockResolvedValue({ data: { session: null }, error: null });
  mocks.resend.mockResolvedValue({ error: null });
});
afterEach(cleanup);

describe("signing in", () => {
  it("goes on to the page that asked for it, query string included", async () => {
    const user = renderAuth("/login", { from: invitation });
    expect(screen.getByRole("heading", { name: "You've been invited" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Email"), "priya@example.com");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByTestId("address")).toHaveTextContent(invitation);
  });

  it("offers a new confirmation link when the address was never confirmed", async () => {
    mocks.signInWithPassword.mockResolvedValue({ error: new Error("Email not confirmed") });
    const user = renderAuth("/login");
    await user.type(screen.getByLabelText("Email"), "priya@example.com");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("heading", { name: "Confirm your email" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Send a new link" }));
    expect(mocks.resend).toHaveBeenCalledWith({ type: "signup", email: "priya@example.com", options: { emailRedirectTo: `${window.location.origin}/` } });
    expect(screen.getByRole("status")).toHaveTextContent("We've sent it again.");
    expect(screen.getByRole("button", { name: /^Send again in \d+s$/u })).toBeDisabled();
  });

  it("explains an expired confirmation link", () => {
    renderAuth("/login", { linkStatus: "expired" });
    expect(screen.getByRole("status")).toHaveTextContent("That confirmation link has expired or was already used.");
  });
});

describe("signing up", () => {
  it("keeps the typed email and the invitation when switching forms", async () => {
    const user = renderAuth("/login", { from: invitation });
    await user.type(screen.getByLabelText("Email"), "priya@example.com");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByTestId("address")).toHaveTextContent("/signup");
    expect(screen.getByLabelText("Your name")).toHaveFocus();
    expect(screen.getByLabelText("Email")).toHaveValue("priya@example.com");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(mocks.signUp).toHaveBeenCalledWith(expect.objectContaining({
      options: { emailRedirectTo: window.location.origin + invitation, data: { display_name: "priya" } },
    }));
    expect(screen.getByRole("status")).toHaveTextContent("open your invitation link again");
  });

  it("puts a password problem next to the password", async () => {
    const user = renderAuth("/signup");
    await user.type(screen.getByLabelText("Email"), "priya@example.com");
    await user.type(screen.getByLabelText("Password"), "short");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription("Use at least 8 characters.");
    expect(screen.getByLabelText("Password")).toHaveFocus();
    expect(mocks.signUp).not.toHaveBeenCalled();
  });

  it("can show what was typed", async () => {
    const user = renderAuth("/signup");
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text");
  });
});

describe("accepting an invitation", () => {
  function renderInvitation(userId: string, email: string) {
    const auth = { user: { id: userId, email }, signOut: mocks.signOut } as unknown as AuthContextValue;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthContext.Provider value={auth}>
          <MemoryRouter initialEntries={[invitation]}>
            <Routes><Route element={<AcceptInvitePage />} path="/accept-invite" /><Route element={<p>Workspace home</p>} path="/" /></Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );
    return userEvent.setup();
  }

  it("opens the workspace that was joined", async () => {
    mocks.rpc.mockResolvedValue({ data: "workspace-riverside", error: null });
    renderInvitation("user-1", "priya@example.com");
    expect(await screen.findByRole("heading", { name: "You're in" })).toBeInTheDocument();
    expect(useAppStore.getState().activeWorkspaceId).toBe("workspace-riverside");
    expect(await screen.findByText("Workspace home", undefined, { timeout: 2_000 })).toBeInTheDocument();
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("accept_workspace_invitation", { p_token: "a".repeat(40) });
  });

  it("says who is signed in when the invitation does not fit, and lets them switch", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "Invitation is invalid or expired" } });
    const user = renderInvitation("user-2", "someone.else@example.com");
    expect(await screen.findByRole("alert")).toHaveTextContent("You're signed in as someone.else@example.com.");
    await user.click(screen.getByRole("button", { name: "Use a different account" }));
    expect(mocks.signOut).toHaveBeenCalledOnce();
  });
});
