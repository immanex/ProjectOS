import { getCorsHeaders, jsonResponse, optionsResponse, readJsonBody, isUuid } from "../_shared/ai.ts";
import { authorizeWorkspaceMember, getNotionContext } from "../_shared/notion-auth.ts";

async function revokeToken(accessToken: string) {
  const clientId = Deno.env.get("NOTION_CLIENT_ID")?.trim();
  const clientSecret = Deno.env.get("NOTION_CLIENT_SECRET")?.trim();
  if (!clientId || !clientSecret) return false;
  try {
    const response = await fetch("https://api.notion.com/v1/oauth/revoke", {
      method: "POST",
      signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
        "Content-Type": "application/json",
        "Notion-Version": "2026-12-01",
      },
      body: JSON.stringify({ token: accessToken }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 4_000);
  if (!body || !isUuid(body.workspaceId) || !isUuid(body.connectionId)) return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  const authorized = await authorizeWorkspaceMember(request, body.workspaceId);
  if (!authorized) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const { data: connection, error: connectionError } = await authorized.client.from("integration_connections")
    .select("id, provider, status, owner_user_id, connection_scope")
    .eq("id", body.connectionId)
    .eq("workspace_id", body.workspaceId)
    .maybeSingle();
  if (connectionError || !connection || connection.provider !== "notion") return jsonResponse(request, { error: "CONNECTION_NOT_FOUND" }, 404);
  if ((connection.connection_scope === "personal" && connection.owner_user_id !== authorized.user.id)
      || (connection.connection_scope === "shared" && !["owner", "admin"].includes(authorized.role))) {
    return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  }

  let remoteRevoked = false;
  if (connection.status === "connected") {
    try {
      const context = await getNotionContext(request, body.workspaceId, body.connectionId, undefined, false);
      if (context) remoteRevoked = await revokeToken(context.tokens.access_token);
    } catch {
      // The local connection is still removed even if credential decryption or remote revocation fails.
    }
  }
  const { error } = await authorized.client.rpc("disconnect_notion_connection", { p_connection_id: body.connectionId });
  if (error) return jsonResponse(request, { error: "DISCONNECT_FAILED" }, 500);
  return jsonResponse(request, { disconnected: true, remoteRevoked });
});
