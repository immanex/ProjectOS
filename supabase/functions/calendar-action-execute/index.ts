import { authorizeUser, getCorsHeaders, getServiceClient, isUuid, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { GoogleCalendarError, googleCalendarRequest } from "../_shared/google-calendar.ts";

type ActionInput = {
  summary: string; description: string | null; location: string | null;
  start_iso: string; end_iso: string; attendees: string[];
  reminders_minutes: number[]; create_meet: boolean;
};
type ActionRow = { id: string; workspace_id: string; resource_id: string; status: string; input: ActionInput };
type BegunAction = ActionRow & { connection_id: string; calendar_id: string };

function eventId(actionId: string) { return `p${actionId.replaceAll("-", "")}`; }
function eventPath(calendarId: string, actionId: string) {
  return `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId(actionId))}`;
}
function verifiedEvent(value: Record<string, unknown>, actionId: string, input: ActionInput) {
  const extended = value.extendedProperties as Record<string, unknown> | undefined;
  const privateProps = extended?.private as Record<string, unknown> | undefined;
  const start = value.start as Record<string, unknown> | undefined;
  const end = value.end as Record<string, unknown> | undefined;
  return value.id === eventId(actionId) && value.status !== "cancelled"
    && privateProps?.projectosActionId === actionId && value.summary === input.summary
    && typeof start?.dateTime === "string" && Date.parse(start.dateTime) === Date.parse(input.start_iso)
    && typeof end?.dateTime === "string" && Date.parse(end.dateTime) === Date.parse(input.end_iso);
}
function safeUrl(value: unknown) {
  return typeof value === "string" && value.startsWith("https://") && value.length <= 2048 ? value : null;
}
function eventResult(value: Record<string, unknown>) {
  return { eventId: value.id as string, eventUrl: safeUrl(value.htmlLink), meetUrl: safeUrl(value.hangoutLink) };
}
async function finish(actionId: string, event: Record<string, unknown>) {
  const result = eventResult(event);
  const { error } = await getServiceClient().rpc("complete_calendar_event_action", {
    p_action_id: actionId, p_event_id: result.eventId,
    p_event_url: result.eventUrl, p_meet_url: result.meetUrl,
  });
  if (error) throw new Error("ACTION_RECORD_UNAVAILABLE");
  return result;
}
async function fail(actionId: string, code: string, uncertain: boolean) {
  await getServiceClient().rpc("fail_calendar_event_action", {
    p_action_id: actionId, p_safe_error_code: code, p_uncertain: uncertain,
  });
}
async function lookup(connectionId: string, workspaceId: string, calendarId: string, actionId: string) {
  return googleCalendarRequest(connectionId, workspaceId, eventPath(calendarId, actionId));
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 4_000);
  if (!body || !isUuid(body.actionId) || !["execute", "reconcile"].includes(String(body.operation))) {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { error: "UNAUTHENTICATED" }, 401);
  const { client } = authorized;
  let action: BegunAction;
  if (body.operation === "execute") {
    const { data, error } = await client.rpc("begin_calendar_event_action", { p_action_id: body.actionId });
    if (error || !data) return jsonResponse(request, { error: "ACTION_NOT_EXECUTABLE" }, 409);
    action = data as BegunAction;
  } else {
    const { data, error } = await client.from("external_action_requests")
      .select("id, workspace_id, resource_id, status, input")
      .eq("id", body.actionId).maybeSingle();
    if (error || !data || !["executing", "reconciliation_required"].includes(data.status)) {
      return jsonResponse(request, { error: "ACTION_NOT_RECONCILABLE" }, 409);
    }
    const { data: resourceRows, error: resourceError } = await client.rpc("authorize_integration_resource", {
      p_resource_id: data.resource_id,
    });
    const resource = Array.isArray(resourceRows) ? resourceRows[0] : null;
    if (resourceError || !resource || resource.workspace_id !== data.workspace_id
        || resource.resource_kind !== "google_calendar") {
      return jsonResponse(request, { error: "ACTION_ACCESS_REVOKED" }, 403);
    }
    action = { ...data, connection_id: resource.connection_id,
      calendar_id: resource.provider_resource_id } as BegunAction;
  }
  const { data: resourceRows, error: resourceError } = await client.rpc("authorize_integration_resource", {
    p_resource_id: action.resource_id,
  });
  const resource = Array.isArray(resourceRows) ? resourceRows[0] : null;
  if (resourceError || !resource || resource.workspace_id !== action.workspace_id
      || resource.resource_kind !== "google_calendar" || resource.connection_id !== action.connection_id
      || resource.provider_resource_id !== action.calendar_id) {
    if (body.operation === "execute") await fail(action.id, "access_revoked", false);
    return jsonResponse(request, { error: "ACTION_ACCESS_REVOKED" }, 403);
  }
  if (body.operation === "execute") {
    const { data: writable, error: writeError } = await client.rpc("recheck_calendar_event_action", {
      p_action_id: action.id,
    });
    if (writeError || writable !== true) {
      await fail(action.id, "write_access_revoked", false);
      return jsonResponse(request, { error: "ACTION_ACCESS_REVOKED" }, 403);
    }
  }
  if (body.operation === "reconcile") {
    try {
      const event = await lookup(action.connection_id, action.workspace_id, action.calendar_id, action.id);
      if (!verifiedEvent(event, action.id, action.input)) {
        return jsonResponse(request, { error: "ACTION_PROVIDER_CONFLICT" }, 409);
      }
      const result = await finish(action.id, event);
      return jsonResponse(request, { status: "succeeded", ...result });
    } catch (cause) {
      if (cause instanceof GoogleCalendarError && cause.status === 404) {
        if (action.status === "executing") await fail(action.id, "provider_result_unconfirmed", true);
        return jsonResponse(request, { status: "reconciliation_required" }, 202);
      }
      return jsonResponse(request, { error: "ACTION_RECONCILIATION_UNAVAILABLE" }, 502);
    }
  }

  const input = action.input;
  const eventBody: Record<string, unknown> = {
    id: eventId(action.id), summary: input.summary,
    start: { dateTime: input.start_iso }, end: { dateTime: input.end_iso },
    extendedProperties: { private: { projectosActionId: action.id } },
    reminders: input.reminders_minutes.length
      ? { useDefault: false, overrides: input.reminders_minutes.map((minutes) => ({ method: "popup", minutes })) }
      : { useDefault: true },
  };
  if (input.description) eventBody.description = input.description;
  if (input.location) eventBody.location = input.location;
  if (input.attendees.length) eventBody.attendees = input.attendees.map((email) => ({ email }));
  if (input.create_meet) eventBody.conferenceData = {
    createRequest: { requestId: action.id, conferenceSolutionKey: { type: "hangoutsMeet" } },
  };
  const query = new URLSearchParams({ sendUpdates: input.attendees.length ? "all" : "none" });
  if (input.create_meet) query.set("conferenceDataVersion", "1");
  let created: Record<string, unknown> | null = null;
  let createError: unknown = null;
  try {
    created = await googleCalendarRequest(action.connection_id, action.workspace_id,
      `/calendars/${encodeURIComponent(action.calendar_id)}/events?${query}`,
      { method: "POST", body: eventBody });
  } catch (cause) { createError = cause; }
  let verified = created && verifiedEvent(created, action.id, input) ? created : null;
  if (!verified) {
    try {
      const fetched = await lookup(action.connection_id, action.workspace_id, action.calendar_id, action.id);
      if (verifiedEvent(fetched, action.id, input)) verified = fetched;
      else {
        await fail(action.id, "provider_event_conflict", false);
        return jsonResponse(request, { error: "ACTION_PROVIDER_CONFLICT" }, 409);
      }
    } catch {
      const definite = createError instanceof GoogleCalendarError
        && [400, 403].includes(createError.status);
      await fail(action.id, definite ? "provider_rejected_action" : "provider_result_unconfirmed", !definite);
      return jsonResponse(request, {
        status: definite ? "failed" : "reconciliation_required",
        error: definite ? "ACTION_PROVIDER_REJECTED" : "ACTION_OUTCOME_UNCERTAIN",
      }, definite ? 400 : 202);
    }
  }
  if (!verified) {
    await fail(action.id, "provider_result_unconfirmed", true);
    return jsonResponse(request, { status: "reconciliation_required" }, 202);
  }
  if (input.create_meet && !safeUrl(verified.hangoutLink)) {
    for (const delay of [700, 1400, 2800]) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const latest = await lookup(action.connection_id, action.workspace_id, action.calendar_id, action.id);
        if (verifiedEvent(latest, action.id, input)) verified = latest;
        if (safeUrl(verified.hangoutLink)) break;
      } catch { /* Event creation remains verified even if conference generation is delayed. */ }
    }
  }
  try {
    const result = await finish(action.id, verified);
    return jsonResponse(request, { status: "succeeded", ...result,
      meetLinkPending: input.create_meet && !result.meetUrl });
  } catch {
    return jsonResponse(request, { status: "reconciliation_required",
      error: "ACTION_RECORD_UNAVAILABLE" }, 202);
  }
});
