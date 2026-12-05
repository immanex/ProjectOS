/* What ProjectOS did, or is waiting to do, in a connected app. Presentation only: planning, approving and running
   actions stays in the assistant and the edge functions. */

export type ActionApp = "google-calendar" | "notion";

export type ActionRecord = {
  id: string;
  app: ActionApp;
  change: "create" | "update";
  title: string;
  /** When an event starts. */
  startsAt: string | null;
  /** As stored: pending_confirmation, confirmed, executing, succeeded, failed or reconciliation_required. */
  status: string;
  errorCode: string | null;
  projectId: string | null;
  requestedBy: string | null;
  createdAt: string;
  expiresAt: string | null;
  url: string | null;
};

/** Where an action stands, in the terms a person cares about. */
export type ActionState = "waiting" | "expired" | "working" | "done" | "failed" | "unclear";

/** The app has usually answered within seconds. Past this, nobody is waiting for the reply any more. */
const STALLED_AFTER = 2 * 60_000;

export function actionState(action: Pick<ActionRecord, "status" | "expiresAt" | "createdAt">, now = Date.now()): ActionState {
  const expired = action.expiresAt !== null && Date.parse(action.expiresAt) <= now;
  switch (action.status) {
    case "pending_confirmation": return expired ? "expired" : "waiting";
    // Approved, but the request to run it never arrived. It can't be approved twice, so it has to be asked for again.
    case "confirmed": return now - Date.parse(action.createdAt) > STALLED_AFTER ? "expired" : "working";
    case "executing": return now - Date.parse(action.createdAt) > STALLED_AFTER ? "unclear" : "working";
    case "succeeded": return "done";
    case "reconciliation_required": return "unclear";
    default: return "failed";
  }
}

export const appNames: Record<ActionApp, string> = { "google-calendar": "Google Calendar", notion: "Notion" };

export function describeState(state: ActionState, change: ActionRecord["change"]) {
  switch (state) {
    case "waiting": return { tone: "brand", label: "Waiting for approval" } as const;
    case "expired": return { tone: "neutral", label: "Never approved" } as const;
    case "working": return { tone: "info", label: "In progress" } as const;
    case "done": return { tone: "success", label: change === "create" ? "Created" : "Updated" } as const;
    case "failed": return { tone: "danger", label: change === "create" ? "Not created" : "Not changed" } as const;
    case "unclear": return { tone: "warning", label: "Needs checking" } as const;
  }
}

/** Why it stopped, when there is something useful to say. */
export function describeFailure(app: ActionApp, code: string | null): string | null {
  const name = appNames[app];
  switch (code) {
    case "access_revoked":
    case "write_access_revoked": return "You no longer have permission to make changes there.";
    case "provider_rejected_action": return `${name} turned it down.`;
    case "provider_event_conflict": return "The event had already changed, so it was left alone.";
    case "provider_result_unconfirmed": return `${name} didn't confirm it.`;
    case "mapping_requires_review": return "The Notion database changed, so its setup needs a review in Integrations.";
    case "notion_duplicate_marker": return "Notion has more than one matching task.";
    case "notion_write_failed": return "Notion didn't accept it.";
    default: return null;
  }
}

/** A row of external_action_requests, as far as these records read it. */
export type CalendarRow = {
  id: string; input: { summary?: string; start_iso?: string } | null; status: string; result: { event_url?: string | null } | null;
  safe_error_code: string | null; created_at: string; expires_at?: string | null; project_id?: string | null; requested_by?: string | null; operation?: string;
};

export function fromCalendarRow(row: CalendarRow): ActionRecord {
  return {
    id: row.id,
    app: "google-calendar",
    change: row.operation?.startsWith("update") ? "update" : "create",
    title: row.input?.summary ?? "Calendar event",
    startsAt: row.input?.start_iso ?? null,
    status: row.status,
    errorCode: row.safe_error_code,
    projectId: row.project_id ?? null,
    requestedBy: row.requested_by ?? null,
    createdAt: row.created_at,
    expiresAt: row.expires_at ?? null,
    url: row.result?.event_url ?? null,
  };
}

/** A row of integration_action_requests, as far as these records read it. */
export type NotionRow = {
  id: string; input: { title?: string } | null; status: string; safe_error_code: string | null; created_at: string;
  provider_page_url: string | null; expires_at?: string | null; project_id?: string | null; requested_by?: string | null; operation?: string;
};

export function fromNotionRow(row: NotionRow): ActionRecord {
  return {
    id: row.id,
    app: "notion",
    change: row.operation?.startsWith("update") ? "update" : "create",
    title: row.input?.title ?? "Notion task",
    startsAt: null,
    status: row.status,
    errorCode: row.safe_error_code,
    projectId: row.project_id ?? null,
    requestedBy: row.requested_by ?? null,
    createdAt: row.created_at,
    expiresAt: row.expires_at ?? null,
    url: row.provider_page_url,
  };
}
