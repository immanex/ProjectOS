import { authorizeUser, getCorsHeaders, getProviderConfig, getServiceClient, isUuid, jsonResponse, optionsResponse, readJsonBody, streamResponse } from "../_shared/ai.ts";
import { buildBoundedQuestionContext, citedContextRecords, eventFrame, parseSseDataFrame, type AIContextRecord } from "../_shared/ai-core.ts";
import { buildAIProviderRequest } from "../_shared/ai-provider.ts";
import {
  databaseIndexIsComplete,
  databaseTitle,
  formatKnowledgeGroups,
  needsKnowledgeChunkSearch,
  planStructuredKnowledgeQuestion,
  selectAuthorizedKnowledgeDatabases,
  structuredRowsForContext,
  type AuthorizedKnowledgeDatabase,
  type KnowledgeGroup,
  type StructuredKnowledgeRow,
} from "../_shared/knowledge-intelligence.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { googleCalendarRequest } from "../_shared/google-calendar.ts";

type MessageRow = { id: string; project_id: string; body: string; project_sequence: number; created_at: string };
type TaskRow = { id: string; project_id: string; title: string; description: string | null; status: string; priority: string; deadline: string | null; created_at: string };
type DecisionRow = { id: string; project_id: string; title: string; rationale: string; created_at: string };
type KnowledgeChunkRow = { id: string; document_id: string; content: string; created_at: string; relevance: number };
type RankedKnowledgeChunk = KnowledgeChunkRow & { retrieval_score: number };
type KnowledgeReferenceRow = { chunk_id: string; title: string; canonical_url: string | null; locator: string | null };
type ConversationTurn = { role: "user" | "assistant"; content: string };
type WhatsAppMessageRow = { id: string; import_id: string; chat_title: string; sender: string; body: string; sent_at: string; relevance: number };
type CalendarResourceRow = { id: string; connection_id: string; provider_resource_id: string; display_name: string; status: string };
type NativeTaskReportRow = { id: string; project_id: string; title: string; status: string;
  priority: string; deadline: string | null; assignee_id: string | null };

function nativeTaskQuestion(question: string) {
  return /\b(tasks?|to[- ]?dos?|action items?|priorit(?:y|ies|iz(?:e|ation))|focus|next steps?|project status|project progress)\b/iu.test(question);
}

async function loadNativeTaskReport(
  client: SupabaseClient, workspaceId: string, projectId: string | null,
  projectIds: string[], projectNames: Map<string, string>, question: string,
  maxInputBytes: number,
): Promise<AIContextRecord[]> {
  if (!projectIds.length || !nativeTaskQuestion(question)) return [];
  const asksTodo = /\b(?:not\s+(?:yet\s+)?started|unstarted|to[- ]?do)\b/iu.test(question);
  const asksProgress = /\b(?:in\s+progress|underway)\b/iu.test(question);
  const asksCompleted = /\b(?:completed|done|finished)\b/iu.test(question)
    && !/\b(?:not\s+done|not\s+completed|unfinished)\b/iu.test(question);
  const asksOpen = /\b(?:open|pending|unfinished|outstanding|remaining|incomplete|not\s+done|not\s+completed)\b/iu.test(question);
  const priority = question.match(/\b(high|medium|low)\s*[- ]?priority\b|\bpriority\s+(?:is\s+)?(high|medium|low)\b/iu);
  let query = client.from("tasks")
    .select("id, project_id, title, status, priority, deadline, assignee_id", { count: "exact" })
    .eq("workspace_id", workspaceId).in("project_id", projectIds).is("deleted_at", null)
    .order("created_at", { ascending: false }).range(0, 199);
  if (asksTodo) query = query.eq("status", "todo");
  else if (asksProgress) query = query.eq("status", "in_progress");
  else if (asksOpen && !asksCompleted) query = query.neq("status", "completed");
  else if (asksCompleted) query = query.eq("status", "completed");
  if (priority) query = query.eq("priority", (priority[1] || priority[2]).toLowerCase());
  const { data, error, count } = await query;
  if (error || count === null) throw new Error("NATIVE_TASK_REPORT_UNAVAILABLE");
  const rows = (data ?? []) as NativeTaskReportRow[];
  const assigneeIds = [...new Set(rows.map((row) => row.assignee_id).filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  if (assigneeIds.length) {
    const profiles = await client.from("profiles").select("id, display_name").in("id", assigneeIds);
    if (!profiles.error) for (const profile of profiles.data ?? []) names.set(profile.id, profile.display_name);
  }
  const filter = asksTodo ? "not started" : asksProgress ? "in progress"
    : asksOpen && !asksCompleted ? "unfinished" : asksCompleted ? "completed" : "all";
  const limit = Math.min(10_000, Math.max(1_800, Math.floor(maxInputBytes * 0.45)));
  const lines = [
    `Exact matching task count visible to this user: ${count}.`,
    `Filter: ${filter}${priority ? `; priority ${(priority[1] || priority[2]).toLowerCase()}` : ""}.`,
  ];
  let shown = 0;
  for (const row of rows) {
    const line = `${projectNames.get(row.project_id) ?? "Project"} · ${row.title} — Status: ${row.status}; Priority: ${row.priority}${row.deadline ? `; Due: ${row.deadline}` : ""}${row.assignee_id ? `; Assignee: ${names.get(row.assignee_id) ?? "name unavailable"}` : ""}`;
    if (lines.join("\n").length + line.length + 200 > limit) break;
    lines.push(line);
    shown++;
  }
  lines.splice(2, 0, shown === count
    ? "This is the complete matching native task list."
    : `The following list is partial (${shown} of ${count}); do not present it as all tasks.`);
  return [{ id: projectId ?? workspaceId, type: "knowledge",
    title: `${projectId ? projectNames.get(projectId) ?? "Project" : "Workspace"} · native task report`,
    excerpt: lines.join("\n"), created_at: new Date().toISOString(),
    locator: "authorized native task records", retrieval_score: 1_500 }];
}

function calendarQuestion(question: string) {
  return /\b(calendar|meeting|schedule|appointment|availability|free.?busy|upcoming|tomorrow|next week|this week)\b/iu.test(question);
}

async function calendarEventUuid(calendarId: string, eventId: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${calendarId}:${eventId}`)));
  digest[6] = (digest[6] & 0x0f) | 0x40;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function loadCalendarRecords(
  client: SupabaseClient, workspaceId: string, projectId: string | null, question: string,
): Promise<AIContextRecord[]> {
  if (!calendarQuestion(question)) return [];
  const { data: resourceIds, error: idsError } = await client.rpc("ai_knowledge_resource_ids", {
    p_workspace_id: workspaceId, p_project_id: projectId,
  });
  if (idsError || !Array.isArray(resourceIds)) throw new Error("CALENDAR_SCOPE_UNAVAILABLE");
  if (resourceIds.length === 0) return [];
  const resources: CalendarResourceRow[] = [];
  for (let start = 0; start < resourceIds.length; start += 100) {
    const { data, error } = await client.from("integration_resources")
      .select("id, connection_id, provider_resource_id, display_name, status")
      .in("id", resourceIds.slice(start, start + 100))
      .eq("resource_kind", "google_calendar").eq("status", "available")
      .limit(21);
    if (error) throw new Error("CALENDAR_SCOPE_UNAVAILABLE");
    resources.push(...(data ?? []) as CalendarResourceRow[]);
    if (resources.length > 20) throw new Error("CALENDAR_SCOPE_TOO_LARGE");
  }
  if (resources.length > 20) throw new Error("CALENDAR_SCOPE_TOO_LARGE");
  const now = new Date();
  const from = new Date(now.getTime() - 86_400_000).toISOString();
  const to = new Date(now.getTime() + 30 * 86_400_000).toISOString();
  const records: AIContextRecord[] = [];
  for (const calendar of resources) {
    const events: Array<Record<string, unknown>> = [];
    let nextPage: string | null = null;
    do {
      const query = new URLSearchParams({
        timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime", maxResults: "100",
      });
      if (nextPage) query.set("pageToken", nextPage);
      const response = await googleCalendarRequest(calendar.connection_id, workspaceId,
        `/calendars/${encodeURIComponent(calendar.provider_resource_id)}/events?${query}`);
      if (!Array.isArray(response.items)) throw new Error("CALENDAR_EVENTS_INVALID");
      events.push(...response.items as Array<Record<string, unknown>>);
      nextPage = typeof response.nextPageToken === "string" ? response.nextPageToken : null;
      if (events.length > 100 || records.length + events.length > 100) throw new Error("CALENDAR_SCOPE_TOO_LARGE");
    } while (nextPage);
    records.push({
      id: calendar.id, type: "knowledge", title: `${calendar.display_name} · upcoming calendar report`,
      excerpt: `Complete event count for ${from} through ${to}: ${events.length}. This is a live Google Calendar read.`,
      created_at: now.toISOString(), locator: "live calendar report", retrieval_score: 3,
    });
    for (const event of events) {
      const id = typeof event.id === "string" ? event.id : null;
      if (!id || event.status === "cancelled") continue;
      const start = event.start as Record<string, unknown> | undefined;
      const end = event.end as Record<string, unknown> | undefined;
      const eventStart = typeof start?.dateTime === "string" ? start.dateTime
        : typeof start?.date === "string" ? start.date : now.toISOString();
      const eventEnd = typeof end?.dateTime === "string" ? end.dateTime
        : typeof end?.date === "string" ? end.date : "unknown";
      const attendees = Array.isArray(event.attendees) ? (event.attendees as Array<Record<string, unknown>>)
        .slice(0, 20).map((person) => typeof person.displayName === "string" ? person.displayName
          : typeof person.email === "string" ? person.email : "").filter(Boolean).join(", ") : "";
      records.push({
        id: await calendarEventUuid(calendar.id, id), type: "knowledge",
        title: `${calendar.display_name} · ${typeof event.summary === "string" ? event.summary.slice(0, 200) : "Busy"}`,
        excerpt: [
          `Start: ${eventStart}`, `End: ${eventEnd}`,
          typeof event.location === "string" ? `Location: ${event.location}` : "",
          attendees ? `Attendees: ${attendees}` : "",
          typeof event.description === "string" ? event.description.slice(0, 1200) : "",
        ].filter(Boolean).join("\n"),
        created_at: eventStart,
        url: typeof event.htmlLink === "string" && event.htmlLink.startsWith("https://") ? event.htmlLink : null,
        locator: "live Google Calendar event",
        retrieval_score: 2,
      });
    }
  }
  return records;
}

class StructuredKnowledgeError extends Error {
  constructor(readonly code: string, readonly status: number, readonly databaseName?: string) {
    super(code);
  }
}

async function loadStructuredKnowledgeRecords(
  client: SupabaseClient,
  workspaceId: string,
  projectId: string | null,
  question: string,
  conversation: ConversationTurn[],
  maxInputBytes: number,
): Promise<AIContextRecord[]> {
  const plan = planStructuredKnowledgeQuestion(question);
  if (!plan.needed) return [];
  const { data: catalogData, error: catalogError } = await client.rpc("list_authorized_knowledge_databases", {
    p_workspace_id: workspaceId,
    p_project_id: projectId,
  });
  if (catalogError || !Array.isArray(catalogData)) throw new StructuredKnowledgeError("STRUCTURED_QUERY_UNAVAILABLE", 503);
  const catalog = catalogData as AuthorizedKnowledgeDatabase[];
  if (!catalog.length) return [];

  const databases = selectAuthorizedKnowledgeDatabases(
    plan, catalog, question, conversation.filter((turn) => turn.role === "user").map((turn) => turn.content),
  );
  if (databases.length === 0) {
    if (plan.taskQuestion || plan.countOnly || /\b(database|table|rows?)\b/iu.test(question)) {
      throw new StructuredKnowledgeError("DATABASE_SELECTION_REQUIRED", 422);
    }
    return [];
  }
  if (databases.length > 3) throw new StructuredKnowledgeError("DATABASE_SELECTION_REQUIRED", 422);

  const results: AIContextRecord[] = [];
  for (const database of databases) {
    const authorizedRows = Number(database.authorized_rows);
    const visibleRows = Number(database.indexed_rows);
    const structuredRows = Number(database.structured_rows);
    if (!Number.isSafeInteger(authorizedRows) || !Number.isSafeInteger(visibleRows)
        || !Number.isSafeInteger(structuredRows) || authorizedRows < 0
        || visibleRows < 0 || structuredRows < 0 || structuredRows > visibleRows
        || visibleRows > authorizedRows) {
      throw new StructuredKnowledgeError("STRUCTURED_QUERY_UNAVAILABLE", 503);
    }
    if (!databaseIndexIsComplete(database)) {
      throw new StructuredKnowledgeError("STRUCTURED_INDEX_INCOMPLETE", 409, database.display_name);
    }

    const queryArgs = {
      p_workspace_id: workspaceId,
      p_project_id: projectId,
      p_connection_id: database.connection_id,
      p_data_source_id: database.data_source_id,
      p_filter_kind: plan.filterKind,
      p_filter_values: plan.filterValues,
      p_priority_values: plan.priorityValues,
      p_filter_date: plan.filterDate,
    };
    const maxRows = plan.countOnly ? 1 : 200;
    const rows: StructuredKnowledgeRow[] = [];
    let totalCount = 0;
    let datasetUpdatedAt: string | null = null;
    for (let offset = 0; offset < maxRows; offset += 100) {
      const { data, error } = await client.rpc("query_authorized_knowledge_rows", {
        ...queryArgs, p_limit: Math.min(100, maxRows - offset), p_offset: offset,
      });
      if (error || !Array.isArray(data)) throw new StructuredKnowledgeError("STRUCTURED_QUERY_UNAVAILABLE", 503);
      const batch = data as StructuredKnowledgeRow[];
      if (!batch.length) break;
      const batchCount = Number(batch[0].total_count);
      const batchUpdatedAt = batch[0].dataset_updated_at;
      if (!Number.isSafeInteger(batchCount) || batchCount < 0 || typeof batchUpdatedAt !== "string"
          || (datasetUpdatedAt !== null && (datasetUpdatedAt !== batchUpdatedAt || totalCount !== batchCount))) {
        throw new StructuredKnowledgeError("STRUCTURED_INDEX_CHANGED", 409);
      }
      totalCount = batchCount;
      datasetUpdatedAt = batchUpdatedAt;
      rows.push(...batch);
      if (plan.countOnly || rows.length >= totalCount) break;
    }

    let statusGroups: KnowledgeGroup[] = [];
    let priorityGroups: KnowledgeGroup[] = [];
    if ((plan.report || plan.taskQuestion) && plan.filterKind === "all" && plan.priorityValues.length === 0) {
      const [statusResult, priorityResult] = await Promise.all([
        client.rpc("aggregate_authorized_knowledge_rows", {
          p_workspace_id: workspaceId, p_project_id: projectId,
          p_connection_id: database.connection_id, p_data_source_id: database.data_source_id,
          p_group_kind: "status",
        }),
        client.rpc("aggregate_authorized_knowledge_rows", {
          p_workspace_id: workspaceId, p_project_id: projectId,
          p_connection_id: database.connection_id, p_data_source_id: database.data_source_id,
          p_group_kind: "priority",
        }),
      ]);
      if (statusResult.error || priorityResult.error) throw new StructuredKnowledgeError("STRUCTURED_QUERY_UNAVAILABLE", 503);
      statusGroups = (statusResult.data ?? []) as KnowledgeGroup[];
      priorityGroups = (priorityResult.data ?? []) as KnowledgeGroup[];
      if (statusGroups.reduce((sum, group) => sum + Number(group.row_count), 0) !== visibleRows
          || priorityGroups.reduce((sum, group) => sum + Number(group.row_count), 0) !== visibleRows) {
        throw new StructuredKnowledgeError("STRUCTURED_INDEX_CHANGED", 409);
      }
    }
    const safeName = databaseTitle(database.display_name).slice(0, 300);
    const formatted = structuredRowsForContext(rows, Math.min(14_000, Math.max(2_000, Math.floor(maxInputBytes * 0.5))));
    const complete = !plan.countOnly && rows.length === totalCount && formatted.complete;
    const lines = [
      `Database: ${safeName}`,
      `Exact matching row count in the authorized index: ${totalCount}.`,
      plan.filterKind === "all" ? `Total indexed rows you may read in this database: ${visibleRows}.` : "",
      `Filter: ${plan.filterKind}${plan.filterValues.length ? ` = ${plan.filterValues.join(", ")}` : ""}${plan.priorityValues.length ? `; priority = ${plan.priorityValues.join(", ")}` : ""}${plan.filterDate ? `; date = ${plan.filterDate}` : ""}.`,
      statusGroups.length ? `Complete status counts for authorized indexed rows: ${formatKnowledgeGroups(statusGroups)}.` : "",
      priorityGroups.length ? `Complete priority counts for authorized indexed rows: ${formatKnowledgeGroups(priorityGroups)}.` : "",
      plan.countOnly ? "One example row may be shown below; the exact count above covers all matches." :
        complete ? "The following is the complete matching row list:" :
          `The following is a partial row list (${formatted.lines.length} of ${totalCount}); do not present it as a complete list:`,
      ...formatted.lines,
    ].filter(Boolean);
    results.push({
      id: database.source_resource_id,
      type: "knowledge",
      title: `${safeName} · structured report`,
      excerpt: lines.join("\n").slice(0, 19_000),
      created_at: datasetUpdatedAt ?? new Date().toISOString(),
      url: database.canonical_url,
      locator: "authorized indexed database rows",
      retrieval_score: 1_000,
    });
    for (const row of rows.slice(0, 10)) {
      if (row.resource_id === database.source_resource_id) continue;
      results.push({
        id: row.resource_id,
        type: "knowledge",
        title: row.title.slice(0, 300),
        excerpt: row.structured_properties.slice(0, 18)
          .map((field) => `${field.name}: ${field.value}`).join("\n").slice(0, 2_000),
        created_at: row.indexed_at,
        url: row.canonical_url,
        locator: `row in ${safeName}`.slice(0, 300),
        retrieval_score: 900,
      });
    }
  }
  return results;
}

function knowledgeSearchPlans(question: string) {
  const plans = [{ query: question, weight: 0.5 }];
  const asksAboutTasks = /\b(?:tasks?|action items?)\b/iu.test(question);
  const asksForUnfinished = /\b(?:open|unfinished|incomplete|outstanding|remaining|left|still|pending|to[- ]?do|not done|not completed|not\s+(?:yet\s+)?(?:started|begun)|unstarted|has(?:n't| not) started)\b/iu.test(question);
  const asksForProjectWorkReport = /\b(?:focus|priorit(?:y|ies|ize|ise|ization)|next steps?|summari[sz](?:e|y)|report|project health|progress)\b/iu.test(question);
  const priority = question.match(/\b(high|medium|low)\s*[- ]?priority\b|\bpriority\s+(?:is\s+)?(high|medium|low)\b/iu);
  if (asksAboutTasks || asksForProjectWorkReport) {
    // Notion task rows are indexed as page content. Their structured fields
    // ("Status", "Priority") are stable retrieval terms even when the source
    // database name is absent from an older page revision.
    plans.push({ query: "status", weight: 3 }, { query: "priority", weight: 3 });
  }
  if (asksAboutTasks && asksForUnfinished) {
    ["in progress", "not started", "to do", "todo", "in review", "pending", "open", "blocked"]
      .forEach((query) => plans.push({ query, weight: 4 }));
  } else if (asksAboutTasks) {
    plans.push({ query: "task", weight: 1 });
  }
  if (asksAboutTasks && priority) {
    const value = (priority[1] || priority[2]).toLocaleLowerCase();
    plans.push({ query: value, weight: 5 }, { query: "priority", weight: 3 });
  }
  return plans.filter((plan, index) => plans.findIndex((candidate) => candidate.query.toLocaleLowerCase() === plan.query.toLocaleLowerCase()) === index);
}

function parseConversation(value: unknown): ConversationTurn[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 8) return null;
  const conversation: ConversationTurn[] = [];
  let bytes = 0;
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const turn = entry as Record<string, unknown>;
    if ((turn.role !== "user" && turn.role !== "assistant") || typeof turn.content !== "string"
        || turn.content.trim().length === 0 || turn.content.length > 1_200) return null;
    bytes += new TextEncoder().encode(turn.content).byteLength;
    if (bytes > 8_000) return null;
    conversation.push({ role: turn.role, content: turn.content.trim() });
  }
  return conversation;
}

async function loadKnowledgeRecords(
  client: SupabaseClient,
  workspaceId: string,
  projectId: string | null,
  question: string,
  conversation: ConversationTurn[],
): Promise<AIContextRecord[]> {
  const retrievalQuestion = [...conversation.filter((turn) => turn.role === "user").map((turn) => turn.content), question].join("\n");
  const plans = knowledgeSearchPlans(retrievalQuestion);
  const searchResults = await Promise.all(plans.map(async (plan) => ({
    plan,
    result: await client.rpc("search_knowledge_chunks", {
      p_workspace_id: workspaceId,
      p_project_id: projectId,
      p_query: plan.query,
      p_limit: 30,
    }),
  })));
  if (searchResults.some(({ result }) => result.error)) throw new Error("KNOWLEDGE_CONTEXT_UNAVAILABLE");

  const chunksById = new Map<string, RankedKnowledgeChunk>();
  for (const { plan, result } of searchResults) {
    for (const row of (result.data ?? []) as KnowledgeChunkRow[]) {
      const retrievalScore = plan.weight + Math.max(0, Number(row.relevance) || 0);
      const current = chunksById.get(row.id);
      if (!current || retrievalScore > current.retrieval_score) {
        chunksById.set(row.id, { ...row, retrieval_score: retrievalScore });
      }
    }
  }
  const chunks = [...chunksById.values()].sort((a, b) => b.retrieval_score - a.retrieval_score || b.created_at.localeCompare(a.created_at)).slice(0, 120);
  if (chunks.length === 0) return [];

  const chunkIds = chunks.map((row) => row.id);
  const documentIds = [...new Set(chunks.map((row) => row.document_id))];
  const [documentsResult, referencesResult] = await Promise.all([
    client.from("knowledge_documents").select("id, title, canonical_url, indexed_at").in("id", documentIds),
    client.from("knowledge_source_references").select("chunk_id, title, canonical_url, locator").in("chunk_id", chunkIds),
  ]);
  if (documentsResult.error || referencesResult.error) throw new Error("KNOWLEDGE_CITATIONS_UNAVAILABLE");
  const documents = new Map((documentsResult.data ?? []).map((row) => [row.id, row]));
  const references = new Map<string, KnowledgeReferenceRow>((referencesResult.data ?? []).map((row) => [row.chunk_id, row]));
  const byDocument = new Map<string, { chunks: Array<{ chunk: RankedKnowledgeChunk; reference: KnowledgeReferenceRow }>; retrieval_score: number }>();
  for (const chunk of chunks) {
    const document = documents.get(chunk.document_id);
    const reference = references.get(chunk.id);
    if (!document || !reference) continue;
    const group = byDocument.get(chunk.document_id) ?? { chunks: [], retrieval_score: 0 };
    if (group.chunks.length < 6) group.chunks.push({ chunk, reference });
    group.retrieval_score = Math.max(group.retrieval_score, chunk.retrieval_score);
    byDocument.set(chunk.document_id, group);
  }

  return [...byDocument.entries()].flatMap(([documentId, group]) => {
    const document = documents.get(documentId);
    if (!document || group.chunks.length === 0) return [];
    const primaryReference = group.chunks[0].reference;
    const locators = [...new Set(group.chunks.map(({ reference }) => reference.locator).filter((locator): locator is string => Boolean(locator)))];
    return [{
      id: group.chunks[0].chunk.id,
      type: "knowledge" as const,
      title: String(primaryReference.title || document.title).slice(0, 300),
      excerpt: group.chunks.map(({ chunk }) => chunk.content).join("\n").slice(0, 2_000),
      created_at: document.indexed_at,
      url: primaryReference.canonical_url || document.canonical_url,
      locator: locators.length ? locators.slice(0, 3).join(", ").slice(0, 300) : null,
      retrieval_score: group.retrieval_score,
    }];
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "POST") return jsonResponse(request, { code: "METHOD_NOT_ALLOWED" }, 405);
  if (!getCorsHeaders(request).allowed) return jsonResponse(request, { code: "FORBIDDEN" }, 403);

  const authorized = await authorizeUser(request);
  if (!authorized) return jsonResponse(request, { code: "UNAUTHENTICATED" }, 401);
  const input = await readJsonBody(request, 24_000);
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
  let conversation = parseConversation(input.conversation);
  if (!conversation) return jsonResponse(request, { code: "INVALID_REQUEST" }, 400);
  const conversationId = input.conversation_id;
  if (conversationId !== undefined && !isUuid(conversationId)) {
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

  let memoryRevision: number | null = null;
  if (typeof conversationId === "string") {
    const [threadResult, revisionResult] = await Promise.all([
      client.from("assistant_conversations").select("id, workspace_id, project_id")
        .eq("id", conversationId).maybeSingle(),
      client.rpc("current_assistant_memory_revision", { p_workspace_id: workspaceId }),
    ]);
    const thread = threadResult.data;
    if (threadResult.error || !thread || thread.workspace_id !== workspaceId
        || thread.project_id !== projectId) {
      return jsonResponse(request, { code: "CONVERSATION_ACCESS_DENIED" }, 403);
    }
    if (revisionResult.error || !Number.isSafeInteger(Number(revisionResult.data))) {
      return jsonResponse(request, { code: "CONVERSATION_UNAVAILABLE" }, 503);
    }
    memoryRevision = Number(revisionResult.data);
    const turnsResult = await client.from("assistant_turns")
      .select("question, answer").eq("conversation_id", conversationId)
      .order("created_at", { ascending: false }).limit(4);
    if (turnsResult.error) return jsonResponse(request, { code: "CONVERSATION_UNAVAILABLE" }, 503);
    conversation = (turnsResult.data ?? []).reverse().flatMap((turn) => [
      { role: "user" as const, content: turn.question.slice(0, 1_200) },
      { role: "assistant" as const, content: turn.answer.slice(0, 1_200) },
    ]);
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
    const projectsResult = await client.from("projects").select("id, name", { count: "exact" })
      .eq("workspace_id", workspaceId).eq("status", "active")
      .order("created_at", { ascending: false }).limit(100);
    if (projectsResult.error || projectsResult.count === null) {
      return jsonResponse(request, { code: "WORKSPACE_CONTEXT_UNAVAILABLE" }, 500);
    }
    if (projectsResult.count > 100) {
      return jsonResponse(request, { code: "WORKSPACE_PROJECT_SCOPE_TOO_LARGE" }, 422);
    }
    const projectRows = (projectsResult.data ?? []) as { id: string; name: string }[];
    projectIds = projectRows.map((row) => row.id);
    projectNameById = new Map(projectRows.map((row) => [row.id, row.name]));
  }

  const records: AIContextRecord[] = [];
  try {
    records.push(...await loadNativeTaskReport(
      client, workspaceId, projectId, projectIds, projectNameById, question, provider.maxInputBytes,
    ));
  } catch { return jsonResponse(request, { code: "NATIVE_TASK_REPORT_UNAVAILABLE" }, 503); }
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
  const chatResult = await client.rpc("search_whatsapp_messages", {
    p_workspace_id: workspaceId,
    p_project_id: projectId,
    p_query: question,
    p_limit: 20,
  });
  if (chatResult.error) return jsonResponse(request, { code: "KNOWLEDGE_CONTEXT_UNAVAILABLE" }, 500);
  records.push(...((chatResult.data ?? []) as WhatsAppMessageRow[]).map((row) => ({
    id: row.id,
    type: "knowledge" as const,
    title: `WhatsApp export · ${row.chat_title}`,
    excerpt: `${row.sender} · ${new Date(row.sent_at).toISOString()}\n${row.body.slice(0, 1_800)}`,
    created_at: row.sent_at,
    locator: "imported chat message",
    retrieval_score: row.relevance,
  })));
  try { records.push(...await loadCalendarRecords(client, workspaceId, projectId, question)); }
  catch { return jsonResponse(request, { code: "CALENDAR_CONTEXT_UNAVAILABLE" }, 503); }
  try {
    const structuredRecords = await loadStructuredKnowledgeRecords(
      client, workspaceId, projectId, question, conversation, provider.maxInputBytes,
    );
    records.push(...structuredRecords);
    if (needsKnowledgeChunkSearch(planStructuredKnowledgeQuestion(question), structuredRecords.length > 0)) {
      records.push(...await loadKnowledgeRecords(client, workspaceId, projectId, question, conversation));
    }
  } catch (error) {
    if (error instanceof StructuredKnowledgeError) {
      return jsonResponse(request, { code: error.code, databaseName: error.databaseName }, error.status);
    }
    return jsonResponse(request, { code: "KNOWLEDGE_CONTEXT_UNAVAILABLE" }, 500);
  }

  const context = buildBoundedQuestionContext(question, records, provider.maxInputBytes, conversation);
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

  const encoder = new TextEncoder();
  const maxOutputBytes = provider.maxOutputTokens * 4;
  let upstreamReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const output = new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = "";
      let sentBytes = 0;
      let answer = "";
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
          if (delta) { sentBytes += encoder.encode(delta).byteLength; answer += delta; emit("token", { delta }); }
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
        const sources = citedContextRecords(answer, context.records)
          .map(({ id, type, title, excerpt, citation_id, url, locator }) => ({
            id, type, title: title.slice(0, 200),
            excerpt: locator === "authorized indexed database rows"
              ? excerpt.split("\n").slice(0, 4).join("\n").slice(0, 500)
              : excerpt.slice(0, 1_000),
            citation_id, url: url ?? null, locator: locator ?? null,
          }));
        if (typeof conversationId === "string" && answer.trim() && memoryRevision !== null) {
          const revisionResult = await client.rpc("current_assistant_memory_revision", { p_workspace_id: workspaceId });
          if (revisionResult.error || Number(revisionResult.data) !== memoryRevision) {
            emit("memory_error", { code: "MEMORY_ACCESS_CHANGED" });
          } else {
            const { error: saveError } = await getServiceClient().from("assistant_turns").insert({
              conversation_id: conversationId,
              question,
              answer: answer.slice(0, 20_000),
              sources,
              permission_revision: memoryRevision,
            });
            if (saveError) emit("memory_error", { code: "MEMORY_SAVE_FAILED" });
          }
        }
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
