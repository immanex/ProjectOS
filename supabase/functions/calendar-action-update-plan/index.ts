import { authorizeUser, getCorsHeaders, isUuid, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { GoogleCalendarError, googleCalendarRequest } from "../_shared/google-calendar.ts";

type CalendarChoice = { id: string; display_name: string; connection_id: string;
  provider_resource_id: string };

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { code: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { code: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 9_000);
  if (!body || !isUuid(body.workspaceId) || !isUuid(body.resourceId)
      || body.projectId !== undefined && !isUuid(body.projectId)
      || typeof body.eventId !== "string" || !/^[A-Za-z0-9_-]{1,300}$/u.test(body.eventId)
      || typeof body.summary !== "string" || !body.summary.trim() || body.summary.length > 200
      || typeof body.description !== "string" || body.description.length > 5_000
      || typeof body.location !== "string" || body.location.length > 500
      || typeof body.startIso !== "string" || typeof body.endIso !== "string"
      || body.remindersMinutes !== null && !Array.isArray(body.remindersMinutes)
      || Array.isArray(body.remindersMinutes) && (body.remindersMinutes.length > 5
        || body.remindersMinutes.some((value) => !Number.isInteger(value) || value < 0 || value > 40320))) {
    return jsonResponse(request, { code: "INVALID_UPDATE" }, 400);
  }
  const start = new Date(body.startIso);
  const end = new Date(body.endIso);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())
      || end.getTime() <= start.getTime() || end.getTime() - start.getTime() > 86_400_000
      || Math.abs(start.getTime() - Date.now()) > 366 * 86_400_000) {
    return jsonResponse(request, { code: "INVALID_TIME_RANGE" }, 400);
  }
  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { code: "UNAUTHENTICATED" }, 401);
  const { client } = authorized;
  const workspaceId = body.workspaceId;
  const projectId = typeof body.projectId === "string" ? body.projectId : null;
  const { data, error } = await client.rpc("list_writable_google_calendars", {
    p_workspace_id: workspaceId, p_project_id: projectId,
  });
  const calendar = Array.isArray(data) ? (data as CalendarChoice[])
    .find((item) => item.id === body.resourceId) : null;
  if (error || !calendar) return jsonResponse(request, { code: "CALENDAR_WRITE_DENIED" }, 403);
  let current: Record<string, unknown>;
  try {
    current = await googleCalendarRequest(calendar.connection_id, workspaceId,
      `/calendars/${encodeURIComponent(calendar.provider_resource_id)}/events/${encodeURIComponent(body.eventId)}`);
  } catch (cause) {
    if (cause instanceof GoogleCalendarError) return jsonResponse(request, { code: cause.code }, cause.status);
    return jsonResponse(request, { code: "CALENDAR_EVENT_UNAVAILABLE" }, 502);
  }
  const currentStart = current.start as Record<string, unknown> | undefined;
  if (current.id !== body.eventId || current.status === "cancelled"
      || typeof current.etag !== "string" || current.etag.length > 200
      || typeof currentStart?.dateTime !== "string") {
    return jsonResponse(request, { code: "EVENT_UPDATE_UNSUPPORTED" }, 409);
  }
  const { data: rechecked, error: recheckError } = await client.rpc("list_writable_google_calendars", {
    p_workspace_id: workspaceId, p_project_id: projectId,
  });
  if (recheckError || !Array.isArray(rechecked)
      || !rechecked.some((item: CalendarChoice) => item.id === calendar.id)) {
    return jsonResponse(request, { code: "CALENDAR_WRITE_DENIED" }, 403);
  }
  const input = { event_id: body.eventId, expected_etag: current.etag,
    summary: body.summary.trim(), description: body.description.trim() || null,
    location: body.location.trim() || null, start_iso: start.toISOString(),
    end_iso: end.toISOString(), reminders_minutes: body.remindersMinutes };
  const { data: planned, error: planError } = await client.rpc("plan_calendar_update_action", {
    p_workspace_id: workspaceId, p_project_id: projectId, p_resource_id: calendar.id,
    p_idempotency_key: crypto.randomUUID(), p_input: input,
  });
  if (planError || !planned) return jsonResponse(request, { code: "CALENDAR_UPDATE_PLAN_DENIED" }, 403);
  return jsonResponse(request, { actionId: planned.action_id, calendarName: calendar.display_name,
    input: planned.input, expiresAt: planned.expires_at });
});
