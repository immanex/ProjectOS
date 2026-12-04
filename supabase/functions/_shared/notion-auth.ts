// deno-lint-ignore-file no-import-prefix
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { authorizeUser } from "./ai.ts";
import { decodeEncryptionKey, decryptJson, encryptJson, notionCredentialAad } from "./notion-crypto.ts";
import { notionRequest, NotionApiError } from "./notion.ts";

export type NotionTokenBundle = {
  access_token: string;
  refresh_token: string | null;
  workspace_id: string;
  workspace_name: string | null;
  bot_id?: string;
};
export type NotionContext = {
  client: SupabaseClient;
  service: SupabaseClient;
  userId: string;
  workspaceId: string;
  connectionId: string;
  keyVersion: string;
  tokens: NotionTokenBundle;
};

// Read the secret key from SUPABASE_SECRET_KEYS JSON env var (auto-injected by
// Supabase) or fall back to the legacy SUPABASE_SERVICE_ROLE_KEY.
function getSecretKey(): string | undefined {
  const keysJson = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keysJson) {
    try {
      const keys = JSON.parse(keysJson) as Record<string, string>;
      if (typeof keys["default"] === "string") return keys["default"];
    } catch { /* fall through to legacy key */ }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
}

export function getServiceClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = getSecretKey();
  if (!url || !key) throw new Error("SERVICE_CONFIGURATION_MISSING");
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

export async function authorizeWorkspaceMember(request: Request, workspaceId: string) {
  const authorized = await authorizeUser(request);
  if (!authorized) return null;
  const { data, error } = await authorized.client.from("workspace_members")
    .select("role")
    .eq("workspace_id", workspaceId)
    .eq("user_id", authorized.user.id)
    .maybeSingle();
  if (error || !data) return null;
  return { ...authorized, workspaceId, role: data.role as string };
}

export async function authorizeWorkspaceAdmin(request: Request, workspaceId: string) {
  const authorized = await authorizeWorkspaceMember(request, workspaceId);
  if (!authorized || !["owner", "admin"].includes(authorized.role)) return null;
  return authorized;
}

export async function authorizeProjectMember(request: Request, workspaceId: string, projectId: string) {
  const authorized = await authorizeWorkspaceMember(request, workspaceId);
  if (!authorized) return null;
  const { data, error } = await authorized.client.from("projects")
    .select("id, workspace_id, status")
    .eq("id", projectId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error || !data || data.status !== "active") return null;
  return { ...authorized, project: data };
}

export async function authorizeProjectAdmin(request: Request, workspaceId: string, projectId: string) {
  const authorized = await authorizeWorkspaceAdmin(request, workspaceId);
  if (!authorized) return null;
  const { data, error } = await authorized.client.from("projects")
    .select("id, workspace_id, status")
    .eq("id", projectId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error || !data || data.status !== "active") return null;
  return { ...authorized, project: data };
}

function encryptionKey(keyVersion: string) {
  if (!/^v[1-9][0-9]{0,2}$/u.test(keyVersion)) throw new Error("INVALID_ENCRYPTION_KEY_VERSION");
  const value = Deno.env.get(`INTEGRATION_ENCRYPTION_KEY_${keyVersion.toUpperCase()}`);
  if (!value) throw new Error("ENCRYPTION_KEY_UNAVAILABLE");
  return decodeEncryptionKey(value);
}

export async function getNotionContext(
  request: Request,
  workspaceId: string,
  connectionId: string,
  projectId?: string,
  refresh = true,
): Promise<NotionContext | null> {
  const authorized = projectId
    ? await authorizeProjectMember(request, workspaceId, projectId)
    : await authorizeWorkspaceMember(request, workspaceId);
  if (!authorized) return null;
  const { data: connection, error: connectionError } = await authorized.client.from("integration_connections")
    .select("id, workspace_id, provider, status, owner_user_id, connection_scope")
    .eq("id", connectionId)
    .eq("workspace_id", workspaceId)
    .eq("provider", "notion")
    .maybeSingle();
  if (connectionError || !connection || connection.status !== "connected") return null;
  if (connection.connection_scope === "personal" && connection.owner_user_id !== authorized.user.id) return null;
  if (connection.connection_scope === "shared" && !["owner", "admin"].includes(authorized.role)) return null;

  return await loadNotionContext(authorized, workspaceId, connectionId, refresh);
}

export async function getNotionResourceContext(
  request: Request,
  workspaceId: string,
  resourceId: string,
  refresh = true,
): Promise<NotionContext & { resource: { id: string; resource_kind: string; provider_resource_id: string } } | null> {
  const authorized = await authorizeWorkspaceMember(request, workspaceId);
  if (!authorized) return null;
  const { data: resourceData, error: resourceError } = await authorized.client.rpc("authorize_integration_resource", {
    p_resource_id: resourceId,
  });
  const resource = Array.isArray(resourceData) ? resourceData[0] : null;
  if (resourceError || !resource || resource.workspace_id !== workspaceId || resource.status !== "available") return null;
  const context = await getAuthorizedConnectionContext(
    authorized, workspaceId, resource.connection_id, refresh,
  );
  return context ? { ...context, resource } : null;
}

async function getAuthorizedConnectionContext(
  authorized: NonNullable<Awaited<ReturnType<typeof authorizeWorkspaceMember>>>,
  workspaceId: string,
  connectionId: string,
  refresh: boolean,
) {
  const { data: connection, error } = await authorized.client.from("integration_connections")
    .select("id, workspace_id, provider, status, owner_user_id, connection_scope")
    .eq("id", connectionId)
    .eq("workspace_id", workspaceId)
    .eq("provider", "notion")
    .maybeSingle();
  if (error || !connection || connection.status !== "connected") return null;
  if (connection.connection_scope === "personal" && connection.owner_user_id !== authorized.user.id) return null;
  return await loadNotionContext(authorized, workspaceId, connectionId, refresh);
}

async function loadNotionContext(
  authorized: NonNullable<Awaited<ReturnType<typeof authorizeWorkspaceMember>>>,
  workspaceId: string,
  connectionId: string,
  refresh: boolean,
) {
  let service: SupabaseClient;
  let encrypted: { ciphertext: string; nonce: string; authentication_tag: string; key_version: string; expires_at: string | null } | null;
  let tokens: NotionTokenBundle;
  try {
    service = getServiceClient();
    const { data, error: credentialsError } = await service.from("integration_credentials")
      .select("ciphertext, nonce, authentication_tag, key_version, expires_at")
      .eq("connection_id", connectionId)
      .maybeSingle();
    if (credentialsError || !data) return null;
    encrypted = data;
    tokens = await decryptJson<NotionTokenBundle>({
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      authentication_tag: encrypted.authentication_tag,
    }, encryptionKey(encrypted.key_version), notionCredentialAad(workspaceId, encrypted.key_version));
  } catch {
    return null;
  }
  if (!tokens.access_token || !tokens.workspace_id) return null;

  const context: NotionContext = {
    client: authorized.client,
    service,
    userId: authorized.user.id,
    workspaceId,
    connectionId,
    keyVersion: encrypted.key_version,
    tokens,
  };
  const expiresAt = encrypted.expires_at ? Date.parse(encrypted.expires_at) : Number.POSITIVE_INFINITY;
  if (refresh && tokens.refresh_token && expiresAt < Date.now() + 120_000) {
    try {
      await refreshNotionToken(context, encrypted.key_version);
    } catch (error) {
      if (error instanceof Error && error.message === "NOTION_REFRESH_REVOKED") {
        await service.rpc("mark_notion_connection_unavailable", {
          p_connection_id: connectionId,
          p_safe_error_code: "provider_access_revoked",
        });
      }
      return null;
    }
  }
  return context;
}

export async function notionRequestWithContext<T>(context: NotionContext, path: string, init: RequestInit = {}) {
  try {
    return await notionRequest<T>(path, context.tokens.access_token, init);
  } catch (error) {
    if (!(error instanceof NotionApiError) || error.code !== "PROVIDER_ACCESS_REVOKED") throw error;
    if (!context.tokens.refresh_token) {
      await context.service.rpc("mark_notion_connection_unavailable", {
        p_connection_id: context.connectionId,
        p_safe_error_code: "provider_access_revoked",
      });
      throw error;
    }
    try {
      await refreshNotionToken(context, context.keyVersion);
    } catch (refreshError) {
      if (refreshError instanceof Error && refreshError.message === "NOTION_REFRESH_REVOKED") {
        await context.service.rpc("mark_notion_connection_unavailable", {
          p_connection_id: context.connectionId,
          p_safe_error_code: "provider_access_revoked",
        });
        throw new NotionApiError("PROVIDER_ACCESS_REVOKED", 401);
      }
      throw new NotionApiError("PROVIDER_UNAVAILABLE", 503);
    }
    return await notionRequest<T>(path, context.tokens.access_token, init);
  }
}

export function notionPostWithContext<T>(context: NotionContext, path: string, body: unknown) {
  return notionRequestWithContext<T>(context, path, { method: "POST", body: JSON.stringify(body) });
}

async function refreshNotionToken(context: NotionContext, keyVersion: string) {
  const clientId = Deno.env.get("NOTION_CLIENT_ID")?.trim();
  const clientSecret = Deno.env.get("NOTION_CLIENT_SECRET")?.trim();
  if (!clientId || !clientSecret || !context.tokens.refresh_token) throw new Error("NOTION_REFRESH_NOT_CONFIGURED");
  let response: Response;
  try {
    response = await fetch("https://api.notion.com/v1/oauth/token", {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
        "Content-Type": "application/json",
        "Notion-Version": "2026-12-01",
      },
      body: JSON.stringify({ grant_type: "refresh_token", refresh_token: context.tokens.refresh_token }),
    });
  } catch {
    throw new Error("NOTION_REFRESH_UNAVAILABLE");
  }
  if (!response.ok) throw new Error(response.status === 401 ? "NOTION_REFRESH_REVOKED" : "NOTION_REFRESH_FAILED");
  const body = await response.json() as Record<string, unknown>;
  if (typeof body.access_token !== "string") throw new Error("NOTION_REFRESH_INVALID_RESPONSE");
  context.tokens = {
    ...context.tokens,
    access_token: body.access_token,
    refresh_token: typeof body.refresh_token === "string" ? body.refresh_token : context.tokens.refresh_token,
  };
  const expiry = typeof body.expires_in === "number" ? new Date(Date.now() + body.expires_in * 1000).toISOString() : null;
  const encrypted = await encryptJson(context.tokens, encryptionKey(keyVersion), notionCredentialAad(context.workspaceId, keyVersion));
  const { error } = await context.service.from("integration_credentials").update({
    ciphertext: encrypted.ciphertext,
    nonce: encrypted.nonce,
    authentication_tag: encrypted.authenticationTag,
    key_version: keyVersion,
    expires_at: expiry,
    updated_at: new Date().toISOString(),
  }).eq("connection_id", context.connectionId);
  if (error) throw new Error("NOTION_CREDENTIAL_REFRESH_STORE_FAILED");
}

export async function encryptNotionTokens(tokens: NotionTokenBundle, workspaceId: string) {
  const keyVersion = "v1";
  const encrypted = await encryptJson(tokens, encryptionKey(keyVersion), notionCredentialAad(workspaceId, keyVersion));
  return { ...encrypted, keyVersion };
}

export function getNotionOAuthConfig() {
  const clientId = Deno.env.get("NOTION_CLIENT_ID")?.trim();
  const clientSecret = Deno.env.get("NOTION_CLIENT_SECRET")?.trim();
  const redirectUri = Deno.env.get("NOTION_REDIRECT_URI")?.trim();
  if (!clientId || !clientSecret || !redirectUri) return null;
  try {
    const redirect = new URL(redirectUri);
    if ((redirect.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(redirect.hostname)) || redirect.username || redirect.password || redirect.hash) return null;
  } catch {
    return null;
  }
  return { clientId, clientSecret, redirectUri };
}

