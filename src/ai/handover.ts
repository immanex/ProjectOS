import type { ActionApp } from "@/actions/action-records";

/* Other pages hand a question, or an action to approve or check, to the assistant in the navigation state, so
   neither lands in the address bar or survives a reload. */

export function questionFrom(state: unknown) {
  if (typeof state !== "object" || state === null || !("question" in state)) return undefined;
  return typeof state.question === "string" && state.question.trim() ? state.question : undefined;
}

export function actionFrom(state: unknown): { app: ActionApp; id: string } | undefined {
  if (typeof state !== "object" || state === null || !("action" in state)) return undefined;
  const { action } = state;
  if (typeof action !== "object" || action === null || !("app" in action) || !("id" in action)) return undefined;
  if ((action.app !== "google-calendar" && action.app !== "notion") || typeof action.id !== "string") return undefined;
  return { app: action.app, id: action.id };
}
