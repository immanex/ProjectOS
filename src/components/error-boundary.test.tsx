import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./error-boundary";

function Broken({ message }: { message: string | null }) {
  if (message) throw new Error(message);
  return <p>Working page</p>;
}

// React reports caught errors to the console, which would bury real problems in the test output.
beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("ErrorBoundary", () => {
  it("explains a page file that is no longer on the server", () => {
    render(<ErrorBoundary scope="section"><Broken message="Failed to fetch dynamically imported module: /assets/team-page.js" /></ErrorBoundary>);
    expect(screen.getByRole("alert")).toHaveTextContent("This page needs a reload");
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("does not show the technical message", () => {
    render(<MemoryRouter><ErrorBoundary scope="page"><Broken message="x is undefined" /></ErrorBoundary></MemoryRouter>);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong on this page");
    expect(screen.queryByText(/undefined/u)).not.toBeInTheDocument();
  });

  it("recovers when the person moves to another page", () => {
    const { rerender } = render(<ErrorBoundary resetKey="/team" scope="section"><Broken message="broken" /></ErrorBoundary>);
    rerender(<ErrorBoundary resetKey="/settings" scope="section"><Broken message={null} /></ErrorBoundary>);
    expect(screen.getByText("Working page")).toBeInTheDocument();
  });
});
