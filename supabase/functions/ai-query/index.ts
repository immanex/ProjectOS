import { authorizeUser, getCorsHeaders, getProviderConfig, isUuid, jsonResponse, optionsResponse, readJsonBody, streamResponse } from "../_shared/ai.ts";
import { buildBoundedQuestionContext, eventFrame, parseSseDataFrame, type AIContextRecord } from "../_shared/ai-core.ts";
import { buildAIProviderRequest } from "../_shared/ai-provider.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";

type MessageRow = { id: string; project_id: string; body: string; project_sequence: number; created_at: string };
type TaskRow = { id: string; project_id: string; title: string; description: string | null; status: string; priority: string; deadline: string | null; created_at: string };
type DecisionRow = { id: string; project_id: string; title: string; rationale: string; created_at: string };
type KnowledgeChunkRow = { id: string; document_id: string; content: string; created_at: string };

async function loadKnowledgeRecords(client: SupabaseClient, workspaceId: string, projectId: string | null, question: string): Promise<AIContextRecord[]> {
  const { data: chunkData, error: chunkError } = await client.rpc("search_knowledge_chunks", {
    p_workspace_id: workspaceId,
    p_project_id: projectId,
    p_query: question,
    p_limit: 30,
  });
  if (chunkError) throw new Error("KNOWLEDGE_CONTEXT_UNAVAILABLE");
  const chunks = (chunkData ?? []) as KnowledgeChunkRow[];
  if (chunks.length === 0) return [];

  const chunkIds = chunks.map((row) => row.id);
  const documentIds = [...new Set(chunks.map((row) => row.document_id))];
  const [documentsResult, referencesResult] = await Promise.all([
    client.from("knowledge_documents").select("id, title, canonical_url, indexed_at").in("id", documentIds),
    client.from("knowledge_source_references").select("chunk_id, title, canonical_url, locator").in("chunk_id", chunkIds),
  ]);
  if (documentsResult.error || referencesResult.error) throw new Error("KNOWLEDGE_CITATIONS_UNAVAILABLE");
  const documents = new Map((documentsResult.data ?? []).map((row) => [row.id, row]));
  const references = new Map((referencesResult.data ?? []).map((row) => [row.chunk_id, row]));
  return chunks.flatMap((chunk) => {
    const document = documents.get(chunk.document_id);
    const reference = references.get(chunk.id);
    if (!document || !reference) return [];
    return [{
      id: chunk.id,
      type: "knowledge" as const,
      title: String(reference.title || document.title).slice(0, 300),
      excerpt: chunk.content.slice(0, 2_000),
      created_at: document.indexed_at,
      url: reference.canonical_url || document.canonical_url,
      locator: reference.locator,
    }];
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { code: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { code: "FORBIDDEN" }, 403);

  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { code: "UNAUTHENTICATED" }, 401);
  const input = await readJsonBody(request);
  const hasProjectId = Boolean(input && "project_id" in input);
  const hasWorkspaceId = Boolean(input && "workspace_id" in input);
  if (!input || hasProjectId === hasWorkspaceId
      || hasProjectId && !isUuid(input.project_id)
      || hasWorkspaceId && !isUuid(input.workspace_id)
      || typeof input.question !== "string") {
    return jsonResponse(request, { code: "INVALID_REQUEST" }, 400);
  }
  const question = input.question.trim();
  if (!question || question.length > 4_000 || new TextEncoder().encode(question).byteLength > 8_000) {
    return jsonResponse(request, { code: "INVALID_REQUEST" }, 400);
  }
  const provider = getProviderConfig();
  if (!provider) return jsonResponse(request, { code: "AI_NOT_CONFIGURED" }, 503);

  const { client } = authorized;
  let workspaceId: string;
  let projectId: string | null = null;
  let projectNameById = new Map<string, string>();
  if (hasProjectId) {
    const projectResult = await client.from("projects").select("id, workspace_id, status, name")
      .eq("id", input.project_id as string).maybeSingle();
    if (projectResult.error) return jsonResponse(request, { code: "PROJECT_LOOKUP_FAILED" }, 500);
    const project = projectResult.data as { id: string; workspace_id: string; status: string; name: string } | null;
    if (!project) return jsonResponse(request, { code: "PROJECT_ACCESS_DENIED" }, 403);
    if (project.status !== "active") return jsonResponse(request, { code: "PROJECT_READ_ONLY" }, 409);
    workspaceId = project.workspace_id;
    projectId = project.id;
    projectNameById.set(project.id, project.name);
  } else {
    workspaceId = input.workspace_id as string;
    const workspaceResult = await client.from("workspaces").select("id, assistant_disabled")
      .eq("id", workspaceId).maybeSingle();
    if (workspaceResult.error) return jsonResponse(request, { code: "WORKSPACE_LOOKUP_FAILED" }, 500);
    if (!workspaceResult.data) return jsonResponse(request, { code: "WORKSPACE_ACCESS_DENIED" }, 403);
  }

  const workspaceResult = await client.from("workspaces").select("assistant_disabled")
    .eq("id", workspaceId).maybeSingle();
  if (workspaceResult.error) return jsonResponse(request, { code: "WORKSPACE_LOOKUP_FAILED" }, 500);
  if (!workspaceResult.data) return jsonResponse(request, { code: "WORKSPACE_ACCESS_DENIED" }, 403);
  if ((workspaceResult.data as { assistant_disabled: boolean }).assistant_disabled) {
    return jsonResponse(request, { code: "AI_DISABLED" }, 403);
  }

  const rateResult = projectId
    ? await client.rpc("consume_ai_rate_limit", { p_project_id: projectId })
    : await client.rpc("consume_ai_workspace_rate_limit", { p_workspace_id: workspaceId });
  if (rateResult.error) return jsonResponse(request, { code: "AI_RATE_CHECK_FAILED" }, 500);
  if (rateResult.data !== true) return jsonResponse(request, { code: "AI_RATE_LIMITED" }, 429);

  let projectIds: string[];
  if (projectId) {
    projectIds = [projectId];
  } else {
    const projectsResult = await client.from("projects").select("id, name")
      .eq("workspace_id", workspaceId).eq("status", "active")
      .order("created_at", { ascending: false }).limit(100);
    if (projectsResult.error) return jsonResponse(request, { code: "WORKSPACE_CONTEXT_UNAVAILABLE" }, 500);
    const projectRows = (projectsResult.data ?? []) as { id: string; name: string }[];
    projectIds = projectRows.map((row) => row.id);
    projectNameById = new Map(projectRows.map((row) => [row.id, row.name]));
  }

  const records: AIContextRecord[] = [];
  if (projectIds.length > 0) {
    const [messagesResult, tasksResult, decisionsResult] = await Promise.all([
      client.from("messages").select("id, project_id, body, project_sequence, created_at")
        .in("project_id", projectIds).is("deleted_at", null).order("created_at", { ascending: false }).limit(50),
      client.from("tasks").select("id, project_id, title, description, status, priority, deadline, created_at")
        .eq("workspace_id", workspaceId).in("project_id", projectIds).is("deleted_at", null)
        .order("updated_at", { ascending: false }).limit(50),
      client.from("decisions").select("id, project_id, title, rationale, created_at")
        .in("project_id", projectIds).is("deleted_at", null).order("created_at", { ascending: false }).limit(50),
    ]);
    if (messagesResult.error || tasksResult.error || decisionsResult.error) {
      return jsonResponse(request, { code: projectId ? "PROJECT_CONTEXT_UNAVAILABLE" : "WORKSPACE_CONTEXT_UNAVAILABLE" }, 500);
    }
    records.push(
      ...((messagesResult.data ?? []) as MessageRow[]).map((row) => ({
        id: row.id,
        type: "message" as const,
        title: `${projectNameById.get(row.project_id) ? `${projectNameById.get(row.project_id)} · ` : ""}Message ${row.project_sequence}`,
        excerpt: row.body.slice(0, 2_000),
        created_at: row.created_at,
      })),
      ...((tasksResult.data ?? []) as TaskRow[]).map((row) => ({
        id: row.id,
        type: "task" as const,
        title: `${projectNameById.get(row.project_id) ? `${projectNameById.get(row.project_id)} · ` : ""}${row.title}`,
        excerpt: [row.description, `Status: ${row.status}`, `Priority: ${row.priority}`, row.deadline ? `Deadline: ${row.deadline}` : ""].filter(Boolean).join("\n").slice(0, 2_000),
        created_at: row.created_at,
      })),
      ...((decisionsResult.data ?? []) as DecisionRow[]).map((row) => ({
        id: row.id,
        type: "decision" as const,
        title: `${projectNameById.get(row.project_id) ? `${projectNameById.get(row.project_id)} · ` : ""}${row.title}`,
        excerpt: row.rationale.slice(0, 2_000),
        created_at: row.created_at,
      })),
    );
  }
  try {
    records.push(...await loadKnowledgeRecords(client, workspaceId, projectId, question));
  } catch {
    return jsonResponse(request, { code: "KNOWLEDGE_CONTEXT_UNAVAILABLE" }, 500);
  }

  const context = buildBoundedQuestionContext(question, records, provider.maxInputBytes);
  let providerResponse: Response;
  try {
    const providerRequest = buildAIProviderRequest(provider, [
      { role: "system", content: context.systemPrompt },
      { role: "user", content: context.prompt },
    ], { stream: true });
    providerResponse = await fetch(provider.endpoint, {
      method: "POST",
      ...providerRequest,
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return jsonResponse(request, { code: "AI_TEMPORARILY_UNAVAILABLE" }, 502);
  }
  if (!providerResponse.ok || !providerResponse.body) return jsonResponse(request, { code: "AI_TEMPORARILY_UNAVAILABLE" }, 502);
  if (!providerResponse.headers.get("content-type")?.toLocaleLowerCase().includes("text/event-stream")) {
    await providerResponse.body.cancel();
    return jsonResponse(request, { code: "AI_TEMPORARILY_UNAVAILABLE" }, 502);
  }

  const sources = context.records.map(({ id, type, title, excerpt, citation_id, url, locator }) => ({
    id,
    type,
    title: title.slice(0, 200),
    excerpt: excerpt.slice(0, 1_000),
    citation_id,
    url: url ?? null,
    locator: locator ?? null,
  }));
  const encoder = new TextEncoder();
  const maxOutputBytes = provider.maxOutputTokens * 4;
  let upstreamReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const output = new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = "";
      let sentBytes = 0;
      let finished = false;
      const decoder = new TextDecoder();
      const emit = (event: string, value: unknown) => controller.enqueue(encoder.encode(eventFrame(event, value)));
      const handleFrame = (frame: string) => {
        const dataLines = parseSseDataFrame(frame);
        for (const data of dataLines) {
          if (data === "[DONE]") { finished = true; continue; }
          let parsed: { choices?: Array<{ delta?: { content?: unknown } }> };
          try { parsed = JSON.parse(data) as typeof parsed; } catch { continue; }
          const content = parsed.choices?.[0]?.delta?.content;
          if (typeof content !== "string" || content.length === 0) continue;
          const remaining = maxOutputBytes - sentBytes;
          if (remaining <= 0) { finished = true; continue; }
          const bytes = encoder.encode(content);
          const delta = bytes.byteLength <= remaining ? content : new TextDecoder().decode(bytes.slice(0, remaining));
          if (delta) { sentBytes += encoder.encode(delta).byteLength; emit("token", { delta }); }
          if (bytes.byteLength > remaining) finished = true;
        }
      };

      try {
        const reader = providerResponse.body!.getReader();
        upstreamReader = reader;
        while (!finished) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/u);
          buffer = frames.pop() ?? "";
          for (const frame of frames) { handleFrame(frame); if (finished) break; }
        }
        if (buffer && !finished) handleFrame(buffer);
        if (finished) await reader.cancel().catch(() => undefined);
        emit("sources", { sources });
        emit("done", {});
        controller.close();
      } catch {
        await upstreamReader?.cancel().catch(() => undefined);
        emit("error", { code: "AI_TEMPORARILY_UNAVAILABLE" });
        controller.close();
      }
    },
    cancel() { void upstreamReader?.cancel().catch(() => undefined); },
  });
  return streamResponse(request, output);
});
