import { authorizeUser, getCorsHeaders, getServiceClient, isUuid, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { GoogleCalendarError, googleCalendarRequest } from "../_shared/google-calendar.ts";

type ActionInput = {
  summary: string; description: string | null; location: string | null;
  start_iso: string; end_iso: string; attendees?: string[];
  reminders_minutes: number[] | null; create_meet?: boolean;
  event_id?: string; expected_etag?: string;
};
type ActionRow = { id: string; workspace_id: string; resource_id: string; status: string;
  operation: "create_calendar_event" | "update_calendar_event"; input: ActionInput };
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
function verifiedUpdate(value: Record<string, unknown>, actionId: string, input: ActionInput) {
  const extended = value.extendedProperties as Record<string, unknown> | undefined;
  const privateProps = extended?.private as Record<string, unknown> | undefined;
  const start = value.start as Record<string, unknown> | undefined;
  const end = value.end as Record<string, unknown> | undefined;
  const reminders = value.reminders as Record<string, unknown> | undefined;
  const overrides = Array.isArray(reminders?.overrides) ? reminders.overrides as Array<Record<string, unknown>> : [];
  const expected = input.reminders_minutes ? [...input.reminders_minutes].sort((a, b) => a - b) : null;
  const actual = overrides.filter((item) => item.method === "popup" && typeof item.minutes === "number")
    .map((item) => item.minutes as number).sort((a, b) => a - b);
  return value.id === input.event_id && value.status !== "cancelled"
    && privateProps?.projectosActionId === actionId && value.summary === input.summary
    && (typeof value.description === "string" && value.description.trim() ? value.description : null) === input.description
    && (typeof value.location === "string" && value.location.trim() ? value.location : null) === input.location
    && typeof start?.dateTime === "string" && Date.parse(start.dateTime) === Date.parse(input.start_iso)
    && typeof end?.dateTime === "string" && Date.parse(end.dateTime) === Date.parse(input.end_iso)
    && (expected === null || (expected.length === 0 ? reminders?.useDefault === true
      : reminders?.useDefault === false && JSON.stringify(actual) === JSON.stringify(expected)));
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
    const { data: pending, error: pendingError } = await client.from("external_action_requests")
      .select("operation").eq("id", body.actionId).maybeSingle();
    if (pendingError || !pending || !["create_calendar_event", "update_calendar_event"].includes(pending.operation)) {
      return jsonResponse(request, { error: "ACTION_NOT_EXECUTABLE" }, 409);
    }
    const { data, error } = await client.rpc("begin_calendar_event_action", { p_action_id: body.actionId });
    if (error || !data) return jsonResponse(request, { error: "ACTION_NOT_EXECUTABLE" }, 409);
    action = data as BegunAction;
  } else {
    const { data, error } = await client.from("external_action_requests")
      .select("id, workspace_id, resource_id, status, operation, input")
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
      const event = action.operation === "update_calendar_event"
        ? await googleCalendarRequest(action.connection_id, action.workspace_id,
          `/calendars/${encodeURIComponent(action.calendar_id)}/events/${encodeURIComponent(action.input.event_id ?? "")}`)
        : await lookup(action.connection_id, action.workspace_id, action.calendar_id, action.id);
      const matches = action.operation === "update_calendar_event"
        ? verifiedUpdate(event, action.id, action.input)
        : verifiedEvent(event, action.id, action.input);
      if (!matches) {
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
  if (action.operation === "update_calendar_event") {
    if (!input.event_id || !input.expected_etag
        || input.reminders_minutes !== null && !Array.isArray(input.reminders_minutes)) {
      await fail(action.id, "invalid_update_input", false);
      return jsonResponse(request, { error: "ACTION_INPUT_INVALID" }, 400);
    }
    const path = `/calendars/${encodeURIComponent(action.calendar_id)}/events/${encodeURIComponent(input.event_id)}`;
    let current: Record<string, unknown>;
    try { current = await googleCalendarRequest(action.connection_id, action.workspace_id, path); }
    catch (cause) {
      const unavailable = cause instanceof GoogleCalendarError && [403, 404].includes(cause.status);
      await fail(action.id, unavailable ? "event_unavailable" : "provider_read_unavailable", false);
      return jsonResponse(request, { error: unavailable ? "EVENT_UNAVAILABLE" : "PROVIDER_READ_UNAVAILABLE" },
        unavailable ? 409 : 502);
    }
    if (current.etag !== input.expected_etag) {
      await fail(action.id, "event_changed_since_review", false);
      return jsonResponse(request, { error: "EVENT_CHANGED_SINCE_REVIEW" }, 409);
    }
    const { data: stillWritable, error: accessError } = await client.rpc("recheck_calendar_event_action", {
      p_action_id: action.id,
    });
    if (accessError || stillWritable !== true) {
      await fail(action.id, "write_access_revoked", false);
      return jsonResponse(request, { error: "ACTION_ACCESS_REVOKED" }, 403);
    }
    const extended = current.extendedProperties as Record<string, unknown> | undefined;
    const existingPrivate = extended?.private as Record<string, unknown> | undefined;
    const patch = {
      summary: input.summary, description: input.description ?? "", location: input.location ?? "",
      start: { dateTime: input.start_iso }, end: { dateTime: input.end_iso },
      ...(input.reminders_minutes === null ? {} : { reminders: input.reminders_minutes.length
        ? { useDefault: false, overrides: input.reminders_minutes.map((minutes) => ({ method: "popup", minutes })) }
        : { useDefault: true } }),
      extendedProperties: { private: { ...existingPrivate, projectosActionId: action.id } },
    };
    let updated: Record<string, unknown> | null = null;
    let updateError: unknown = null;
    try {
      updated = await googleCalendarRequest(action.connection_id, action.workspace_id, path,
        { method: "PATCH", ifMatch: input.expected_etag, body: patch });
    } catch (cause) { updateError = cause; }
    let verified = updated && verifiedUpdate(updated, action.id, input) ? updated : null;
    if (!verified) {
      try {
        const fetched = await googleCalendarRequest(action.connection_id, action.workspace_id, path);
        if (verifiedUpdate(fetched, action.id, input)) verified = fetched;
      } catch { /* Unknown provider result must be reconciled, not retried. */ }
    }
    if (!verified) {
      const definite = updateError instanceof GoogleCalendarError
        && [400, 403, 404, 412].includes(updateError.status);
      await fail(action.id, definite ? "provider_rejected_update" : "provider_result_unconfirmed", !definite);
      return jsonResponse(request, { error: definite ? "EVENT_UPDATE_REJECTED" : "ACTION_OUTCOME_UNCERTAIN",
        status: definite ? "failed" : "reconciliation_required" }, definite ? 409 : 202);
    }
    try {
      const result = await finish(action.id, verified);
      return jsonResponse(request, { status: "succeeded", ...result });
    } catch {
      return jsonResponse(request, { status: "reconciliation_required",
        error: "ACTION_RECORD_UNAVAILABLE" }, 202);
    }
  }
  if (action.operation !== "create_calendar_event" || !Array.isArray(input.attendees)
      || !Array.isArray(input.reminders_minutes)) {
    await fail(action.id, "invalid_create_input", false);
    return jsonResponse(request, { error: "ACTION_INPUT_INVALID" }, 400);
  }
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
