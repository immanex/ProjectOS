import { authorizeWorkspaceMember } from "../_shared/notion-auth.ts";
import { getCorsHeaders, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { isUuid } from "../_shared/ai.ts";
import { getNotionOAuthConfig } from "../_shared/notion-auth.ts";

function toHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function toBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 4_000);
  if (!body || !isUuid(body.workspaceId)) return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  const config = getNotionOAuthConfig();
  if (!config) return jsonResponse(request, { error: "NOTION_NOT_CONFIGURED" }, 503);
  const authorized = await authorizeWorkspaceMember(request, body.workspaceId);
  if (!authorized) return jsonResponse(request, { error: "FORBIDDEN" }, 403);

  const stateBytes = crypto.getRandomValues(new Uint8Array(32));
  const state = toBase64Url(stateBytes);
  const stateHash = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", stateBytes)));
  const { error } = await authorized.client.rpc("create_notion_oauth_state", {
    p_workspace_id: body.workspaceId,
    p_state_hash: stateHash,
  });
  if (error) return jsonResponse(request, { error: "OAUTH_STATE_CREATE_FAILED" }, 400);

  const url = new URL("https://api.notion.com/v1/oauth/authorize");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("owner", "user");
  url.searchParams.set("state", state);
  return jsonResponse(request, { authorizationUrl: url.toString() });
});
