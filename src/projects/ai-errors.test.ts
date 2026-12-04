import { describe, expect, it } from "vitest";
import { projectAIFunctionError } from "./ai-errors";

describe("project AI function errors", () => {
  it("explains when the provider configuration is invalid", async () => {
    const response = new Response(JSON.stringify({ code: "AI_NOT_CONFIGURED" }), { status: 503 });

    await expect(projectAIFunctionError(response)).resolves.toContain("Supabase Edge Function settings");
  });

  it("keeps unrelated provider and proxy failures generic", async () => {
    const response = new Response(JSON.stringify({ code: "AI_TEMPORARILY_UNAVAILABLE" }), { status: 503 });

    await expect(projectAIFunctionError(response)).resolves.toBe("The project assistant is temporarily unavailable. No answer was generated.");
  });
});
