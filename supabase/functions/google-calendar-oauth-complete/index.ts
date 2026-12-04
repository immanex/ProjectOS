import { authorizeUser, getCorsHeaders, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { encryptGoogleCalendarToken, googleCalendarConfig } from "../_shared/google-calendar.ts";

function decodeState(value: string) {
  if (!/^[A-Za-z0-9_-]{40,50}$/u.test(value)) return null;
  try {
    const raw = atob(value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - value.length % 4) % 4));
    return Uint8Array.from(raw, (character) => character.charCodeAt(0));
  } catch { return null; }
}
function toHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function revoke(token: string) {
  try {
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST", signal: AbortSignal.timeout(8_000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
    });
  } catch { /* The token is not stored if the connection cannot be completed. */ }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 8_000);
  if (!body || typeof body.code !== "string" || body.code.length > 2_000
      || typeof body.state !== "string") return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  const stateBytes = decodeState(body.state);
  if (!stateBytes || stateBytes.byteLength !== 32) return jsonResponse(request, { error: "INVALID_OAUTH_STATE" }, 400);
  const config = googleCalendarConfig();
  if (!config) return jsonResponse(request, { error: "GOOGLE_CALENDAR_NOT_CONFIGURED" }, 503);
  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { error: "UNAUTHENTICATED" }, 401);
  const hash = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", stateBytes)));
  const { data: workspaceId, error: stateError } = await authorized.client.rpc("consume_google_calendar_oauth_state", {
    p_state_hash: hash,
  });
  if (stateError || typeof workspaceId !== "string") {
    return jsonResponse(request, { error: "INVALID_OR_EXPIRED_OAUTH_STATE" }, 403);
  }
  let tokenResponse: Response;
  try {
    tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId, client_secret: config.clientSecret,
        code: body.code, redirect_uri: config.redirectUri,
        grant_type: "authorization_code",
      }),
    });
  } catch { return jsonResponse(request, { error: "GOOGLE_TOKEN_EXCHANGE_UNAVAILABLE" }, 502); }
  if (!tokenResponse.ok) return jsonResponse(request, { error: "GOOGLE_TOKEN_EXCHANGE_FAILED" }, 502);
  const tokenValue = await tokenResponse.json() as Record<string, unknown>;
  if (typeof tokenValue.access_token !== "string" || typeof tokenValue.refresh_token !== "string"
      || typeof tokenValue.expires_in !== "number" || tokenValue.expires_in <= 0) {
    if (typeof tokenValue.access_token === "string") await revoke(tokenValue.access_token);
    return jsonResponse(request, { error: "GOOGLE_OFFLINE_ACCESS_REQUIRED" }, 502);
  }
  let identity: Record<string, unknown>;
  try {
    const identityResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenValue.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!identityResponse.ok) throw new Error("GOOGLE_IDENTITY_FAILED");
    identity = await identityResponse.json() as Record<string, unknown>;
  } catch {
    await revoke(tokenValue.refresh_token);
    return jsonResponse(request, { error: "GOOGLE_IDENTITY_FAILED" }, 502);
  }
  if (typeof identity.sub !== "string" || typeof identity.email !== "string"
      || identity.email_verified !== true) {
    await revoke(tokenValue.refresh_token);
    return jsonResponse(request, { error: "GOOGLE_IDENTITY_INVALID" }, 502);
  }
  const token = {
    access_token: tokenValue.access_token,
    refresh_token: tokenValue.refresh_token,
    expires_at: Date.now() + tokenValue.expires_in * 1000,
  };
  let encrypted: Awaited<ReturnType<typeof encryptGoogleCalendarToken>>;
  try { encrypted = await encryptGoogleCalendarToken(token, workspaceId); }
  catch {
    await revoke(token.refresh_token);
    return jsonResponse(request, { error: "CREDENTIAL_ENCRYPTION_UNAVAILABLE" }, 503);
  }
  const { data: connectionId, error: storeError } = await authorized.client.rpc("store_google_calendar_connection", {
    p_workspace_id: workspaceId,
    p_provider_account_id: identity.sub,
    p_account_name: identity.email,
    p_ciphertext: encrypted.ciphertext,
    p_nonce: encrypted.nonce,
    p_authentication_tag: encrypted.authenticationTag,
    p_key_version: encrypted.keyVersion,
    p_expires_at: new Date(token.expires_at).toISOString(),
  });
  if (storeError || typeof connectionId !== "string") {
    await revoke(token.refresh_token);
    return jsonResponse(request, { error: "GOOGLE_CONNECTION_STORE_FAILED" }, 500);
  }
  return jsonResponse(request, { connectionId, accountName: identity.email });
});
