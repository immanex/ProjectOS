import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  getSupabaseClient: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  resetPasswordForEmail: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({ getSupabaseClient: mocks.getSupabaseClient }));

import AuthPage from "@/pages/auth-page";

function renderPage() {
  return render(
    <MemoryRouter>
      <AuthPage />
    </MemoryRouter>,
  );
}

describe("AuthPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSupabaseClient.mockReturnValue({
      auth: {
        signInWithPassword: mocks.signInWithPassword,
        signUp: mocks.signUp,
        resetPasswordForEmail: mocks.resetPasswordForEmail,
      },
    });
    mocks.signInWithPassword.mockResolvedValue({ error: null });
    mocks.signUp.mockResolvedValue({ data: { session: null }, error: null });
    mocks.resetPasswordForEmail.mockResolvedValue({ error: null });
  });

  afterEach(cleanup);

  it("rejects malformed email before calling Supabase", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText("Email"), "not-an-email");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid email address.");
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
  });

  it("uses a recovery callback and does not reveal whether an account exists", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Forgot password?" }));
    await user.type(screen.getByLabelText("Email"), "person@example.com");
    await user.click(screen.getByRole("button", { name: "Send recovery link" }));

    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith("person@example.com", {
      redirectTo: `${window.location.origin}/update-password`,
    });
    expect(screen.getByRole("status")).toHaveTextContent("If an account exists for that email");
  });

  it("shows email confirmation guidance when registration has no session", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Create account" }));
    await user.type(screen.getByLabelText("Your name"), "Avery Team");
    await user.type(screen.getByLabelText("Email"), "avery@example.com");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(mocks.signUp).toHaveBeenCalledWith({
      email: "avery@example.com",
      password: "correct horse battery",
      options: {
        emailRedirectTo: `${window.location.origin}/`,
        data: { display_name: "Avery Team" },
      },
    });
    expect(screen.getByRole("status")).toHaveTextContent("Check your email to confirm your account");
  });

  it("links the terms and privacy policy where an account is created, in new tabs", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByRole("link", { name: /Terms of Service/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create account" }));

    const terms = screen.getByRole("link", { name: "Terms of Service (opens in a new tab)" });
    const privacy = screen.getByRole("link", { name: "Privacy Policy (opens in a new tab)" });
    expect(terms).toHaveAttribute("href", "/terms");
    expect(privacy).toHaveAttribute("href", "/privacy");
    for (const link of [terms, privacy]) expect(link).toHaveAttribute("target", "_blank");
  });
});
