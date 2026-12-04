import { authorizeUser, getCorsHeaders, getServiceClient, isUuid, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { authorizeGoogleConnection, GoogleCalendarError, googleCalendarRequest, revokeGoogleCalendarConnection } from "../_shared/google-calendar.ts";

type CalendarItem = { id?: unknown; summary?: unknown; accessRole?: unknown; primary?: unknown; timeZone?: unknown };
type GoogleEvent = {
  id?: unknown; summary?: unknown; description?: unknown; location?: unknown;
  start?: { dateTime?: unknown; date?: unknown }; end?: { dateTime?: unknown; date?: unknown };
  htmlLink?: unknown; status?: unknown; attendees?: unknown;
};

function validRange(start: unknown, end: unknown, maxDays: number) {
  if (typeof start !== "string" || typeof end !== "string") return null;
  const from = new Date(start);
  const to = new Date(end);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())
      || to.getTime() <= from.getTime() || to.getTime() - from.getTime() > maxDays * 86_400_000) return null;
  return { from: from.toISOString(), to: to.toISOString() };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 8_000);
  if (!body || !isUuid(body.workspaceId) || typeof body.operation !== "string") {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { error: "UNAUTHENTICATED" }, 401);
  const { client, user } = authorized;
  const workspaceId = body.workspaceId;

  try {
    if (body.operation === "discover_calendars") {
      if (!isUuid(body.connectionId)) return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
      const connection = await authorizeGoogleConnection(client, user.id, workspaceId, body.connectionId);
      if (!connection) return jsonResponse(request, { error: "GOOGLE_CONNECTION_ACCESS_DENIED" }, 403);
      const calendars: CalendarItem[] = [];
      let pageToken: string | null = null;
      for (let page = 0; page < 4; page++) {
        const query = new URLSearchParams({ maxResults: "100" });
        if (pageToken) query.set("pageToken", pageToken);
        const response = await googleCalendarRequest(connection.id, workspaceId,
          `/users/me/calendarList?${query}`);
        if (!Array.isArray(response.items)) throw new GoogleCalendarError("GOOGLE_CALENDAR_RESPONSE_INVALID", 502);
        calendars.push(...response.items as CalendarItem[]);
        pageToken = typeof response.nextPageToken === "string" ? response.nextPageToken : null;
        if (!pageToken) break;
      }
      if (pageToken) return jsonResponse(request, { error: "GOOGLE_CALENDAR_LIST_INCOMPLETE" }, 502);
      const resources = calendars.filter((item): item is CalendarItem & { id: string } =>
        typeof item.id === "string" && item.id.length > 0 && item.id.length <= 300)
        .map((item) => ({
          resource_kind: "google_calendar",
          provider_resource_id: item.id,
          container_resource_id: null,
          display_name: typeof item.summary === "string" && item.summary.trim() ? item.summary.slice(0, 300) : item.id,
          canonical_url: `https://calendar.google.com/calendar/u/0/r?cid=${encodeURIComponent(item.id)}`,
          schema_snapshot: {
            access_role: typeof item.accessRole === "string" ? item.accessRole : "unknown",
            primary: item.primary === true,
            time_zone: typeof item.timeZone === "string" ? item.timeZone : null,
          },
        }));
      const registered: unknown[] = [];
      for (let start = 0; start < resources.length; start += 100) {
        const { data, error } = await client.rpc("register_integration_resources", {
          p_connection_id: connection.id, p_resources: resources.slice(start, start + 100),
        });
        if (error || !Array.isArray(data)) throw new GoogleCalendarError("GOOGLE_CALENDAR_CATALOG_FAILED", 500);
        registered.push(...data);
      }
      return jsonResponse(request, { calendars: registered });
    }

    if (body.operation === "disconnect") {
      if (!isUuid(body.connectionId)) return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
      const connection = await authorizeGoogleConnection(client, user.id, workspaceId, body.connectionId);
      if (!connection) return jsonResponse(request, { error: "GOOGLE_CONNECTION_ACCESS_DENIED" }, 403);
      const remoteRevoked = await revokeGoogleCalendarConnection(connection.id, workspaceId);
      const { error } = await client.rpc("disconnect_google_calendar_connection", { p_connection_id: connection.id });
      if (error) return jsonResponse(request, { error: "GOOGLE_DISCONNECT_FAILED" }, 500);
      return jsonResponse(request, { disconnected: true, remoteRevoked });
    }

    if (!isUuid(body.resourceId)) return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
    const { data: resourceRows, error: resourceError } = await client.rpc("authorize_integration_resource", {
      p_resource_id: body.resourceId,
    });
    const resource = Array.isArray(resourceRows) ? resourceRows[0] : null;
    if (resourceError || !resource || resource.workspace_id !== workspaceId
        || resource.resource_kind !== "google_calendar" || resource.status !== "available") {
      return jsonResponse(request, { error: "GOOGLE_CALENDAR_ACCESS_DENIED" }, 403);
    }
    const { data: connection, error: connectionError } = await getServiceClient().from("integration_connections")
      .select("id, provider, status")
      .eq("id", resource.connection_id).eq("workspace_id", workspaceId).maybeSingle();
    if (connectionError || !connection || connection.provider !== "google_calendar" || connection.status !== "connected") {
      return jsonResponse(request, { error: "GOOGLE_CALENDAR_ACCESS_DENIED" }, 403);
    }
    const calendarId = encodeURIComponent(resource.provider_resource_id);
    let result: Record<string, unknown>;
    if (body.operation === "list_events") {
      const range = validRange(body.timeMin, body.timeMax, 90);
      if (!range) return jsonResponse(request, { error: "INVALID_TIME_RANGE" }, 400);
      const query = new URLSearchParams({
        timeMin: range.from, timeMax: range.to,
        singleEvents: "true", orderBy: "startTime", maxResults: "100",
      });
      if (typeof body.pageToken === "string" && body.pageToken.length <= 1000) query.set("pageToken", body.pageToken);
      const response = await googleCalendarRequest(connection.id, workspaceId,
        `/calendars/${calendarId}/events?${query}`);
      if (!Array.isArray(response.items)) throw new GoogleCalendarError("GOOGLE_CALENDAR_RESPONSE_INVALID", 502);
      const events = (response.items as GoogleEvent[]).map((event) => ({
        id: typeof event.id === "string" ? event.id : "",
        summary: typeof event.summary === "string" ? event.summary.slice(0, 300) : "Busy",
        description: typeof event.description === "string" ? event.description.slice(0, 2000) : null,
        location: typeof event.location === "string" ? event.location.slice(0, 500) : null,
        start: event.start?.dateTime ?? event.start?.date ?? null,
        end: event.end?.dateTime ?? event.end?.date ?? null,
        url: typeof event.htmlLink === "string" && event.htmlLink.startsWith("https://") ? event.htmlLink : null,
        status: event.status === "cancelled" ? "cancelled" : "confirmed",
      }));
      result = { events, nextPageToken: typeof response.nextPageToken === "string" ? response.nextPageToken : null };
    } else if (body.operation === "freebusy") {
      const range = validRange(body.timeMin, body.timeMax, 31);
      if (!range) return jsonResponse(request, { error: "INVALID_TIME_RANGE" }, 400);
      const response = await googleCalendarRequest(connection.id, workspaceId, "/freeBusy", {
        method: "POST", body: { timeMin: range.from, timeMax: range.to, items: [{ id: resource.provider_resource_id }] },
      });
      const calendars = response.calendars as Record<string, { busy?: unknown; errors?: unknown }> | undefined;
      const item = calendars?.[resource.provider_resource_id];
      if (!item || !Array.isArray(item.busy) || Array.isArray(item.errors) && item.errors.length > 0) {
        throw new GoogleCalendarError("GOOGLE_CALENDAR_FREEBUSY_UNAVAILABLE", 502);
      }
      result = { busy: item.busy };
    } else return jsonResponse(request, { error: "UNKNOWN_OPERATION" }, 400);

    const { data: rechecked, error: recheckError } = await client.rpc("authorize_integration_resource", {
      p_resource_id: body.resourceId,
    });
    if (recheckError || !Array.isArray(rechecked) || !rechecked.some((row) => row.id === resource.id)) {
      return jsonResponse(request, { error: "GOOGLE_CALENDAR_ACCESS_DENIED" }, 403);
    }
    return jsonResponse(request, result);
  } catch (cause) {
    if (cause instanceof GoogleCalendarError) return jsonResponse(request, { error: cause.code }, cause.status);
    return jsonResponse(request, { error: "GOOGLE_CALENDAR_UNAVAILABLE" }, 502);
  }
});
