import { authorizeUser, getCorsHeaders, getServiceClient, isUuid, jsonResponse, optionsResponse, readJsonBody } from "../_shared/ai.ts";
import { authorizeGoogleConnection, GoogleGmailError, googleGmailRequest, revokeGoogleGmailConnection } from "../_shared/google-gmail.ts";

type Header = { name?: string; value?: string };
type Part = { mimeType?: string; body?: { data?: string; attachmentId?: string }; parts?: Part[] };
type Message = { id?: string; internalDate?: string; payload?: Part & { headers?: Header[] }; snippet?: string };
type Thread = { id?: string; messages?: Message[]; snippet?: string };

function header(message: Message, name: string) {
  return message.payload?.headers?.find((item) => item.name?.toLowerCase() === name)?.value?.slice(0, 500) ?? "";
}
function decodeBody(encoded: string) {
  if (encoded.length > 200_000) throw new GoogleGmailError("GMAIL_MESSAGE_TOO_LARGE", 413);
  const raw = atob(encoded.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - encoded.length % 4) % 4));
  return new TextDecoder().decode(Uint8Array.from(raw, (character) => character.charCodeAt(0)));
}
function cleanText(value: string) {
  return value.replace(/\s+/gu, " ").trim().slice(0, 60_000);
}
function htmlText(value: string) {
  return cleanText(value.replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, " ")
    .replace(/<br\s*\/?\s*>|<\/p\s*>|<\/div\s*>/giu, "\n")
    .replace(/<[^>]*>/gu, " ")
    .replace(/&nbsp;|&#160;/giu, " ").replace(/&amp;/giu, "&")
    .replace(/&lt;/giu, "<").replace(/&gt;/giu, ">")
    .replace(/&quot;/giu, '"').replace(/&#39;/giu, "'"));
}
async function messageText(connectionId: string, workspaceId: string, message: Message) {
  const plain: string[] = [];
  const html: string[] = [];
  let traversed = 0;
  async function visit(part: Part, depth: number): Promise<void> {
    if (depth > 8 || ++traversed > 50) throw new GoogleGmailError("GMAIL_MESSAGE_TOO_COMPLEX", 413);
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) await visit(child, depth + 1);
    }
    if (part.mimeType !== "text/plain" && part.mimeType !== "text/html") return;
    let encoded = part.body?.data;
    if (!encoded && typeof part.body?.attachmentId === "string" && message.id) {
      const response = await googleGmailRequest(connectionId, workspaceId,
        `/users/me/messages/${encodeURIComponent(message.id)}/attachments/${encodeURIComponent(part.body.attachmentId)}`);
      encoded = typeof response.data === "string" ? response.data : undefined;
    }
    if (encoded) {
      const decoded = decodeBody(encoded);
      if (part.mimeType === "text/plain") plain.push(cleanText(decoded));
      else html.push(htmlText(decoded));
    }
  }
  if (message.payload) await visit(message.payload, 0);
  return (plain.length ? plain : html).filter(Boolean).join("\n").slice(0, 60_000)
    || cleanText(message.snippet ?? "");
}
async function getThread(connectionId: string, workspaceId: string, threadId: string) {
  const value = await googleGmailRequest(connectionId, workspaceId,
    `/users/me/threads/${encodeURIComponent(threadId)}?format=full`);
  if (value.id !== threadId || !Array.isArray(value.messages) || value.messages.length > 100) {
    throw new GoogleGmailError("GMAIL_THREAD_INCOMPLETE", 502);
  }
  return value as Thread;
}
function threadTitle(thread: Thread) {
  const subject = thread.messages?.map((message) => header(message, "subject")).find(Boolean);
  return (subject || "Email conversation").slice(0, 300);
}
async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function chunksFromMessages(messages: Array<{ id: string; content: string }>) {
  const chunks: Array<{ ordinal: number; content: string; block_id: string; locator: string }> = [];
  for (const message of messages) {
    for (let offset = 0; offset < message.content.length; offset += 5000) {
      chunks.push({ ordinal: chunks.length, content: message.content.slice(offset, offset + 5000),
        block_id: message.id, locator: `Email message ${message.id}` });
      if (chunks.length > 250) throw new GoogleGmailError("GMAIL_THREAD_TOO_LARGE", 413);
    }
  }
  return chunks;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { error: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  const body = await readJsonBody(request, 6_000);
  if (!body || !isUuid(body.workspaceId) || !isUuid(body.connectionId) || typeof body.operation !== "string") {
    return jsonResponse(request, { error: "INVALID_REQUEST" }, 400);
  }
  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { error: "UNAUTHENTICATED" }, 401);
  const { client, user } = authorized;
  const connection = await authorizeGoogleConnection(client, user.id, body.workspaceId, body.connectionId);
  if (!connection) return jsonResponse(request, { error: "GMAIL_CONNECTION_ACCESS_DENIED" }, 403);
  const workspaceId = body.workspaceId as string;
  try {
    if (body.operation === "disconnect") {
      const remoteRevoked = await revokeGoogleGmailConnection(connection.id, workspaceId);
      const { error } = await client.rpc("disconnect_google_gmail_connection", { p_connection_id: connection.id });
      if (error) return jsonResponse(request, { error: "GMAIL_DISCONNECT_FAILED" }, 500);
      return jsonResponse(request, { disconnected: true, remoteRevoked });
    }
    if (body.operation === "search_threads") {
      if (typeof body.query !== "string" || body.query.trim().length < 2 || body.query.length > 200
          || body.pageToken !== undefined && (typeof body.pageToken !== "string" || body.pageToken.length > 1000)) {
        return jsonResponse(request, { error: "INVALID_SEARCH" }, 400);
      }
      const query = new URLSearchParams({ q: body.query.trim(), maxResults: "20" });
      if (body.pageToken) query.set("pageToken", body.pageToken);
      const response = await googleGmailRequest(connection.id, workspaceId, `/users/me/threads?${query}`);
      if (response.threads !== undefined && !Array.isArray(response.threads)) {
        throw new GoogleGmailError("GMAIL_SEARCH_INVALID", 502);
      }
      const ids = (response.threads as Array<{ id?: string }> | undefined ?? [])
        .map((item) => item.id).filter((id): id is string => typeof id === "string" && /^[A-Za-z0-9]+$/u.test(id));
      const threads = await Promise.all(ids.map(async (id) => {
        const thread = await getThread(connection.id, workspaceId, id);
        return { id, title: threadTitle(thread), snippet: cleanText(thread.snippet ?? "").slice(0, 300),
          messageCount: thread.messages?.length ?? 0 };
      }));
      return jsonResponse(request, { threads,
        nextPageToken: typeof response.nextPageToken === "string" ? response.nextPageToken : null });
    }
    if (body.operation !== "index_thread" || typeof body.threadId !== "string"
        || !/^[A-Za-z0-9]{1,100}$/u.test(body.threadId)) {
      return jsonResponse(request, { error: "UNKNOWN_OPERATION" }, 400);
    }
    const thread = await getThread(connection.id, workspaceId, body.threadId);
    if (!thread.messages?.length) return jsonResponse(request, { error: "GMAIL_THREAD_EMPTY" }, 422);
    const title = threadTitle(thread);
    const canonicalUrl = `https://mail.google.com/mail/u/0/#all/${body.threadId}`;
    const content: Array<{ id: string; content: string }> = [];
    for (const message of thread.messages) {
      if (!message.id) throw new GoogleGmailError("GMAIL_MESSAGE_INVALID", 502);
      const text = await messageText(connection.id, workspaceId, message);
      const fields = [header(message, "date"), header(message, "from"), header(message, "to"),
        header(message, "subject"), text];
      content.push({ id: message.id, content: fields.join("\n").trim() });
    }
    const chunks = chunksFromMessages(content);
    const hash = await sha256(JSON.stringify(content));
    const { data: registered, error: registrationError } = await client.rpc("register_integration_resources", {
      p_connection_id: connection.id, p_resources: [{ resource_kind: "gmail_thread",
        provider_resource_id: body.threadId, container_resource_id: null,
        display_name: title, canonical_url: canonicalUrl, schema_snapshot: { message_count: content.length } }],
    });
    const resourceId = Array.isArray(registered) ? registered[0]?.id : null;
    if (registrationError || !isUuid(resourceId)) throw new GoogleGmailError("GMAIL_RESOURCE_STORE_FAILED", 500);
    if (registered[0]?.status !== "available") {
      const { error: restoreError } = await client.rpc("restore_integration_resource", {
        p_resource_id: resourceId,
      });
      if (restoreError) throw new GoogleGmailError("GMAIL_RESOURCE_STORE_FAILED", 500);
    }
    const service = getServiceClient();
    const { data: job, error: jobError } = await service.rpc("begin_knowledge_ingestion", {
      p_actor_id: user.id, p_resource_id: resourceId,
    });
    if (jobError || !isUuid(job?.job_id) || job.already_running) {
      throw new GoogleGmailError("GMAIL_INDEX_BUSY", 409);
    }
    try {
      const { error: storeError } = await service.rpc("store_knowledge_document", {
        p_actor_id: user.id, p_job_id: job.job_id, p_resource_id: resourceId,
        p_provider_document_id: body.threadId, p_title: title,
        p_canonical_url: canonicalUrl, p_source_last_edited_at: null,
        p_content_hash: hash, p_chunks: chunks,
      });
      if (storeError) throw new Error("STORE_FAILED");
    } catch {
      await service.rpc("fail_knowledge_ingestion", {
        p_actor_id: user.id, p_job_id: job.job_id, p_safe_error_code: "gmail_store_failed",
      });
      throw new GoogleGmailError("GMAIL_INDEX_FAILED", 500);
    }
    return jsonResponse(request, { resourceId, title, indexedMessages: content.length });
  } catch (cause) {
    if (cause instanceof GoogleGmailError) return jsonResponse(request, { error: cause.code }, cause.status);
    return jsonResponse(request, { error: "GMAIL_UNAVAILABLE" }, 502);
  }
});
