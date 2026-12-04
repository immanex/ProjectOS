import { describe, expect, it } from "vitest";
import { internalPath, returnPath } from "./return-path";

describe("returnPath", () => {
  it.each([
    [{ from: "/projects/1/tasks?filter=open" }, "/projects/1/tasks?filter=open"],
    [{ from: "/accept-invite?token=abc" }, "/accept-invite?token=abc"],
    [null, "/"],
    [{ from: 42 }, "/"],
  ])("reads %o", (state, expected) => expect(returnPath(state)).toBe(expected));

  it.each(["//example.com/login", "///example.com", "/\\example.com", "\\\\example.com"])("keeps %s inside the app", (path) => {
    expect(new URL(internalPath(path), "https://projectos.test").origin).toBe("https://projectos.test");
  });
});
