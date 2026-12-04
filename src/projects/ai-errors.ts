function hasErrorCode(value: unknown, code: string): boolean {
  return typeof value === "object" && value !== null && "code" in value && value.code === code;
}

export async function projectAIFunctionError(response: Response): Promise<string> {
  if (response.status === 401) return "Your session has expired. Sign in again before asking a question.";
  if (response.status === 429) return "This workspace has reached its AI request limit. Try again later.";
  if (response.status === 403) return "The assistant is disabled or you no longer have access to this project.";
  if (response.status === 409) return "Archived projects are read-only. Restore this project before asking a question.";
  if (response.status === 503) {
    try {
      const body: unknown = await response.clone().json();
      if (hasErrorCode(body, "AI_NOT_CONFIGURED")) {
        return "The AI provider is not configured for this environment. Ask the app operator to check the Supabase Edge Function settings.";
      }
    } catch {
      // Keep proxy and deployment failures on the generic safe message.
    }
  }
  return "The project assistant is temporarily unavailable. No answer was generated.";
}
