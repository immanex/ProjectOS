import { jsonResponse, optionsResponse, readJsonBody, getCorsHeaders } from "../_shared/ai.ts";
import { authorizeUser } from "../_shared/ai.ts";
import { encryptNotionTokens, getNotionOAuthConfig } from "../_shared/notion-auth.ts";

function decodeBase64Url(value: string) {
  if (!/^[A-Za-z0-9_-]{40,50}$/u.test(value)) return null;
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  try {
    const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function toHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function revokeRemoteToken(token: string, clientId: string, clientSecret: string) {
  try {
    await fetch("https://api.notion.com/v1/oauth/revoke", {
      method: "POST",
      signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
        "Content-Type": "application/json",
        "Notion-Version": "2026-12-01",
      },
      body: JSON.stringify({ token }),
    });
  } catch {
    // Local credential storage remains failed; no provider response is returned to the browser.
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 8_000);
  if (!body || typeof body.code !== "string" || body.code.length > 2_000 || typeof body.state !== "string") {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  const stateBytes = decodeBase64Url(body.state);
  if (!stateBytes || stateBytes.byteLength !== 32) return jsonResponse(request, { error: "INVALID_OAUTH_STATE" }, 400);
  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { error: "UNAUTHENTICATED" }, 401);
  const config = getNotionOAuthConfig();
  if (!config) return jsonResponse(request, { error: "NOTION_NOT_CONFIGURED" }, 503);

  const stateHash = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", stateBytes)));
  const { data: workspaceId, error: stateError } = await authorized.client.rpc("consume_notion_oauth_state", { p_state_hash: stateHash });
  if (stateError || typeof workspaceId !== "string") {
    console.error("notion-oauth-complete: state consumption failed:", stateError?.message);
    return jsonResponse(request, { error: "INVALID_OR_EXPIRED_OAUTH_STATE" }, 403);
  }

  let response: Response;
  try {
    response = await fetch("https://api.notion.com/v1/oauth/token", {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`,
        "Content-Type": "application/json",
        "Notion-Version": "2026-12-01",
      },
      body: JSON.stringify({ grant_type: "authorization_code", code: body.code, redirect_uri: config.redirectUri }),
    });
  } catch (fetchError) {
    console.error("notion-oauth-complete: token exchange network error:", fetchError instanceof Error ? fetchError.message : fetchError);
    return jsonResponse(request, { error: "NOTION_TOKEN_EXCHANGE_UNAVAILABLE" }, 502);
  }
  if (!response.ok) {
    console.error("notion-oauth-complete: token exchange failed, HTTP", response.status, "redirect_uri used:", config.redirectUri);
    return jsonResponse(request, { error: "NOTION_TOKEN_EXCHANGE_FAILED" }, 502);
  }
  const providerTokens = await response.json() as Record<string, unknown>;
  if (typeof providerTokens.access_token !== "string") {
    console.error("notion-oauth-complete: token response missing access_token");
    return jsonResponse(request, { error: "NOTION_TOKEN_RESPONSE_INVALID" }, 502);
  }
  if (typeof providerTokens.workspace_id !== "string") {
    console.error("notion-oauth-complete: token response missing workspace_id");
    await revokeRemoteToken(providerTokens.access_token, config.clientId, config.clientSecret);
    return jsonResponse(request, { error: "NOTION_TOKEN_RESPONSE_INVALID" }, 502);
  }
  const tokens = {
    access_token: providerTokens.access_token,
    refresh_token: typeof providerTokens.refresh_token === "string" ? providerTokens.refresh_token : null,
    workspace_id: providerTokens.workspace_id,
    workspace_name: typeof providerTokens.workspace_name === "string" ? providerTokens.workspace_name : null,
    ...(typeof providerTokens.bot_id === "string" ? { bot_id: providerTokens.bot_id } : {}),
  };
  let encrypted: Awaited<ReturnType<typeof encryptNotionTokens>>;
  try {
    encrypted = await encryptNotionTokens(tokens, workspaceId);
  } catch (encryptError) {
    console.error("notion-oauth-complete: credential encryption failed:", encryptError instanceof Error ? encryptError.message : encryptError);
    await revokeRemoteToken(tokens.access_token, config.clientId, config.clientSecret);
    return jsonResponse(request, { error: "CREDENTIAL_ENCRYPTION_UNAVAILABLE" }, 503);
  }
  const expiresAt = typeof providerTokens.expires_in === "number"
    ? new Date(Date.now() + providerTokens.expires_in * 1000).toISOString()
    : null;
  const { data: connectionId, error: storeError } = await authorized.client.rpc("store_notion_connection", {
    p_workspace_id: workspaceId,
    p_provider_account_id: tokens.workspace_id,
    p_account_name: tokens.workspace_name,
    p_ciphertext: encrypted.ciphertext,
    p_nonce: encrypted.nonce,
    p_authentication_tag: encrypted.authenticationTag,
    p_key_version: encrypted.keyVersion,
    p_expires_at: expiresAt,
  });
  if (storeError || typeof connectionId !== "string") {
    console.error("notion-oauth-complete: store_notion_connection failed:", storeError?.message, "| connectionId:", connectionId);
    await revokeRemoteToken(tokens.access_token, config.clientId, config.clientSecret);
    return jsonResponse(request, { error: "CONNECTION_STORE_FAILED" }, 500);
  }
  return jsonResponse(request, { connectionId, accountName: tokens.workspace_name });
});
