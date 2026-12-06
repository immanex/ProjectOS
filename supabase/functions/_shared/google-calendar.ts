// deno-lint-ignore-file no-import-prefix
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { getServiceClient } from "./ai.ts";
import { decodeEncryptionKey, decryptJson, encryptJson } from "./notion-crypto.ts";

export type GoogleCalendarToken = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
};
export type GoogleCalendarConfig = { clientId: string; clientSecret: string; redirectUri: string };

export function googleCalendarConfig(): GoogleCalendarConfig | null {
  const clientId = Deno.env.get("GOOGLE_CALENDAR_CLIENT_ID")?.trim();
  const clientSecret = Deno.env.get("GOOGLE_CALENDAR_CLIENT_SECRET")?.trim();
  const redirectUri = Deno.env.get("GOOGLE_CALENDAR_REDIRECT_URI")?.trim();
  if (!clientId || !clientSecret || !redirectUri) return null;
  try {
    const parsed = new URL(redirectUri);
    const local = parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname);
    if (!local && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password || parsed.hash) return null;
  } catch { return null; }
  return { clientId, clientSecret, redirectUri };
}

function encryptionKey(version: string) {
  if (!/^v[1-9][0-9]{0,2}$/u.test(version)) throw new Error("INVALID_ENCRYPTION_KEY_VERSION");
  const encoded = Deno.env.get(`INTEGRATION_ENCRYPTION_KEY_${version.toUpperCase()}`);
  if (!encoded) throw new Error("ENCRYPTION_KEY_UNAVAILABLE");
  return decodeEncryptionKey(encoded);
}

function aad(workspaceId: string, version: string) {
  return `projectos:integration:google_calendar:${workspaceId}:${version}`;
}

export async function encryptGoogleCalendarToken(token: GoogleCalendarToken, workspaceId: string) {
  const keyVersion = "v1";
  const encrypted = await encryptJson(token, encryptionKey(keyVersion), aad(workspaceId, keyVersion));
  return { ...encrypted, keyVersion };
}

export class GoogleCalendarError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}

async function loadCredential(connectionId: string, workspaceId: string): Promise<GoogleCalendarToken> {
  const service = getServiceClient();
  const { data, error } = await service.from("integration_credentials")
    .select("ciphertext, nonce, authentication_tag, key_version")
    .eq("connection_id", connectionId).maybeSingle();
  if (error || !data) throw new GoogleCalendarError("GOOGLE_REAUTHENTICATION_REQUIRED", 409);
  try {
    return await decryptJson<GoogleCalendarToken>(data, encryptionKey(data.key_version),
      aad(workspaceId, data.key_version));
  } catch {
    throw new GoogleCalendarError("GOOGLE_CREDENTIAL_UNAVAILABLE", 503);
  }
}

export async function revokeGoogleCalendarConnection(connectionId: string, workspaceId: string) {
  let token: GoogleCalendarToken;
  try { token = await loadCredential(connectionId, workspaceId); }
  catch { return false; }
  try {
    const response = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST", signal: AbortSignal.timeout(8_000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: token.refresh_token }),
    });
    return response.ok;
  } catch { return false; }
}

async function refreshToken(
  token: GoogleCalendarToken, connectionId: string, workspaceId: string,
  config: GoogleCalendarConfig,
): Promise<GoogleCalendarToken> {
  let response: Response;
  try {
    response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      signal: AbortSignal.timeout(12_000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: token.refresh_token,
        grant_type: "refresh_token",
      }),
    });
  } catch { throw new GoogleCalendarError("GOOGLE_TOKEN_REFRESH_UNAVAILABLE", 502); }
  if (!response.ok) {
    if (response.status === 400 || response.status === 401) {
      await getServiceClient().from("integration_credentials").delete().eq("connection_id", connectionId);
      await getServiceClient().from("integration_connections").update({
        status: "error", safe_error_code: "reauthentication_required", updated_at: new Date().toISOString(),
      }).eq("id", connectionId).eq("status", "connected");
      throw new GoogleCalendarError("GOOGLE_REAUTHENTICATION_REQUIRED", 409);
    }
    throw new GoogleCalendarError("GOOGLE_TOKEN_REFRESH_UNAVAILABLE", 502);
  }
  const value = await response.json() as Record<string, unknown>;
  if (typeof value.access_token !== "string" || typeof value.expires_in !== "number"
      || value.expires_in <= 0) throw new GoogleCalendarError("GOOGLE_TOKEN_RESPONSE_INVALID", 502);
  const renewed: GoogleCalendarToken = {
    access_token: value.access_token,
    refresh_token: typeof value.refresh_token === "string" ? value.refresh_token : token.refresh_token,
    expires_at: Date.now() + value.expires_in * 1000,
  };
  const encrypted = await encryptGoogleCalendarToken(renewed, workspaceId);
  const { error } = await getServiceClient().rpc("replace_google_calendar_credentials", {
    p_connection_id: connectionId,
    p_ciphertext: encrypted.ciphertext,
    p_nonce: encrypted.nonce,
    p_authentication_tag: encrypted.authenticationTag,
    p_key_version: encrypted.keyVersion,
    p_expires_at: new Date(renewed.expires_at).toISOString(),
  });
  if (error) throw new GoogleCalendarError("GOOGLE_CREDENTIAL_UNAVAILABLE", 503);
  return renewed;
}

export async function googleCalendarRequest(
  connectionId: string, workspaceId: string, path: string,
  init: { method?: "GET" | "POST" | "PUT" | "PATCH"; body?: unknown; ifMatch?: string } = {},
): Promise<Record<string, unknown>> {
  const config = googleCalendarConfig();
  if (!config) throw new GoogleCalendarError("GOOGLE_CALENDAR_NOT_CONFIGURED", 503);
  if (!path.startsWith("/") || path.startsWith("//")) throw new GoogleCalendarError("GOOGLE_PATH_INVALID", 400);
  let token = await loadCredential(connectionId, workspaceId);
  if (!token.refresh_token || !token.access_token) throw new GoogleCalendarError("GOOGLE_REAUTHENTICATION_REQUIRED", 409);
  if (token.expires_at < Date.now() + 60_000) token = await refreshToken(token, connectionId, workspaceId, config);
  const request = async (accessToken: string) => fetch(`https://www.googleapis.com/calendar/v3${path}`, {
    method: init.method ?? "GET",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(init.ifMatch ? { "If-Match": init.ifMatch } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  let response: Response;
  try {
    response = await request(token.access_token);
    if (response.status === 401) {
      token = await refreshToken(token, connectionId, workspaceId, config);
      response = await request(token.access_token);
    }
  } catch (cause) {
    if (cause instanceof GoogleCalendarError) throw cause;
    throw new GoogleCalendarError("GOOGLE_CALENDAR_UNAVAILABLE", 502);
  }
  if (!response.ok) {
    if (response.status === 400) throw new GoogleCalendarError("GOOGLE_REQUEST_INVALID", 400);
    if (response.status === 403) throw new GoogleCalendarError("GOOGLE_CALENDAR_ACCESS_DENIED", 403);
    if (response.status === 404) throw new GoogleCalendarError("GOOGLE_EVENT_NOT_FOUND", 404);
    if (response.status === 409) throw new GoogleCalendarError("GOOGLE_EVENT_CONFLICT", 409);
    if (response.status === 412) throw new GoogleCalendarError("GOOGLE_EVENT_CHANGED", 412);
    if (response.status === 429) throw new GoogleCalendarError("GOOGLE_CALENDAR_RATE_LIMITED", 429);
    throw new GoogleCalendarError("GOOGLE_CALENDAR_UNAVAILABLE", 502);
  }
  try { return await response.json() as Record<string, unknown>; }
  catch { throw new GoogleCalendarError("GOOGLE_CALENDAR_RESPONSE_INVALID", 502); }
}

export async function authorizeGoogleConnection(
  client: SupabaseClient, userId: string, workspaceId: string, connectionId: string,
) {
  const { data, error } = await client.from("integration_connections")
    .select("id, workspace_id, owner_user_id, provider, status")
    .eq("id", connectionId).eq("workspace_id", workspaceId).eq("provider", "google_calendar")
    .maybeSingle();
  return !error && data?.status === "connected" && data.owner_user_id === userId ? data : null;
}
