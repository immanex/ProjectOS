import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import LandingPage from "./landing-page";
import { siteSections } from "./site-sections";

beforeEach(() => { render(<MemoryRouter><LandingPage /></MemoryRouter>); });
afterEach(cleanup);

describe("landing page", () => {
  it("says what ProjectOS is and leads to signing up and signing in", () => {
    expect(screen.getByRole("heading", { level: 1, name: "Your business, connected and understood." })).toBeInTheDocument();
    const signUp = screen.getAllByRole("link", { name: "Get started" });
    expect(signUp.length).toBeGreaterThan(1);
    signUp.forEach((link) => expect(link).toHaveAttribute("href", "/signup"));
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "Explore ProjectOS" })).toHaveAttribute("href", "#product");
  });

  it("has a section behind every navigation link", () => {
    const navigation = screen.getByRole("navigation", { name: "Main" });
    for (const section of siteSections) {
      expect(within(navigation).getByRole("link", { name: section.label })).toHaveAttribute("href", `#${section.id}`);
      expect(document.getElementById(section.id)).toBeInTheDocument();
    }
  });

  it("answers the example question a visitor picks", async () => {
    const user = userEvent.setup();
    const choice = screen.getByRole("button", { name: "What is waiting on the inspection?" });
    expect(choice).toHaveAttribute("aria-pressed", "false");
    await user.click(choice);
    expect(choice).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "What could delay the opening?" })).toHaveAttribute("aria-pressed", "false");
  });

  it("shows an action waiting for approval before it is done", async () => {
    const user = userEvent.setup();
    const card = screen.getByRole("region", { name: "New event in Google Calendar: Site meeting with Kofi" });
    expect(card).toHaveTextContent("Waiting for your approval");
    await user.click(within(card).getByRole("button", { name: "Approve and create" }));
    expect(await within(card).findByText("Created. Google Calendar confirmed it.", undefined, { timeout: 3_000 })).toBeInTheDocument();
  });
});
