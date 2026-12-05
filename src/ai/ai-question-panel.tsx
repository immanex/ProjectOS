import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History, SquarePen } from "lucide-react";
import { z } from "zod";
import { describeFailure, fromCalendarRow, fromNotionRow, type ActionApp } from "@/actions/action-records";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/components/ui/confirm";
import { Notice } from "@/components/ui/notice";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { LoadingLine } from "@/components/ui/states";
import { ConnectedAppsLine } from "@/integrations/connected-apps-line";
import { cn } from "@/lib/cn";
import { eventTime } from "@/lib/format";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";
import { AskBox } from "./ask-box";
import { ConversationSidebar } from "./conversation-sidebar";
import { ConversationWelcome } from "./conversation-welcome";
import { CopyAnswer } from "./copy-answer";
import { AssistantAnswer, AssistantTurn, AssistantWorking, UserMessage } from "./messages";
import { CalendarPlanCard, NotionPlanCard, PlanChoice, PlanOutcome, type PlanWork } from "./plan-cards";
import { RecentActions } from "./recent-actions";
import { conversationHistoryKey, useConversationHistory, type ConversationSummary } from "./use-conversation-history";
import { useFollowBottom } from "./use-follow-bottom";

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
  created_at: string; expires_at?: string | null; operation?: string };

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
  if (status === 401) return "Your session has ended. Sign in again to ask a question.";
  if (status === 429) return "This workspace has reached its limit for questions. Try again later.";
  if (status === 403 && code === "AI_DISABLED") return "The assistant is turned off for this workspace.";
  if (status === 403) return "You no longer have access to this workspace or project.";
  if (code === "STRUCTURED_INDEX_INCOMPLETE") return "Some rows in that Notion database need to be read again before I can report on all of them. Set the database up again in Integrations, then ask again.";
  if (code === "STRUCTURED_INDEX_CHANGED") return "The Notion database changed while I was reading it. Ask again.";
  if (code === "DATABASE_SELECTION_REQUIRED") return "Name the Notion database you want a report on, or ask about a project that uses just one.";
  if (code === "STRUCTURED_QUERY_UNAVAILABLE") return "A complete report on that database isn't available right now, so no count or list was made.";
  if (status === 409) return "Archived projects are read-only. Restore the project before asking a question.";
  if (status === 503 && code === "AI_NOT_CONFIGURED") return "The assistant isn't set up here yet. It needs an AI provider before it can answer.";
  if (code === "KNOWLEDGE_CONTEXT_UNAVAILABLE") return "Your knowledge sources couldn't be read just now, so there's no answer. Try again.";
  if (code === "CALENDAR_CONTEXT_UNAVAILABLE") return "Google Calendar couldn't be read completely, so there's no answer. Try again.";
  if (code === "NATIVE_TASK_REPORT_UNAVAILABLE") return "Not every task could be counted, so there's no task report. Try again.";
  if (code === "WORKSPACE_PROJECT_SCOPE_TOO_LARGE") return "This workspace has too many projects to check in one answer. Choose a project at the top, then ask again.";
  return "The assistant isn't available right now, so there's no complete answer. Try again in a moment.";
}

type ChatTurnViewProps = {
  turn: ChatTurn;
  pending?: boolean;
  /** Choices and plans waiting on the person, shown under the answer. */
  actions?: ReactNode;
  /** What to say while waiting for the first words. */
  working?: string;
};

/** One question and what came back: an answer with its sources, or something prepared for approval. */
function ChatTurnView({ turn, pending = false, actions, working }: ChatTurnViewProps) {
  return (
    <div className="space-y-5">
      {turn.question && <UserMessage>{turn.question}</UserMessage>}
      {pending && !turn.answer ? <AssistantWorking>{working}</AssistantWorking> : (
        <AssistantTurn working={pending}>
          {turn.answer
            ? <AssistantAnswer sources={turn.sources} text={turn.answer} />
            : <p className="text-15 text-muted-foreground">No answer came back.</p>}
          {actions && <div className="mt-5 space-y-4">{actions}</div>}
          {turn.answer && !pending && !actions && <div className="mt-2 -ml-2"><CopyAnswer text={turn.answer} /></div>}
        </AssistantTurn>
      )}
    </div>
  );
}

type AIQuestionPanelProps = {
  title: string;
  description: string;
  scope: AIQueryScope;
  /** Why questions can't be asked here. Replaces the box for asking. */
  disabledReason?: ReactNode;
  suggestions: string[];
  /** A page of its own fills the window and keeps history beside the conversation on wide screens. */
  layout?: "page" | "embedded";
  /** Changes what the assistant looks at. Takes the place of the title in the header. */
  scopePicker?: ReactNode;
  /** Asked as soon as the panel opens, for questions started somewhere else. */
  initialQuestion?: string;
  /** An action prepared earlier, opened for approval or a check on its result. */
  initialAction?: { app: ActionApp; id: string };
  /** Runs once the question has been asked or the action opened, so neither happens twice. */
  onHandover?: () => void;
};

export function AIQuestionPanel({
  title,
  description,
  scope,
  disabledReason,
  suggestions,
  layout = "embedded",
  scopePicker,
  initialQuestion,
  initialAction,
  onHandover,
}: AIQuestionPanelProps) {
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
        .select("id, input, status, result, safe_error_code, created_at, expires_at, operation")
        .eq("workspace_id", scopedWorkspaceId!).eq("provider", "google_calendar")
        .order("created_at", { ascending: false }).limit(10);
      query = projectId ? query.eq("project_id", projectId) : query.is("project_id", null);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as CalendarActionHistory[];
    },
  });

  useEffect(() => () => requestController.current?.abort(), []);
  // Each visit starts a new conversation. Earlier ones are listed beside it and open with openConversation().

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
        setErrorText("Your access changed, so this conversation was cleared. Ask again for an answer based on what you can see now.");
        void queryClient.invalidateQueries({ queryKey: ["assistant-conversations", scopedWorkspaceId] });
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
  }, [scopedWorkspaceId, queryClient]);

  async function prepareNotionTask(requestText: string, mappingId?: string) {
    if (!scopedWorkspaceId || !projectId) {
      throw new Error("Notion tasks belong to a project. Choose one at the top, then ask again.");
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
        answer: "Which Notion database should this task go in? Nothing has been created yet.", sources: [] });
      return "choice";
    }
    if (status === 409 && value.code === "TASK_MAPPING_UNAVAILABLE") {
      throw new Error("This project isn't set up to create Notion tasks yet. An owner or admin can choose a task database for it in Integrations.");
    }
    if (status >= 400) throw new Error(value.code === "ACTION_NOT_AUTHORIZED"
      ? "Only workspace owners and admins can create Notion tasks."
      : "The task couldn't be prepared. Check the Notion setup in Integrations, then try again.");
    if (typeof value.clarification === "string") {
      setNotionMappings([]);
      setActiveTurn({ question: requestText, answer: value.clarification, sources: [] });
      return "clarification";
    }
    if (typeof value.actionId !== "string" || typeof value.mappingName !== "string"
        || !value.input || typeof value.input !== "object") {
      throw new Error("The task came back incomplete. Try again.");
    }
    setNotionMappings([]);
    setNotionPlan({ actionId: value.actionId, mappingName: value.mappingName,
      input: value.input as NotionTaskPlan["input"], status: "pending_confirmation" });
    setActiveTurn({ question: requestText,
      answer: "Here's the task. Check the details, then approve it to create it in Notion. Nothing has been created yet.", sources: [] });
    return "planned";
  }

  async function prepareCombinedActions(requestText: string) {
    if (!projectId) throw new Error("Choose a project at the top, then ask for the task and the meeting again.");
    const { status, value } = await invokeJson("multi-action-plan", {
      projectId, request: requestText,
    });
    if (status >= 400 || !Array.isArray(value.steps)) {
      throw new Error("I couldn't split that into a task and a meeting. Ask for each one separately.");
    }
    const steps = value.steps as Array<{ kind: string; request: string }>;
    const failures: string[] = [];
    const followUps: string[] = [];
    const notionStep = steps.find((step) => step.kind === "create_notion_task");
    const calendarStep = steps.find((step) => step.kind === "create_calendar_event");
    if (notionStep) {
      try {
        const result = await prepareNotionTask(notionStep.request);
        if (result !== "planned") followUps.push("The task needs a database or more detail.");
      }
      catch (cause) { failures.push(`the Notion task (${cause instanceof Error ? cause.message : "it couldn't be prepared"})`); }
    }
    if (calendarStep) {
      try {
        const result = await prepareCalendarAction(calendarStep.request);
        if (result !== "planned") followUps.push("The meeting needs a calendar or a clearer time.");
      }
      catch (cause) { failures.push(`the meeting (${cause instanceof Error ? cause.message : "it couldn't be prepared"})`); }
    }
    const unsupported = Array.isArray(value.unsupported)
      ? value.unsupported.filter((item): item is string => typeof item === "string") : [];
    setActiveTurn({ question: requestText, sources: [], answer: [
      "I've prepared these separately. Check each one below. Nothing has been done yet.",
      followUps.length ? followUps.join(" ") : "",
      unsupported.length ? `I can't do this part yet: ${unsupported.join("; ")}.` : "",
      failures.length ? `I couldn't prepare ${failures.join(" or ")}.` : "",
    ].filter(Boolean).join("\n\n") });
  }

  async function refreshNotionAction(actionId: string) {
    const { data } = await getSupabaseClient().from("integration_action_requests")
      .select("status, provider_page_url, safe_error_code").eq("id", actionId).maybeSingle();
    if (!data) {
      setNotionPlan((current) => current ? { ...current, status: "reconciliation_required" } : current);
      setErrorText("We couldn't tell whether the task was created. Check the result before you create it again.");
      return;
    }
    setNotionPlan((current) => current ? { ...current,
      status: data.status as NotionTaskPlan["status"], url: data.provider_page_url } : current);
    if (data.status === "reconciliation_required") {
      setErrorText("Notion may have the task already. Check the result before you try again.");
    } else if (data.status === "failed") {
      setErrorText(`Notion didn't create the task. ${describeFailure("notion", data.safe_error_code) ?? ""}`.trim());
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
          answer: "Done. The task is in Notion, and its details match what you approved." } : current);
      } else await refreshNotionAction(actionId);
    } catch {
      await refreshNotionAction(actionId);
    } finally { setActionBusy(false); }
  }

  async function prepareCalendarAction(requestText: string, resourceId?: string) {
    if (!scopedWorkspaceId) throw new Error("The workspace isn't available. Reload the page and try again.");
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
        answer: "Which calendar should this go in? Nothing has been created yet.", sources: [] });
      return "choice";
    }
    if (status === 409 && value.code === "NO_WRITABLE_CALENDAR") {
      throw new Error("To schedule meetings, connect Google Calendar in Integrations and choose a calendar you can edit.");
    }
    if (status >= 400) {
      throw new Error(value.code === "AI_RATE_LIMITED" ? "This workspace has reached its limit for questions. Try again later."
        : value.code === "CALENDAR_AVAILABILITY_UNAVAILABLE" ? "Google Calendar didn't say when the calendar is free. Try again."
          : value.code === "AI_PLAN_INVALID" ? "I couldn't prepare that event. Say what it's for, and give a date and time in the future."
            : "The meeting couldn't be prepared. Check Google Calendar in Integrations, then try again.");
    }
    if (typeof value.clarification === "string") {
      setCalendarChoices([]);
      setActiveTurn({ question: requestText, answer: value.clarification, sources: [] });
      return "clarification";
    }
    if (typeof value.actionId !== "string" || typeof value.calendarName !== "string"
        || !value.input || typeof value.input !== "object") throw new Error("The event came back incomplete. Try again.");
    setCalendarChoices([]);
    setCalendarPlan({
      actionId: value.actionId, calendarName: value.calendarName,
      input: value.input as CalendarPlan["input"],
      busy: Array.isArray(value.busy) ? value.busy as CalendarPlan["busy"] : [],
      rationale: typeof value.rationale === "string" ? value.rationale : null,
      status: "pending_confirmation",
    });
    setActiveTurn({ question: requestText,
      answer: "Here's the event. Check the details, then approve it to add it to Google Calendar. Nothing has been created yet.", sources: [] });
    return "planned";
  }

  async function refreshActionResult(actionId: string) {
    const { data } = await getSupabaseClient().from("external_action_requests")
      .select("status, result, safe_error_code").eq("id", actionId).maybeSingle();
    if (!data) {
      setCalendarPlan((current) => current ? { ...current, status: "reconciliation_required" } : current);
      setErrorText("We couldn't tell whether the event was created. Check the result before you schedule it again.");
      return;
    }
    const result = data.result as { event_url?: string | null; meet_url?: string | null } | null;
    const status = data.status as CalendarPlan["status"];
    setCalendarPlan((current) => current ? { ...current, status,
      eventUrl: result?.event_url ?? null, meetUrl: result?.meet_url ?? null } : current);
    void queryClient.invalidateQueries({ queryKey: ["calendar-action-history", scopedWorkspaceId, projectId] });
    if (status === "failed") setErrorText(`Google Calendar didn't create the event. ${describeFailure("google-calendar", data.safe_error_code) ?? ""}`.trim());
    if (status === "reconciliation_required" || status === "executing") {
      setErrorText("Google Calendar hasn't confirmed the event yet. Check the result before you schedule it again.");
    }
  }

  async function confirmCalendarAction() {
    if (!calendarPlan || calendarPlan.status !== "pending_confirmation" || actionBusy) return;
    setActionBusy(true); setErrorText("");
    const actionId = calendarPlan.actionId;
    try {
      const { error } = await getSupabaseClient().rpc("confirm_calendar_event_action", { p_action_id: actionId });
      if (error) throw new Error("This event can no longer be approved. It may have expired, or your access changed. Ask again to prepare a new one.");
      setCalendarPlan((current) => current ? { ...current, status: "executing" } : current);
      const { status, value } = await invokeJson("calendar-action-execute", { actionId, operation: "execute" });
      if (status < 300 && value.status === "succeeded") {
        setCalendarPlan((current) => current ? { ...current, status: "succeeded",
          eventUrl: typeof value.eventUrl === "string" ? value.eventUrl : null,
          meetUrl: typeof value.meetUrl === "string" ? value.meetUrl : null,
          meetLinkPending: value.meetLinkPending === true } : current);
        setActiveTurn((current) => current ? { ...current,
          answer: "Done. The event is in Google Calendar." } : current);
        void queryClient.invalidateQueries({ queryKey: ["calendar-action-history", scopedWorkspaceId, projectId] });
      } else await refreshActionResult(actionId);
    } catch (cause) {
      setErrorText(cause instanceof Error ? cause.message : "The event couldn't be approved.");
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
        answer: "Done. The event is in Google Calendar." } : current);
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
      if (!scopedWorkspaceId) throw new Error("The workspace isn't available. Reload the page and try again.");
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
        if (createError || !created) throw new Error("The conversation couldn't be started. Try again.");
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
      if (!reader) throw new Error("No answer came back. Try again.");
      const decoder = new TextDecoder();
      let buffer = "";
      let receivedText = false;
      let streamError = "";
      const handleFrame = (frame: string) => {
        const eventName = frame.split(/\r?\n/u).find((line) => line.startsWith("event:"))?.slice(6).trim();
        const dataLine = frame.split(/\r?\n/u).find((line) => line.startsWith("data:"))?.slice(5).trim();
        if (!eventName || !dataLine) return;
        let payload: unknown;
        try { payload = JSON.parse(dataLine); } catch { streamError = "The answer couldn't be read. Try again."; return; }
        if (eventName === "token" && typeof payload === "object" && payload !== null && "delta" in payload && typeof payload.delta === "string") {
          receivedText ||= payload.delta.length > 0;
          setActiveTurn((current) => current ? { ...current, answer: current.answer + payload.delta } : current);
        } else if (eventName === "sources" && typeof payload === "object" && payload !== null && "sources" in payload) {
          const parsed = sourcesSchema.safeParse(payload.sources);
          if (!parsed.success) { streamError = "The answer's sources couldn't be checked, so it isn't shown. Try again."; return; }
          setActiveTurn((current) => current ? { ...current, sources: parsed.data } : current);
        } else if (eventName === "error") {
          streamError = "The assistant isn't available right now, so there's no complete answer. Try again in a moment.";
        } else if (eventName === "memory_error") {
          setErrorText("This answer wasn't saved to your history. Ask again if you want to keep it.");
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
      if (!receivedText) throw new Error("No answer came back. Try again.");
    } catch (error) {
      if (controller.signal.aborted) return;
      setActiveTurn(null);
      setQuestion((current) => current || input);
      setErrorText(error instanceof Error && error.message !== "UNAUTHENTICATED"
        ? error.message
        : error instanceof Error ? "Your session has ended. Sign in again to ask a question." : "The assistant isn't available right now. Try again in a moment.");
    } finally {
      if (requestController.current === controller) requestController.current = null;
      setBusy(false);
    }
  }

  // Presentation from here on. Everything above is the conversation's logic.
  const chatId = useId();
  const page = layout === "page";
  const conversations = useConversationHistory(scopedWorkspaceId, projectId);
  const notionHistoryQuery = useQuery({
    // The same request NotionTaskActionPanel makes, so the two share one copy.
    queryKey: ["notion-task-action-history", scopedWorkspaceId, projectId],
    enabled: Boolean(scopedWorkspaceId && projectId),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("integration_action_requests")
        .select("id, input, status, safe_error_code, created_at, provider_page_url")
        .eq("workspace_id", scopedWorkspaceId!).eq("project_id", projectId!)
        .order("created_at", { ascending: false }).limit(10);
      if (error) throw error;
      return data as Array<Parameters<typeof fromNotionRow>[0]>;
    },
  });
  const [historyOpen, setHistoryOpen] = useState(false);
  // What is being opened, in words, while it loads.
  const [opening, setOpening] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [running, setRunning] = useState<{ app: "calendar" | "notion"; work: PlanWork } | null>(null);
  // What was prepared in each earlier turn, kept so the conversation still shows what came of it.
  const [settled, setSettled] = useState(() => new Map<ChatTurn, { calendar: CalendarPlan | null; notion: NotionTaskPlan | null }>());
  const empty = history.length === 0 && !activeTurn;
  const resumeFollowing = useFollowBottom(
    page || busy,
    [history.length, activeTurn?.answer.length, activeTurn?.sources.length, calendarChoices.length, notionMappings.length, calendarPlan?.status, notionPlan?.status, errorText].join(),
  );

  // Approvals that are still open live in the conversation that prepared them, so only what happened is listed here.
  const recentActions = [
    ...(calendarHistoryQuery.data ?? []).map(fromCalendarRow),
    ...(notionHistoryQuery.data ?? []).map(fromNotionRow),
  ].filter((action) => action.status !== "pending_confirmation")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5);

  function ask(text?: string) {
    if (activeTurn && (calendarPlan || notionPlan)) {
      const turn = activeTurn;
      const plans = { calendar: calendarPlan, notion: notionPlan };
      setSettled((current) => new Map(current).set(turn, plans));
    }
    // Anything still opening would land on top of the new question.
    restoreGeneration.current++;
    setOpening(null);
    resumeFollowing();
    void askQuestion(text).then(() => queryClient.invalidateQueries({ queryKey: conversationHistoryKey(scopedWorkspaceId, projectId) }));
  }

  // Something started elsewhere, such as on Home, is taken up once, with this render's state, even when development renders twice.
  const latest = useRef({ ask, resumeAction, initialQuestion, initialAction, onHandover });
  useEffect(() => { latest.current = { ask, resumeAction, initialQuestion, initialAction, onHandover }; });
  const handover = initialAction ? `${initialAction.app}:${initialAction.id}` : initialQuestion ?? "";
  useEffect(() => {
    if (!handover) return;
    const timer = window.setTimeout(() => {
      const { initialAction: action, initialQuestion: text } = latest.current;
      if (action) void latest.current.resumeAction(action);
      else if (text) latest.current.ask(text);
      latest.current.onHandover?.();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [handover]);

  function clearConversation() {
    restoreGeneration.current++;
    setConversationId(null);
    setHistory([]);
    setActiveTurn(null);
    setErrorText("");
    setCalendarPlan(null);
    setCalendarChoices([]);
    setNotionPlan(null);
    setNotionMappings([]);
    setOpening(null);
    setSettled(new Map());
  }

  function startNewChat() {
    clearConversation();
    setHistoryOpen(false);
    document.getElementById(chatId)?.focus();
  }

  async function openConversation(id: string) {
    setHistoryOpen(false);
    if (busy || actionBusy || id === conversationId) return;
    const generation = ++restoreGeneration.current;
    setOpening("Opening the conversation");
    const { data, error } = await getSupabaseClient().from("assistant_turns")
      .select("question, answer, sources").eq("conversation_id", id)
      .order("created_at", { ascending: false }).limit(30);
    if (restoreGeneration.current !== generation) return;
    setOpening(null);
    if (error) {
      setErrorText("That conversation didn't open. Try again.");
      return;
    }
    clearConversation();
    resumeFollowing();
    setConversationId(id);
    setHistory((data ?? []).reverse().map((turn) => ({
      question: turn.question,
      answer: turn.answer,
      sources: sourcesSchema.safeParse(turn.sources).data ?? [],
    })));
  }

  /**
   * Brings back an action prepared earlier, so it can still be approved before it expires, or its result checked.
   * The approval and the check are the same ones a new plan uses.
   */
  async function resumeAction(action: { app: ActionApp; id: string }) {
    if (busy || actionBusy) return;
    clearConversation();
    const generation = restoreGeneration.current;
    setOpening("Opening the action");
    const client = getSupabaseClient();
    const said = (state: string, what: "event" | "task", app: string) => ({
      pending_confirmation: `This ${what} is waiting for your approval. Nothing has been created yet.`,
      succeeded: `This ${what} is in ${app}.`,
      failed: `${app} didn't create this ${what}.`,
    })[state] ?? `${app} hasn't confirmed this ${what} yet. Check the result before you try again.`;
    try {
      if (action.app === "google-calendar") {
        const { data, error } = await client.from("external_action_requests")
          .select("id, input, status, result, resource_id").eq("id", action.id).maybeSingle();
        if (error || !data) throw new Error("ACTION_UNAVAILABLE");
        const input = data.input as Partial<CalendarPlan["input"]>;
        if (!input.start_iso || !input.end_iso) throw new Error("ACTION_UNAVAILABLE");
        const { data: resource } = await client.from("integration_resources").select("display_name").eq("id", data.resource_id).maybeSingle();
        if (restoreGeneration.current !== generation) return;
        const result = data.result as { event_url?: string | null; meet_url?: string | null } | null;
        const status = (data.status === "confirmed" ? "executing" : data.status) as CalendarPlan["status"];
        setCalendarPlan({
          actionId: data.id,
          calendarName: resource?.display_name ?? "Google Calendar",
          input: {
            summary: input.summary ?? "Calendar event", description: input.description ?? null, location: input.location ?? null,
            start_iso: input.start_iso, end_iso: input.end_iso, attendees: input.attendees ?? [],
            reminders_minutes: input.reminders_minutes ?? [], create_meet: input.create_meet === true,
          },
          busy: [],
          rationale: null,
          status,
          eventUrl: result?.event_url ?? null,
          meetUrl: result?.meet_url ?? null,
        });
        setActiveTurn({ question: "", answer: said(status, "event", "Google Calendar"), sources: [] });
      } else {
        const { data, error } = await client.from("integration_action_requests")
          .select("id, input, status, project_integration_id, provider_page_url").eq("id", action.id).maybeSingle();
        if (error || !data) throw new Error("ACTION_UNAVAILABLE");
        let mappingName = "Notion task database";
        const { data: mapping } = await client.from("project_integrations")
          .select("connection_id, external_source_id").eq("id", data.project_integration_id).maybeSingle();
        if (mapping) {
          const { data: resource } = await client.from("integration_resources").select("display_name")
            .eq("connection_id", mapping.connection_id).eq("provider_resource_id", mapping.external_source_id)
            .eq("resource_kind", "notion_data_source").limit(1).maybeSingle();
          mappingName = resource?.display_name ?? mappingName;
        }
        if (restoreGeneration.current !== generation) return;
        const input = data.input as Partial<NotionTaskPlan["input"]>;
        const status = (data.status === "confirmed" ? "executing" : data.status) as NotionTaskPlan["status"];
        setNotionPlan({
          actionId: data.id,
          mappingName,
          input: { title: input.title ?? "Notion task", description: input.description ?? "", status: input.status ?? "todo", priority: input.priority ?? "medium", deadline: input.deadline },
          status,
          url: data.provider_page_url,
        });
        setActiveTurn({ question: "", answer: said(status, "task", "Notion"), sources: [] });
      }
    } catch {
      if (restoreGeneration.current === generation) setErrorText("That action couldn't be opened. It may belong to a project you can no longer see.");
    } finally {
      if (restoreGeneration.current === generation) setOpening(null);
    }
  }

  async function deleteConversation(conversation: ConversationSummary) {
    const confirmed = await confirmAction({
      title: "Delete this conversation?",
      description: "Its questions and answers are deleted for good. Anything it created in your apps stays there.",
      confirmLabel: "Delete conversation",
      tone: "danger",
    });
    if (!confirmed) return;
    const { error } = await getSupabaseClient().from("assistant_conversations").delete().eq("id", conversation.id);
    if (error) {
      setErrorText("The conversation wasn't deleted. Try again.");
      return;
    }
    if (conversation.id === conversationId) clearConversation();
    void queryClient.invalidateQueries({ queryKey: conversationHistoryKey(scopedWorkspaceId, projectId) });
  }

  async function run(app: "calendar" | "notion", work: PlanWork, action: () => Promise<void>) {
    setRunning({ app, work });
    try {
      await action();
    } finally {
      setRunning(null);
      void queryClient.invalidateQueries({ queryKey: [app === "calendar" ? "calendar-action-history" : "notion-task-action-history", scopedWorkspaceId, projectId] });
    }
  }

  function chooseCalendar(resourceId: string) {
    setBusy(true);
    void prepareCalendarAction(schedulingRequest, resourceId)
      .catch((cause: unknown) => setErrorText(cause instanceof Error ? cause.message : "The event couldn't be prepared."))
      .finally(() => setBusy(false));
  }

  function chooseNotionDatabase(mappingId: string) {
    setBusy(true);
    void prepareNotionTask(notionRequest, mappingId)
      .catch((cause: unknown) => setErrorText(cause instanceof Error ? cause.message : "The task couldn't be prepared."))
      .finally(() => setBusy(false));
  }

  const dismiss = (actionId: string) => setDismissed((ids) => [...ids, actionId]);
  const hasActions = calendarChoices.length > 0 || notionMappings.length > 0 || calendarPlan !== null || notionPlan !== null;
  const actions = hasActions && (
    <>
      {notionMappings.length > 0 && <PlanChoice disabled={busy} label="Notion databases" onChoose={chooseNotionDatabase} options={notionMappings} />}
      {notionPlan && (dismissed.includes(notionPlan.actionId)
        ? <p className="text-sm text-muted-foreground">You cancelled this task, so nothing was created in Notion.</p>
        : (
          <NotionPlanCard
            disabled={actionBusy && running?.app !== "notion"}
            onApprove={() => void run("notion", "approve", confirmNotionTask)}
            onCancel={() => dismiss(notionPlan.actionId)}
            onCheck={() => void run("notion", "check", confirmNotionTask)}
            plan={notionPlan}
            working={running?.app === "notion" ? running.work : null}
          />
        ))}
      {calendarChoices.length > 0 && <PlanChoice disabled={busy} label="Calendars" onChoose={chooseCalendar} options={calendarChoices} />}
      {calendarPlan && (dismissed.includes(calendarPlan.actionId)
        ? <p className="text-sm text-muted-foreground">You cancelled this event, so nothing was created in Google Calendar.</p>
        : (
          <CalendarPlanCard
            disabled={actionBusy && running?.app !== "calendar"}
            onApprove={() => void run("calendar", "approve", confirmCalendarAction)}
            onCancel={() => dismiss(calendarPlan.actionId)}
            onCheck={() => void run("calendar", "check", reconcileCalendarAction)}
            plan={calendarPlan}
            working={running?.app === "calendar" ? running.work : null}
          />
        ))}
    </>
  );
  function outcomeOf(turn: ChatTurn) {
    const plans = settled.get(turn);
    if (!plans) return undefined;
    const { calendar, notion } = plans;
    return (
      <div className="space-y-2">
        {notion && <PlanOutcome app="notion" cancelled={dismissed.includes(notion.actionId)} status={notion.status} title={notion.input.title} url={notion.url} />}
        {calendar && (
          <PlanOutcome
            app="google-calendar"
            cancelled={dismissed.includes(calendar.actionId)}
            status={calendar.status}
            title={calendar.input.summary}
            url={calendar.eventUrl}
            when={eventTime(calendar.input.start_iso, calendar.input.end_iso)}
          />
        )}
      </div>
    );
  }
  const preparing = activeTurn && (combinedActionIntent(activeTurn.question) || schedulingIntent(activeTurn.question) || notionTaskIntent(activeTurn.question));

  const rail = (
    <ConversationSidebar
      activeId={conversationId}
      conversations={conversations.data ?? []}
      disabled={busy || actionBusy}
      onDelete={(conversation) => void deleteConversation(conversation)}
      onNew={startNewChat}
      onOpen={(id) => void openConversation(id)}
      onRetry={() => void conversations.refetch()}
      status={conversations.status}
    >
      <RecentActions actions={recentActions} onCheck={busy || actionBusy ? undefined : (action) => { setHistoryOpen(false); void resumeAction(action); }} />
    </ConversationSidebar>
  );

  const header = (
    <div className={cn("flex items-center gap-1", page ? "sticky top-14 z-20 h-14 border-b bg-background/90 px-3 backdrop-blur-md sm:px-5 lg:top-0" : "justify-end")}>
      {scopePicker && <div className="mr-auto min-w-0">{scopePicker}</div>}
      {!empty && (
        <Button className={cn(page && "xl:hidden")} disabled={busy} onClick={startNewChat} variant="ghost">
          <SquarePen aria-hidden="true" /><span className="max-sm:sr-only">New chat</span>
        </Button>
      )}
      <Sheet onOpenChange={setHistoryOpen} open={historyOpen}>
        <SheetTrigger asChild>
          <Button className={cn(page && "xl:hidden")} variant="ghost"><History aria-hidden="true" /><span className="max-sm:sr-only">History</span></Button>
        </SheetTrigger>
        <SheetContent side="right" title="History">{rail}</SheetContent>
      </Sheet>
    </div>
  );

  const body = (
    <div className={cn("mx-auto flex w-full max-w-3xl flex-1 flex-col", page && "px-4 sm:px-6")}>
      {opening
        ? <LoadingLine className="my-auto justify-center py-16">{opening}</LoadingLine>
        : empty
          ? (
            <ConversationWelcome
              className={page ? undefined : "py-6"}
              description={disabledReason ? undefined : description}
              disabled={busy || Boolean(disabledReason)}
              onAsk={ask}
              suggestions={disabledReason ? [] : suggestions}
              title={title}
            >
              {disabledReason
                ? <Notice className="mt-5 max-w-xl" tone="neutral">{disabledReason}</Notice>
                : <ConnectedAppsLine className="mt-4" workspaceId={scopedWorkspaceId} />}
            </ConversationWelcome>
          )
          : (
            <div aria-busy={busy} aria-label="Conversation" className="space-y-10 py-8" role="log">
              {history.map((turn, index) => <ChatTurnView actions={outcomeOf(turn)} key={`${conversationId}-${index}`} turn={turn} />)}
              {activeTurn && (
                <ChatTurnView
                  actions={actions}
                  pending={busy}
                  turn={activeTurn}
                  working={preparing ? "Getting that ready for you to check" : undefined}
                />
              )}
            </div>
          )}
      <div className="sticky bottom-0 z-10 mt-auto bg-linear-to-t from-background from-75% to-transparent pt-8 pb-4">
        {errorText && <Notice className="mb-3 shadow-sm" onDismiss={() => setErrorText("")} tone="danger">{errorText}</Notice>}
        {disabledReason ? !empty && <Notice tone="neutral">{disabledReason}</Notice> : (
          <>
            <AskBox
              busy={busy}
              id={chatId}
              label={empty ? "Ask a question" : "Ask a follow-up"}
              onChange={setQuestion}
              onSubmit={() => ask()}
              placeholder={empty ? (projectId ? "Ask about this project" : "Ask about your work") : "Ask a follow-up"}
              value={question}
            />
            <p className="mt-2 px-2 text-center text-xs text-pretty text-subtle-foreground">Answers can miss things, so check the sources.</p>
          </>
        )}
      </div>
    </div>
  );

  if (!page) {
    return (
      <section aria-label="Assistant" className="flex flex-col">
        {header}
        {body}
      </section>
    );
  }
  return (
    <div className="flex min-h-[calc(100svh-3.5rem)] lg:min-h-svh">
      <div className="flex min-w-0 flex-1 flex-col">
        {header}
        {body}
      </div>
      <aside aria-label="Conversations and actions" className="sticky top-0 hidden h-svh w-76 shrink-0 flex-col border-l bg-sidebar xl:flex">{rail}</aside>
    </div>
  );
}
