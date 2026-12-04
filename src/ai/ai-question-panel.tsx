import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, LoaderCircle, RotateCcw, Sparkles } from "lucide-react";
import { z } from "zod";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";
import { AssistantMarkdown } from "./assistant-markdown";

type SourceReference = {
  id: string;
  type: "message" | "task" | "decision" | "knowledge";
  title: string;
  excerpt: string;
  citation_id: string;
  url: string | null;
  locator: string | null;
};
type ChatTurn = { question: string; answer: string; sources: SourceReference[] };
type CalendarPlan = {
  actionId: string;
  calendarName: string;
  input: { summary: string; description: string | null; location: string | null;
    start_iso: string; end_iso: string; attendees: string[]; reminders_minutes: number[];
    create_meet: boolean };
  busy: Array<{ start: string; end: string }>;
  rationale: string | null;
  status: "pending_confirmation" | "executing" | "succeeded" | "failed" | "reconciliation_required";
  eventUrl?: string | null;
  meetUrl?: string | null;
  meetLinkPending?: boolean;
};
type CalendarChoice = { id: string; name: string };
type NotionTaskPlan = { actionId: string; mappingName: string;
  input: { title: string; description: string; status: string; priority: string; deadline?: string };
  status: "pending_confirmation" | "executing" | "succeeded" | "failed" | "reconciliation_required";
  url?: string | null };
type NotionMappingChoice = { id: string; name: string };
type CalendarActionHistory = { id: string; input: { summary?: string; start_iso?: string };
  status: string; result: { event_url?: string | null } | null; safe_error_code: string | null;
  created_at: string };

function schedulingIntent(value: string) {
  return /^(?:please\s+|can you\s+|could you\s+|would you\s+|i want to\s+|i need to\s+)*\b(schedule|book|set up|arrange)\b.{0,120}\b(meeting|call|appointment)\b/iu.test(value.trim());
}
function notionTaskIntent(value: string) {
  return /^(?:please\s+|can you\s+|could you\s+|would you\s+|i want to\s+|i need to\s+)*\b(create|add|make)\b.{0,80}\b(task|action item)\b/iu.test(value.trim());
}
function combinedActionIntent(value: string) {
  return /\b(create|add|make)\b.{0,80}\b(tasks?|action items?)\b/iu.test(value)
    && /\b(schedule|book|set up|arrange)\b.{0,120}\b(meeting|call|appointment)\b/iu.test(value);
}

async function invokeJson(name: string, body: Record<string, unknown>) {
  const { data, error } = await getSupabaseClient().functions.invoke(name, { body });
  if (!error) return { status: 200, value: data as Record<string, unknown> };
  const response = (error as { context?: unknown }).context;
  if (response instanceof Response) {
    try { return { status: response.status, value: await response.clone().json() as Record<string, unknown> }; }
    catch { return { status: response.status, value: {} as Record<string, unknown> }; }
  }
  return { status: 502, value: {} as Record<string, unknown> };
}

const sourcesSchema = z.array(z.object({
  id: z.string().uuid(),
  type: z.enum(["message", "task", "decision", "knowledge"]),
  title: z.string().max(200),
  excerpt: z.string().max(1_000),
  citation_id: z.string().regex(/^S(?:[1-9]|1[0-2])$/u),
  url: z.string().url().nullable(),
  locator: z.string().max(300).nullable(),
})).max(12);

export type AIQueryScope = { project_id: string } | { workspace_id: string };

function functionError(status: number, body?: unknown) {
  const code = typeof body === "object" && body !== null && "code" in body && typeof body.code === "string"
    ? body.code
    : "";
  if (status === 401) return "Your session has expired. Sign in again before asking a question.";
  if (status === 429) return "This workspace has reached its AI request limit. Try again later.";
  if (status === 403 && code === "AI_DISABLED") return "The assistant is disabled for this workspace.";
  if (status === 403) return "You no longer have access to this workspace or project.";
  if (code === "STRUCTURED_INDEX_INCOMPLETE") return "Some authorized Notion database rows need reindexing before I can give a complete report. Open Integrations and run Set up database for AI again.";
  if (code === "STRUCTURED_INDEX_CHANGED") return "The Notion index changed while I was checking it. Please ask again.";
  if (code === "DATABASE_SELECTION_REQUIRED") return "Please name the Notion database you want me to report on, or ask inside a project with one relevant database.";
  if (code === "STRUCTURED_QUERY_UNAVAILABLE") return "Complete database reporting is unavailable. No exact count or complete list was generated.";
  if (status === 409) return "Archived projects are read-only. Restore the project before asking a question.";
  if (status === 503 && code === "AI_NOT_CONFIGURED") return "The AI provider is not configured for this environment.";
  if (code === "KNOWLEDGE_CONTEXT_UNAVAILABLE") return "Authorized Knowledge could not be retrieved. No answer was generated.";
  if (code === "CALENDAR_CONTEXT_UNAVAILABLE") return "Authorized Google Calendar events could not be retrieved completely. No answer was generated.";
  if (code === "NATIVE_TASK_REPORT_UNAVAILABLE") return "The complete native task count could not be checked. No task report was generated.";
  if (code === "WORKSPACE_PROJECT_SCOPE_TOO_LARGE") return "This workspace has more projects than one answer can check safely. Open a project and ask there.";
  return "The assistant is temporarily unavailable. No complete answer was generated.";
}

function Sources({ sources }: { sources: SourceReference[] }) {
  if (sources.length === 0) return null;
  return (
    <div className="mt-4 border-t border-[#33445f] pt-4">
      <p className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#9aaac5]">Sources</p>
      <ul className="space-y-2">
        {sources.map((source) => (
          <li className="rounded-lg bg-[#172338] p-3" key={source.id}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-[#303653] px-1.5 py-0.5 text-[10px] font-bold text-[#d5ccff]">[{source.citation_id}]</span>
              <p className="text-xs font-bold text-[#dce4f5]">
                {source.title}<span className="ml-1 font-normal capitalize text-[#9a8fff]">· {source.type}</span>
                {source.locator && <span className="ml-2 font-normal text-[#9aaac5]">{source.locator}</span>}
              </p>
              {source.url && <a className="ml-auto inline-flex items-center gap-1 text-[10px] font-bold text-[#b9adff]" href={source.url} rel="noreferrer" target="_blank">Open source <ExternalLink size={11} /></a>}
            </div>
            <p className="mt-2 text-xs leading-5 text-[#8999b2]">{source.excerpt}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChatTurnView({ turn, pending }: { turn: ChatTurn; pending: boolean }) {
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <div className="max-w-[90%] rounded-xl border border-[#4b4385] bg-[#28254c] px-4 py-3 text-sm text-[#eeeaff] sm:max-w-[80%]">
          <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-[#b9adff]">You</p>
          <p className="whitespace-pre-wrap">{turn.question}</p>
        </div>
      </div>
      <article className="rounded-xl border border-[#394e6c] bg-[#1b2940] p-5">
        <h3 className="flex items-center gap-2 text-sm font-bold text-[#dbe5ff]"><Sparkles className="text-[#b5aaff]" size={15} />ProjectOS</h3>
        {turn.answer
          ? <AssistantMarkdown text={turn.answer} />
          : pending
            ? <p className="mt-3 text-sm text-[#b7c5d8]" role="status"><LoaderCircle className="mr-2 inline animate-spin" size={14} />Retrieving authorized project context…</p>
            : <p className="mt-3 text-sm text-[#b7c5d8]">No answer was generated.</p>}
        <Sources sources={turn.sources} />
        {turn.answer && <p className="mt-4 text-[10px] text-[#71819a]">Claims cite sources checked for this answer.</p>}
      </article>
    </div>
  );
}

export function AIQuestionPanel({
  title,
  description,
  scope,
  disabledReason,
  suggestions,
}: {
  title: string;
  description: string;
  scope: AIQueryScope;
  disabledReason?: string;
  suggestions: string[];
}) {
  const { workspaceId } = useWorkspace();
  const queryClient = useQueryClient();
  const projectId = "project_id" in scope ? scope.project_id : null;
  const scopedWorkspaceId = "workspace_id" in scope ? scope.workspace_id : workspaceId;
  const [question, setQuestion] = useState("");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [activeTurn, setActiveTurn] = useState<ChatTurn | null>(null);
  const [errorText, setErrorText] = useState("");
  const [busy, setBusy] = useState(false);
  const [calendarPlan, setCalendarPlan] = useState<CalendarPlan | null>(null);
  const [calendarChoices, setCalendarChoices] = useState<CalendarChoice[]>([]);
  const [schedulingRequest, setSchedulingRequest] = useState("");
  const [notionPlan, setNotionPlan] = useState<NotionTaskPlan | null>(null);
  const [notionMappings, setNotionMappings] = useState<NotionMappingChoice[]>([]);
  const [notionRequest, setNotionRequest] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const requestController = useRef<AbortController | null>(null);
  const restoreGeneration = useRef(0);
  const permissionRevision = useRef<number | null>(null);
  const calendarHistoryQuery = useQuery({
    queryKey: ["calendar-action-history", scopedWorkspaceId, projectId], enabled: Boolean(scopedWorkspaceId),
    queryFn: async () => {
      const client = getSupabaseClient();
      let query = client.from("external_action_requests")
        .select("id, input, status, result, safe_error_code, created_at")
        .eq("workspace_id", scopedWorkspaceId!).eq("provider", "google_calendar")
        .order("created_at", { ascending: false }).limit(10);
      query = projectId ? query.eq("project_id", projectId) : query.is("project_id", null);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as CalendarActionHistory[];
    },
  });

  useEffect(() => () => requestController.current?.abort(), []);
  useEffect(() => {
    if (!scopedWorkspaceId) return;
    const generation = ++restoreGeneration.current;
    let cancelled = false;
    const restore = async () => {
      try {
        const client = getSupabaseClient();
        let query = client.from("assistant_conversations").select("id")
          .eq("workspace_id", scopedWorkspaceId)
          .order("created_at", { ascending: false }).limit(1);
        query = projectId ? query.eq("project_id", projectId) : query.is("project_id", null);
        const { data: conversations, error } = await query;
        if (error || !conversations?.[0]) return;
        const id = conversations[0].id;
        const turnsResult = await client.from("assistant_turns")
          .select("question, answer, sources").eq("conversation_id", id)
          .order("created_at", { ascending: false }).limit(30);
        if (turnsResult.error || cancelled || restoreGeneration.current !== generation) return;
        setConversationId(id);
        setHistory((turnsResult.data ?? []).reverse().map((turn) => ({
          question: turn.question,
          answer: turn.answer,
          sources: sourcesSchema.safeParse(turn.sources).data ?? [],
        })));
      } catch { /* The assistant remains usable if history cannot be restored. */ }
    };
    void restore();
    return () => { cancelled = true; };
  }, [scopedWorkspaceId, projectId]);

  useEffect(() => {
    if (!scopedWorkspaceId) return;
    let cancelled = false;
    permissionRevision.current = null;
    const checkRevision = async () => {
      const { data, error } = await getSupabaseClient().rpc("current_assistant_memory_revision", {
        p_workspace_id: scopedWorkspaceId,
      });
      if (cancelled || error || !Number.isSafeInteger(Number(data))) return;
      const revision = Number(data);
      if (permissionRevision.current !== null && permissionRevision.current !== revision) {
        requestController.current?.abort();
        restoreGeneration.current++;
        setHistory([]);
        setActiveTurn(null);
        setCalendarPlan(null);
        setCalendarChoices([]);
        setConversationId(null);
        setErrorText("Your access changed. This chat was cleared; start a new question to use current permissions.");
      }
      permissionRevision.current = revision;
    };
    const onVisible = () => { if (!document.hidden) void checkRevision(); };
    void checkRevision();
    const timer = window.setInterval(() => void checkRevision(), 15_000);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [scopedWorkspaceId]);

  async function prepareNotionTask(requestText: string, mappingId?: string) {
    if (!scopedWorkspaceId || !projectId) {
      throw new Error("Choose a project before creating a Notion task.");
    }
    const { status, value } = await invokeJson("notion-task-ai-plan", {
      workspaceId: scopedWorkspaceId, projectId, request: requestText,
      ...(mappingId ? { mappingId } : {}),
    });
    if (status === 409 && value.code === "TASK_MAPPING_SELECTION_REQUIRED"
        && Array.isArray(value.mappings)) {
      setNotionMappings(value.mappings as NotionMappingChoice[]);
      setNotionRequest(requestText);
      setActiveTurn({ question: requestText,
        answer: "Choose the connected Notion task database for this task. Nothing has been created.", sources: [] });
      return "choice";
    }
    if (status === 409 && value.code === "TASK_MAPPING_UNAVAILABLE") {
      throw new Error("Set up an optional project task mapping in Integrations before creating a Notion task.");
    }
    if (status >= 400) throw new Error(value.code === "ACTION_NOT_AUTHORIZED"
      ? "Only project administrators can create Notion tasks through this connection."
      : "I could not safely prepare the Notion task. Check the task mapping and try again.");
    if (typeof value.clarification === "string") {
      setNotionMappings([]);
      setActiveTurn({ question: requestText, answer: value.clarification, sources: [] });
      return "clarification";
    }
    if (typeof value.actionId !== "string" || typeof value.mappingName !== "string"
        || !value.input || typeof value.input !== "object") {
      throw new Error("The Notion task plan was incomplete. Please try again.");
    }
    setNotionMappings([]);
    setNotionPlan({ actionId: value.actionId, mappingName: value.mappingName,
      input: value.input as NotionTaskPlan["input"], status: "pending_confirmation" });
    setActiveTurn({ question: requestText,
      answer: "I prepared a Notion task for your review below. Nothing has been created yet.", sources: [] });
    return "planned";
  }

  async function prepareCombinedActions(requestText: string) {
    if (!projectId) throw new Error("Choose a project for a combined task and meeting request.");
    const { status, value } = await invokeJson("multi-action-plan", {
      projectId, request: requestText,
    });
    if (status >= 400 || !Array.isArray(value.steps)) {
      throw new Error("I could not safely separate this request into actions. Please specify each task and meeting separately.");
    }
    const steps = value.steps as Array<{ kind: string; request: string }>;
    const failures: string[] = [];
    const followUps: string[] = [];
    const notionStep = steps.find((step) => step.kind === "create_notion_task");
    const calendarStep = steps.find((step) => step.kind === "create_calendar_event");
    if (notionStep) {
      try {
        const result = await prepareNotionTask(notionStep.request);
        if (result !== "planned") followUps.push("Choose a Notion destination or clarify the task.");
      }
      catch (cause) { failures.push(`Notion task: ${cause instanceof Error ? cause.message : "planning failed"}`); }
    }
    if (calendarStep) {
      try {
        const result = await prepareCalendarAction(calendarStep.request);
        if (result !== "planned") followUps.push("Choose a calendar or clarify the meeting time.");
      }
      catch (cause) { failures.push(`Meeting: ${cause instanceof Error ? cause.message : "planning failed"}`); }
    }
    const unsupported = Array.isArray(value.unsupported)
      ? value.unsupported.filter((item): item is string => typeof item === "string") : [];
    setActiveTurn({ question: requestText, sources: [], answer: [
      "I separated the task and meeting requests. Review each prepared action below. Nothing has been executed yet.",
      followUps.length ? followUps.join(" ") : "",
      unsupported.length ? `Still unsupported in this request: ${unsupported.join("; ")}.` : "",
      failures.length ? `Could not prepare: ${failures.join("; ")}.` : "",
    ].filter(Boolean).join("\n\n") });
  }

  async function refreshNotionAction(actionId: string) {
    const { data } = await getSupabaseClient().from("integration_action_requests")
      .select("status, provider_page_url, safe_error_code").eq("id", actionId).maybeSingle();
    if (!data) {
      setNotionPlan((current) => current ? { ...current, status: "reconciliation_required" } : current);
      setErrorText("The Notion outcome is unclear. Check the action before creating another task.");
      return;
    }
    setNotionPlan((current) => current ? { ...current,
      status: data.status as NotionTaskPlan["status"], url: data.provider_page_url } : current);
    if (data.status === "reconciliation_required") {
      setErrorText("Notion may have received this task. Use Check Notion result before trying again.");
    } else if (data.status === "failed") {
      setErrorText(`Notion did not confirm this task${data.safe_error_code ? `: ${data.safe_error_code.replaceAll("_", " ")}` : "."}`);
    }
  }

  async function confirmNotionTask() {
    if (!notionPlan || !scopedWorkspaceId || !projectId || actionBusy) return;
    const actionId = notionPlan.actionId;
    setActionBusy(true); setErrorText("");
    try {
      const { status, value } = await invokeJson("notion-task-action", {
        action: "execute", workspaceId: scopedWorkspaceId, projectId, actionId,
      });
      if (status < 300 && value.status === "succeeded" && value.verified === true) {
        setNotionPlan((current) => current ? { ...current, status: "succeeded",
          url: typeof value.url === "string" ? value.url : null } : current);
        setActiveTurn((current) => current ? { ...current,
          answer: "Notion confirmed the task and ProjectOS verified its saved properties." } : current);
      } else await refreshNotionAction(actionId);
    } catch {
      await refreshNotionAction(actionId);
    } finally { setActionBusy(false); }
  }

  async function prepareCalendarAction(requestText: string, resourceId?: string) {
    if (!scopedWorkspaceId) throw new Error("Workspace unavailable.");
    const { status, value } = await invokeJson("calendar-action-plan", {
      workspaceId: scopedWorkspaceId,
      ...(projectId ? { projectId } : {}),
      ...(resourceId ? { resourceId } : {}),
      request: requestText,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    if (status === 409 && value.code === "CALENDAR_SELECTION_REQUIRED"
        && Array.isArray(value.calendars)) {
      setCalendarChoices(value.calendars as CalendarChoice[]);
      setSchedulingRequest(requestText);
      setActiveTurn({ question: requestText,
        answer: "Choose which connected calendar should receive this meeting. No event has been created.", sources: [] });
      return "choice";
    }
    if (status === 409 && value.code === "NO_WRITABLE_CALENDAR") {
      throw new Error("Connect Google Calendar, find its calendars, and choose a calendar you can edit before scheduling.");
    }
    if (status >= 400) {
      throw new Error(value.code === "AI_RATE_LIMITED" ? "The AI request limit has been reached. Try again later."
        : value.code === "CALENDAR_AVAILABILITY_UNAVAILABLE" ? "Google Calendar availability could not be checked. Please try again."
          : value.code === "AI_PLAN_INVALID" ? "I could not make a safe event plan. Please give a specific future date, time, and meeting purpose."
            : "The meeting could not be planned. Check Calendar access and try again.");
    }
    if (typeof value.clarification === "string") {
      setCalendarChoices([]);
      setActiveTurn({ question: requestText, answer: value.clarification, sources: [] });
      return "clarification";
    }
    if (typeof value.actionId !== "string" || typeof value.calendarName !== "string"
        || !value.input || typeof value.input !== "object") throw new Error("The event plan was incomplete. Please try again.");
    setCalendarChoices([]);
    setCalendarPlan({
      actionId: value.actionId, calendarName: value.calendarName,
      input: value.input as CalendarPlan["input"],
      busy: Array.isArray(value.busy) ? value.busy as CalendarPlan["busy"] : [],
      rationale: typeof value.rationale === "string" ? value.rationale : null,
      status: "pending_confirmation",
    });
    setActiveTurn({ question: requestText,
      answer: "I prepared a Google Calendar event for your review below. Nothing has been created yet.", sources: [] });
    return "planned";
  }

  async function refreshActionResult(actionId: string) {
    const { data } = await getSupabaseClient().from("external_action_requests")
      .select("status, result, safe_error_code").eq("id", actionId).maybeSingle();
    if (!data) {
      setCalendarPlan((current) => current ? { ...current, status: "reconciliation_required" } : current);
      setErrorText("The action outcome is unclear. Use Check outcome before making another meeting.");
      return;
    }
    const result = data.result as { event_url?: string | null; meet_url?: string | null } | null;
    const status = data.status as CalendarPlan["status"];
    setCalendarPlan((current) => current ? { ...current, status,
      eventUrl: result?.event_url ?? null, meetUrl: result?.meet_url ?? null } : current);
    void queryClient.invalidateQueries({ queryKey: ["calendar-action-history", scopedWorkspaceId, projectId] });
    if (status === "failed") setErrorText("Google Calendar rejected the event. No successful creation was recorded.");
    if (status === "reconciliation_required" || status === "executing") {
      setErrorText("The provider outcome needs verification. Use Check outcome before making another meeting.");
    }
  }

  async function confirmCalendarAction() {
    if (!calendarPlan || calendarPlan.status !== "pending_confirmation" || actionBusy) return;
    setActionBusy(true); setErrorText("");
    const actionId = calendarPlan.actionId;
    try {
      const { error } = await getSupabaseClient().rpc("confirm_calendar_event_action", { p_action_id: actionId });
      if (error) throw new Error("The plan expired or your access changed. Ask again to prepare a new event.");
      setCalendarPlan((current) => current ? { ...current, status: "executing" } : current);
      const { status, value } = await invokeJson("calendar-action-execute", { actionId, operation: "execute" });
      if (status < 300 && value.status === "succeeded") {
        setCalendarPlan((current) => current ? { ...current, status: "succeeded",
          eventUrl: typeof value.eventUrl === "string" ? value.eventUrl : null,
          meetUrl: typeof value.meetUrl === "string" ? value.meetUrl : null,
          meetLinkPending: value.meetLinkPending === true } : current);
        setActiveTurn((current) => current ? { ...current,
          answer: "Google Calendar confirmed the event. You can open the verified result below." } : current);
        void queryClient.invalidateQueries({ queryKey: ["calendar-action-history", scopedWorkspaceId, projectId] });
      } else await refreshActionResult(actionId);
    } catch (cause) {
      setErrorText(cause instanceof Error ? cause.message : "The event could not be confirmed.");
      await refreshActionResult(actionId);
    } finally { setActionBusy(false); }
  }

  async function reconcileCalendarAction() {
    if (!calendarPlan || actionBusy) return;
    setActionBusy(true); setErrorText("");
    const { status, value } = await invokeJson("calendar-action-execute", {
      actionId: calendarPlan.actionId, operation: "reconcile",
    });
    if (status < 300 && value.status === "succeeded") {
      setCalendarPlan((current) => current ? { ...current, status: "succeeded",
        eventUrl: typeof value.eventUrl === "string" ? value.eventUrl : null,
        meetUrl: typeof value.meetUrl === "string" ? value.meetUrl : null } : current);
      setActiveTurn((current) => current ? { ...current,
        answer: "Google Calendar confirmed the event. You can open the verified result below." } : current);
      void queryClient.invalidateQueries({ queryKey: ["calendar-action-history", scopedWorkspaceId, projectId] });
    } else {
      await refreshActionResult(calendarPlan.actionId);
    }
    setActionBusy(false);
  }

  async function askQuestion(suggested?: string) {
    const input = (suggested ?? question).trim();
    if (!input || input.length > 4_000 || disabledReason || busy) return;

    const completedHistory = activeTurn?.answer ? [...history, activeTurn] : history;
    setHistory(completedHistory);
    setActiveTurn({ question: input, answer: "", sources: [] });
    setQuestion("");
    setErrorText("");
    setCalendarPlan(null);
    setCalendarChoices([]);
    setNotionPlan(null);
    setNotionMappings([]);
    setBusy(true);
    const controller = new AbortController();
    requestController.current = controller;
    try {
      const client = getSupabaseClient();
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError || !sessionData.session?.access_token) throw new Error("UNAUTHENTICATED");
      if (!scopedWorkspaceId) throw new Error("WORKSPACE_UNAVAILABLE");
      if (combinedActionIntent(input)) {
        await prepareCombinedActions(input);
        return;
      }
      if (schedulingIntent(input)) {
        await prepareCalendarAction(input);
        return;
      }
      if (notionTaskIntent(input)) {
        await prepareNotionTask(input);
        return;
      }
      let currentConversationId = conversationId;
      if (!currentConversationId) {
        restoreGeneration.current++;
        const { data: created, error: createError } = await client.from("assistant_conversations")
          .insert({ workspace_id: scopedWorkspaceId, project_id: projectId, owner_user_id: sessionData.session.user.id })
          .select("id").single();
        if (createError || !created) throw new Error("Could not start a private chat. Please try again.");
        currentConversationId = created.id;
        setConversationId(created.id);
      }
      const response = await fetch(import.meta.env.VITE_SUPABASE_URL.replace(/\/$/u, "") + "/functions/v1/ai-query", {
        method: "POST",
        headers: {
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY,
          Authorization: "Bearer " + sessionData.session.access_token,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({ ...scope, question: input, conversation_id: currentConversationId }),
        signal: controller.signal,
      });
      if (!response.ok) {
        let body: unknown;
        try { body = await response.clone().json(); } catch { /* safe generic error */ }
        await response.body?.cancel();
        throw new Error(functionError(response.status, body));
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error("AI_STREAM_MISSING");
      const decoder = new TextDecoder();
      let buffer = "";
      let receivedText = false;
      let streamError = "";
      const handleFrame = (frame: string) => {
        const eventName = frame.split(/\r?\n/u).find((line) => line.startsWith("event:"))?.slice(6).trim();
        const dataLine = frame.split(/\r?\n/u).find((line) => line.startsWith("data:"))?.slice(5).trim();
        if (!eventName || !dataLine) return;
        let payload: unknown;
        try { payload = JSON.parse(dataLine); } catch { streamError = "The assistant returned an invalid response."; return; }
        if (eventName === "token" && typeof payload === "object" && payload !== null && "delta" in payload && typeof payload.delta === "string") {
          receivedText ||= payload.delta.length > 0;
          setActiveTurn((current) => current ? { ...current, answer: current.answer + payload.delta } : current);
        } else if (eventName === "sources" && typeof payload === "object" && payload !== null && "sources" in payload) {
          const parsed = sourcesSchema.safeParse(payload.sources);
          if (!parsed.success) { streamError = "The assistant returned invalid source references."; return; }
          setActiveTurn((current) => current ? { ...current, sources: parsed.data } : current);
        } else if (eventName === "error") {
          streamError = "The assistant is temporarily unavailable. No complete answer was generated.";
        } else if (eventName === "memory_error") {
          setErrorText("The answer was generated, but this chat turn could not be saved. Ask again if you need it in your history.");
        }
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/u);
        buffer = frames.pop() ?? "";
        for (const frame of frames) handleFrame(frame);
      }
      if (buffer) handleFrame(buffer);
      if (streamError) throw new Error(streamError);
      if (!receivedText) throw new Error("The assistant returned an empty answer.");
    } catch (error) {
      if (controller.signal.aborted) return;
      setActiveTurn(null);
      setErrorText(error instanceof Error && error.message !== "UNAUTHENTICATED"
        ? error.message
        : error instanceof Error ? "Your session has expired. Sign in again before asking a question." : "The assistant is temporarily unavailable.");
    } finally {
      if (requestController.current === controller) requestController.current = null;
      setBusy(false);
    }
  }

  const chatId = title.toLowerCase().replaceAll(" ", "-") + "-question";

  return (
    <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27344a] px-5 py-4">
        <div><h2 className="text-sm font-bold text-[#eff4ff]">{title}</h2><p className="mt-1 text-xs leading-5 text-[#8190a9]">{description}</p></div>
        {(history.length > 0 || activeTurn) && (
          <button
            className="inline-flex items-center gap-2 rounded-lg border border-[#35445c] px-3 py-2 text-xs font-semibold text-[#c5d0e3] hover:bg-[#202c41]"
            disabled={busy}
            onClick={() => {
              restoreGeneration.current++;
              setConversationId(null);
              setHistory([]);
              setActiveTurn(null);
              setErrorText("");
              setCalendarPlan(null);
              setCalendarChoices([]);
              setNotionPlan(null);
              setNotionMappings([]);
            }}
            type="button"
          ><RotateCcw size={13} />New chat</button>
        )}
      </header>
      <div className="p-5 sm:p-6">
        {disabledReason
          ? <div className="rounded-xl border border-[#55516d] bg-[#25243b] p-5"><p className="text-sm font-bold text-[#d8d2f4]">{disabledReason}</p></div>
          : <div className="rounded-xl border border-[#544b8b] bg-gradient-to-br from-[#28254c] to-[#18263f] p-5">
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#dad0ff]"><Sparkles size={16} />Ask ProjectOS</div>
            <form className="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); void askQuestion(); }}>
              <label className="sr-only" htmlFor={chatId}>Ask a question</label>
              <input className="min-w-0 flex-1 rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-sm text-[#e6edfc] placeholder:text-[#6f7d94]" id={chatId} maxLength={4_000} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask a follow-up or a project question" value={question} />
              <button className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#7868f9] px-4 py-3 text-sm font-bold text-white hover:bg-[#8c7bff] disabled:opacity-50" disabled={busy || !question.trim()} type="submit">{busy ? <LoaderCircle className="animate-spin" size={15} /> : <Sparkles size={15} />}{busy ? "Thinking…" : "Ask"}</button>
            </form>
            <p className="mt-3 text-[11px] leading-5 text-[#aab7cf]">Answers use authorized project records, Notion pages, selected Gmail conversations, imported chats, and connected calendars. Scheduling a meeting prepares an event for your confirmation.</p>
            <div className="mt-3 flex flex-wrap gap-2">{suggestions.map((prompt) => <button className="rounded-full border border-[#384561] bg-[#202a42] px-3 py-1.5 text-[10px] font-semibold text-[#c4cfff] hover:border-[#857cdb] disabled:opacity-50" disabled={busy} key={prompt} onClick={() => void askQuestion(prompt)} type="button">{prompt}</button>)}</div>
          </div>}
        {errorText && <p className="mt-4 rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-sm text-[#ffd0d8]" role="alert">{errorText}</p>}
        <div aria-live="polite" className="mt-5 space-y-5">
          {history.map((turn, index) => <ChatTurnView key={"history-" + index} pending={false} turn={turn} />)}
          {activeTurn && <ChatTurnView pending={busy} turn={activeTurn} />}
        </div>
        {notionMappings.length > 0 && (
          <div className="mt-4 rounded-xl border border-[#544b8b] bg-[#1e1d39] p-4">
            <h3 className="text-sm font-bold text-white">Choose a Notion task database</h3>
            <div className="mt-3 flex flex-wrap gap-2">{notionMappings.map((mapping) => (
              <button className="rounded-lg border border-[#665aa5] px-3 py-2 text-xs font-semibold text-[#e1dbff] disabled:opacity-50"
                disabled={busy} key={mapping.id} onClick={() => {
                  setBusy(true);
                  void prepareNotionTask(notionRequest, mapping.id)
                    .catch((cause: unknown) => setErrorText(cause instanceof Error ? cause.message : "The task could not be planned."))
                    .finally(() => setBusy(false));
                }} type="button">{mapping.name}</button>
            ))}</div>
          </div>
        )}
        {notionPlan && (
          <div className="mt-4 rounded-xl border border-[#544b8b] bg-[#1e1d39] p-4">
            <h3 className="text-sm font-bold text-white">{notionPlan.status === "succeeded" ? "Task created in Notion" : "Review Notion task"}</h3>
            <p className="mt-2 text-sm font-semibold text-[#e9e5ff]">{notionPlan.input.title}</p>
            <p className="mt-1 text-xs text-[#c1bce1]">{notionPlan.mappingName} · {notionPlan.input.status.replaceAll("_", " ")} · {notionPlan.input.priority} priority{notionPlan.input.deadline ? ` · Due ${notionPlan.input.deadline}` : ""}</p>
            {notionPlan.input.description && <p className="mt-2 whitespace-pre-wrap text-xs text-[#b8b4d7]">{notionPlan.input.description}</p>}
            {notionPlan.status === "pending_confirmation" && <div className="mt-4 flex gap-2">
              <button className="rounded-lg bg-[#7868f9] px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50"
                disabled={actionBusy} onClick={() => void confirmNotionTask()} type="button">{actionBusy ? "Creating…" : "Confirm and create task"}</button>
              <button className="rounded-lg border border-[#544b8b] px-4 py-2.5 text-xs text-[#d9d1ff]"
                onClick={() => setNotionPlan(null)} type="button">Cancel</button>
            </div>}
            {notionPlan.status === "reconciliation_required" && <button className="mt-4 rounded-lg border border-[#665aa5] px-4 py-2.5 text-xs font-bold text-[#e1dbff] disabled:opacity-50"
              disabled={actionBusy} onClick={() => void confirmNotionTask()} type="button">Check Notion result</button>}
            {notionPlan.status === "succeeded" && notionPlan.url && <a className="mt-3 block text-xs font-bold text-[#c6bfff] underline"
              href={notionPlan.url} rel="noreferrer" target="_blank">Open verified Notion task</a>}
          </div>
        )}
        {calendarChoices.length > 0 && <div className="mt-4 rounded-xl border border-[#544b8b] bg-[#1e1d39] p-4"><p className="text-sm font-bold text-white">Choose a calendar</p><div className="mt-3 flex flex-wrap gap-2">{calendarChoices.map((choice) => <button className="rounded-lg border border-[#665aa5] px-3 py-2 text-xs font-semibold text-[#e1dbff] disabled:opacity-50" disabled={busy} key={choice.id} onClick={() => { setBusy(true); void prepareCalendarAction(schedulingRequest, choice.id).catch((cause: unknown) => setErrorText(cause instanceof Error ? cause.message : "The event could not be planned.")).finally(() => setBusy(false)); }} type="button">{choice.name}</button>)}</div></div>}
        {calendarPlan && <div className="mt-4 rounded-xl border border-[#544b8b] bg-[#1e1d39] p-4"><h3 className="text-sm font-bold text-white">{calendarPlan.status === "succeeded" ? "Event created" : "Review calendar event"}</h3><p className="mt-2 text-sm font-semibold text-[#e9e5ff]">{calendarPlan.input.summary}</p><p className="mt-1 text-xs text-[#c1bce1]">{calendarPlan.calendarName} · {new Date(calendarPlan.input.start_iso).toLocaleString()} – {new Date(calendarPlan.input.end_iso).toLocaleString()}</p>{calendarPlan.input.description && <p className="mt-2 whitespace-pre-wrap text-xs text-[#b8b4d7]">{calendarPlan.input.description}</p>}{calendarPlan.input.location && <p className="mt-1 text-xs text-[#b8b4d7]">Location: {calendarPlan.input.location}</p>}{calendarPlan.input.attendees.length > 0 && <p className="mt-1 text-xs text-[#b8b4d7]">Invitations: {calendarPlan.input.attendees.join(", ")}</p>}<p className="mt-1 text-xs text-[#b8b4d7]">{calendarPlan.input.create_meet ? "Google Meet requested" : "No Google Meet link requested"} · {calendarPlan.input.reminders_minutes.length ? `Reminders ${calendarPlan.input.reminders_minutes.join(", ")} minutes before` : "Calendar default reminder"}</p>{calendarPlan.rationale && <p className="mt-2 text-xs text-[#aaa6c6]">Plan rationale: {calendarPlan.rationale}</p>}{calendarPlan.busy.length > 0 && <p className="mt-3 rounded-lg border border-[#775d2e] bg-[#302716] px-3 py-2 text-xs text-[#f1dfaa]">This time overlaps {calendarPlan.busy.length} busy period{calendarPlan.busy.length === 1 ? "" : "s"} on the selected calendar. Review before confirming.</p>}{calendarPlan.status === "pending_confirmation" && <div className="mt-4 flex gap-2"><button className="rounded-lg bg-[#7868f9] px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50" disabled={actionBusy} onClick={() => void confirmCalendarAction()} type="button">{actionBusy ? "Creating…" : "Confirm and create event"}</button><button className="rounded-lg border border-[#544b8b] px-4 py-2.5 text-xs text-[#d9d1ff]" onClick={() => setCalendarPlan(null)} type="button">Cancel</button></div>}{calendarPlan.status === "executing" || calendarPlan.status === "reconciliation_required" ? <button className="mt-4 rounded-lg border border-[#665aa5] px-4 py-2.5 text-xs font-bold text-[#e1dbff] disabled:opacity-50" disabled={actionBusy} onClick={() => void reconcileCalendarAction()} type="button">{actionBusy ? "Checking…" : "Check outcome"}</button> : null}{calendarPlan.status === "succeeded" && <div className="mt-3 flex flex-wrap gap-3">{calendarPlan.eventUrl && <a className="text-xs font-bold text-[#c6bfff] underline" href={calendarPlan.eventUrl} rel="noreferrer" target="_blank">Open Google Calendar event</a>}{calendarPlan.meetUrl && <a className="text-xs font-bold text-[#c6bfff] underline" href={calendarPlan.meetUrl} rel="noreferrer" target="_blank">Open Google Meet</a>}{calendarPlan.meetLinkPending && <p className="text-xs text-[#e6dba5]">The event is confirmed; Google Meet is still generating its link.</p>}</div>}</div>}
        {(calendarHistoryQuery.data?.length ?? 0) > 0 && (
          <section className="mt-5 border-t border-[#27344a] pt-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#9aaac5]">Recent calendar actions</h3>
            <ul className="mt-2 divide-y divide-[#263246]">
              {calendarHistoryQuery.data?.map((action) => (
                <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs" key={action.id}>
                  <div>
                    <p className="font-semibold text-[#d9e3f3]">{action.input?.summary ?? "Calendar event"}</p>
                    <p className="mt-0.5 text-[#8190a9]">
                      {action.status.replaceAll("_", " ")}
                      {action.input?.start_iso ? ` · ${new Date(action.input.start_iso).toLocaleString()}` : ""}
                      {action.safe_error_code ? ` · ${action.safe_error_code.replaceAll("_", " ")}` : ""}
                    </p>
                  </div>
                  {action.status === "succeeded" && action.result?.event_url && (
                    <a className="font-bold text-[#b9adff]" href={action.result.event_url}
                      rel="noreferrer" target="_blank">Open event</a>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </section>
  );
}
