import { authorizeUser, getCorsHeaders, isUuid, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { googleCalendarConfig } from "../_shared/google-calendar.ts";

function toHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function toBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 2_000);
  if (!body || !isUuid(body.workspaceId)) return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  const config = googleCalendarConfig();
  if (!config) return jsonResponse(request, { error: "GOOGLE_CALENDAR_NOT_CONFIGURED" }, 503);
  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { error: "UNAUTHENTICATED" }, 401);
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const state = toBase64Url(bytes);
  const hash = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  const { error } = await authorized.client.rpc("create_google_calendar_oauth_state", {
    p_workspace_id: body.workspaceId, p_state_hash: hash,
  });
  if (error) return jsonResponse(request, { error: "GOOGLE_CALENDAR_ACCESS_DENIED" }, 403);
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  url.searchParams.set("scope", [
    "openid", "email",
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/calendar.freebusy",
  ].join(" "));
  return jsonResponse(request, { authorizationUrl: url.toString() });
});
