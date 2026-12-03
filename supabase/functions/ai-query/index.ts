import {
  authorizeUser,
  getCorsHeaders,
  getProviderConfig,
  isUuid,
  jsonResponse,
  optionsResponse,
  readJsonBody,
  streamResponse,
} from "../_shared/ai.ts";
import { buildBoundedQuestionContext, eventFrame, parseSseDataFrame, type AIContextRecord } from "../_shared/ai-core.ts";

type MessageRow = { id: string; body: string; project_sequence: number; created_at: string };
type TaskRow = { id: string; title: string; description: string | null; status: string; priority: string; deadline: string | null; created_at: string };
type DecisionRow = { id: string; title: string; rationale: string; created_at: string };

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { code: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { code: "FORBIDDEN" }, 403);

  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { code: "UNAUTHENTICATED" }, 401);
  const input = await readJsonBody(request);
  if (!input || !isUuid(input.project_id) || typeof input.question !== "string") {
    return jsonResponse(request, { code: "INVALID_REQUEST" }, 400);
  }
  const question = input.question.trim();
  if (!question || question.length > 4000 || new TextEncoder().encode(question).byteLength > 8000) {
    return jsonResponse(request, { code: "INVALID_REQUEST" }, 400);
  }
  const provider = getProviderConfig();
  if (!provider) return jsonResponse(request, { code: "AI_NOT_CONFIGURED" }, 503);

  const { client } = authorized;
  const projectResult = await client.from("projects").select("id, workspace_id, status")
    .eq("id", input.project_id).maybeSingle();
  if (projectResult.error) return jsonResponse(request, { code: "PROJECT_LOOKUP_FAILED" }, 500);
  const project = projectResult.data as { id: string; workspace_id: string; status: string } | null;
  if (!project) return jsonResponse(request, { code: "PROJECT_ACCESS_DENIED" }, 403);
  if (project.status !== "active") return jsonResponse(request, { code: "PROJECT_READ_ONLY" }, 409);

  const workspaceResult = await client.from("workspaces").select("assistant_disabled")
    .eq("id", project.workspace_id).maybeSingle();
  if (workspaceResult.error) return jsonResponse(request, { code: "WORKSPACE_LOOKUP_FAILED" }, 500);
  if (!workspaceResult.data) return jsonResponse(request, { code: "PROJECT_ACCESS_DENIED" }, 403);
  if ((workspaceResult.data as { assistant_disabled: boolean }).assistant_disabled) {
    return jsonResponse(request, { code: "AI_DISABLED" }, 403);
  }

  const rateResult = await client.rpc("consume_ai_rate_limit", { p_project_id: project.id });
  if (rateResult.error) return jsonResponse(request, { code: "AI_RATE_CHECK_FAILED" }, 500);
  if (rateResult.data !== true) return jsonResponse(request, { code: "AI_RATE_LIMITED" }, 429);

  const [messagesResult, tasksResult, decisionsResult] = await Promise.all([
    client.from("messages").select("id, body, project_sequence, created_at")
      .eq("project_id", project.id).is("deleted_at", null).order("project_sequence", { ascending: false }).limit(50),
    client.from("tasks").select("id, title, description, status, priority, deadline, created_at")
      .eq("project_id", project.id).is("deleted_at", null).order("updated_at", { ascending: false }).limit(50),
    client.from("decisions").select("id, title, rationale, created_at")
      .eq("project_id", project.id).is("deleted_at", null).order("created_at", { ascending: false }).limit(50),
  ]);
  if (messagesResult.error || tasksResult.error || decisionsResult.error) {
    return jsonResponse(request, { code: "PROJECT_CONTEXT_UNAVAILABLE" }, 500);
  }

  const records: AIContextRecord[] = [
    ...((messagesResult.data ?? []) as MessageRow[]).map((row) => ({
      id: row.id,
      type: "message" as const,
      title: `Message ${row.project_sequence}`,
      excerpt: row.body.slice(0, 2_000),
      created_at: row.created_at,
    })),
    ...((tasksResult.data ?? []) as TaskRow[]).map((row) => ({
      id: row.id,
      type: "task" as const,
      title: row.title,
      excerpt: [row.description, `Status: ${row.status}`, `Priority: ${row.priority}`, row.deadline ? `Deadline: ${row.deadline}` : ""].filter(Boolean).join("\n").slice(0, 2_000),
      created_at: row.created_at,
    })),
    ...((decisionsResult.data ?? []) as DecisionRow[]).map((row) => ({
      id: row.id,
      type: "decision" as const,
      title: row.title,
      excerpt: row.rationale.slice(0, 2_000),
      created_at: row.created_at,
    })),
  ];
  const context = buildBoundedQuestionContext(question, records, provider.maxInputBytes);

  let providerResponse: Response;
  try {
    providerResponse = await fetch(provider.endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${provider.apiKey}`, "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({
        model: provider.model,
        stream: true,
        max_tokens: provider.maxOutputTokens,
        messages: [
          { role: "system", content: context.systemPrompt },
          { role: "user", content: context.prompt },
        ],
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return jsonResponse(request, { code: "AI_TEMPORARILY_UNAVAILABLE" }, 502);
  }
  if (!providerResponse.ok || !providerResponse.body) {
    return jsonResponse(request, { code: "AI_TEMPORARILY_UNAVAILABLE" }, 502);
  }
  if (!providerResponse.headers.get("content-type")?.toLocaleLowerCase().includes("text/event-stream")) {
    await providerResponse.body.cancel();
    return jsonResponse(request, { code: "AI_TEMPORARILY_UNAVAILABLE" }, 502);
  }

  const sources = context.records.slice(0, 12).map(({ id, type, title, excerpt }) => ({
    id,
    type,
    title,
    excerpt: excerpt.slice(0, 1_000),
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
          if (data === "[DONE]") {
            finished = true;
            continue;
          }
          let parsed: { choices?: Array<{ delta?: { content?: unknown } }> };
          try {
            parsed = JSON.parse(data) as typeof parsed;
          } catch {
            continue;
          }
          const content = parsed.choices?.[0]?.delta?.content;
          if (typeof content !== "string" || content.length === 0) continue;
          const remaining = maxOutputBytes - sentBytes;
          if (remaining <= 0) {
            finished = true;
            continue;
          }
          const bytes = encoder.encode(content);
          const delta = bytes.byteLength <= remaining ? content : new TextDecoder().decode(bytes.slice(0, remaining));
          if (delta) {
            sentBytes += encoder.encode(delta).byteLength;
            emit("token", { delta });
          }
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
          for (const frame of frames) {
            handleFrame(frame);
            if (finished) break;
          }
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
    cancel() {
      void upstreamReader?.cancel().catch(() => undefined);
    },
  });
  return streamResponse(request, output);
});
