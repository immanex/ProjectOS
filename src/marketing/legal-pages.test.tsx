import { cleanup, render, screen, within } from "@testing-library/react";
import type { User } from "@supabase/supabase-js";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { AuthContext, type AuthContextValue } from "@/auth/auth-context";
import { legal } from "./legal";
import PrivacyPage from "./privacy-page";
import TermsPage from "./terms-page";

afterEach(cleanup);

const auth = (state: Partial<AuthContextValue>): AuthContextValue => ({
  client: null, session: null, user: null, loading: false, configurationMissing: false, signOut: async () => {}, ...state,
});

function renderAt(path: string, page: ReactElement, value?: AuthContextValue) {
  const routed = <MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>;
  return render(value ? <AuthContext.Provider value={value}>{routed}</AuthContext.Provider> : routed);
}

describe("legal pages", () => {
  it("states what Google requires of an app that reads Gmail and Calendar", () => {
    renderAt("/privacy", <PrivacyPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Privacy Policy" })).toBeInTheDocument();
    expect(document.title).toBe("Privacy Policy · ProjectOS");

    const google = document.getElementById("google-user-data");
    expect(google).toHaveTextContent("Google user data");
    expect(google?.closest("section")).toHaveTextContent(
      "ProjectOS's use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.",
    );
    expect(screen.getByRole("link", { name: "Google API Services User Data Policy" }))
      .toHaveAttribute("href", "https://developers.google.com/terms/api-services-user-data-policy");
  });

  it.each([
    ["/privacy", <PrivacyPage key="privacy" />, "Privacy Policy"],
    ["/terms", <TermsPage key="terms" />, "Terms of Service"],
  ])("%s has a heading, a date, a contact and a section behind every contents link", (path, page, title) => {
    renderAt(path, page);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByText(legal.updated)).toHaveAttribute("datetime", legal.updatedIso);
    for (const link of screen.getAllByRole("link", { name: legal.contactEmail })) {
      expect(link).toHaveAttribute("href", `mailto:${legal.contactEmail}`);
    }

    const contents = within(screen.getByRole("navigation", { name: "Contents" })).getAllByRole("link");
    expect(contents.length).toBeGreaterThan(5);
    contents.forEach((link, index) => {
      const id = link.getAttribute("href")?.slice(1) ?? "";
      expect(document.getElementById(id)).toHaveAccessibleName(`${index + 1}. ${link.textContent}`);
    });
  });

  it("links each page to the other in the footer, and marks the one open", () => {
    renderAt("/terms", <TermsPage />);
    const footer = within(screen.getByRole("navigation", { name: "Legal" }));
    expect(footer.getByRole("link", { name: "Terms" })).toHaveAttribute("aria-current", "page");
    expect(footer.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
    expect(footer.getByRole("link", { name: "Privacy" })).not.toHaveAttribute("aria-current");
    // The landing page's section links lead nowhere from here.
    expect(screen.queryByRole("navigation", { name: "Footer" })).not.toBeInTheDocument();
  });

  it("offers visitors a way in, and people signed in a way back", () => {
    renderAt("/privacy", <PrivacyPage />);
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Get started" })).toHaveAttribute("href", "/signup");
    cleanup();

    renderAt("/privacy", <PrivacyPage />, auth({ user: { id: "user-1" } as User }));
    const banner = within(screen.getByRole("banner"));
    expect(banner.getByRole("link", { name: "Open ProjectOS" })).toHaveAttribute("href", "/");
    expect(banner.queryByRole("link", { name: "Get started" })).not.toBeInTheDocument();
    cleanup();

    // Until sign-in is known, neither, so the buttons don't change under someone's cursor.
    renderAt("/privacy", <PrivacyPage />, auth({ loading: true }));
    expect(within(screen.getByRole("banner")).getAllByRole("link")).toHaveLength(1);
  });
});
