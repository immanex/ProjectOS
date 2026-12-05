import { describe, expect, it } from "vitest";
import { byRole, invitationToken } from "./team-data";

describe("invitationToken", () => {
  it("reads the row the API sends back as a list", () => {
    expect(invitationToken([{ invitation_id: "i", invitation_token: "t0k3n", invitation_expires_at: "2026-03-17" }])).toBe("t0k3n");
  });
  it("also accepts a single row", () => {
    expect(invitationToken({ invitation_token: "t0k3n" })).toBe("t0k3n");
  });
  it("never builds a link from nothing", () => {
    expect(invitationToken([])).toBeNull();
    expect(invitationToken(null)).toBeNull();
    expect(invitationToken([{ invitation_token: "" }])).toBeNull();
    expect(invitationToken({ token: "t0k3n" })).toBeNull();
  });
});

describe("byRole", () => {
  it("lists the owner, then admins, then members, each by name", () => {
    const members = [
      { id: "1", display_name: "Priya", role: "member" },
      { id: "2", display_name: "Tomas", role: "admin" },
      { id: "3", display_name: "Kofi", role: "member" },
      { id: "4", display_name: "Ama", role: "owner" },
    ];
    expect([...members].sort(byRole).map((m) => m.display_name)).toEqual(["Ama", "Tomas", "Kofi", "Priya"]);
  });
});
