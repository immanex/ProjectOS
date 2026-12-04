import { useEffect, useRef, useState } from "react";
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
  const projectId = "project_id" in scope ? scope.project_id : null;
  const scopedWorkspaceId = "workspace_id" in scope ? scope.workspace_id : workspaceId;
  const [question, setQuestion] = useState("");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [activeTurn, setActiveTurn] = useState<ChatTurn | null>(null);
  const [errorText, setErrorText] = useState("");
  const [busy, setBusy] = useState(false);
  const requestController = useRef<AbortController | null>(null);
  const restoreGeneration = useRef(0);
  const permissionRevision = useRef<number | null>(null);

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

  async function askQuestion(suggested?: string) {
    const input = (suggested ?? question).trim();
    if (!input || input.length > 4_000 || disabledReason || busy) return;

    const completedHistory = activeTurn?.answer ? [...history, activeTurn] : history;
    setHistory(completedHistory);
    setActiveTurn({ question: input, answer: "", sources: [] });
    setQuestion("");
    setErrorText("");
    setBusy(true);
    const controller = new AbortController();
    requestController.current = controller;
    try {
      const client = getSupabaseClient();
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError || !sessionData.session?.access_token) throw new Error("UNAUTHENTICATED");
      if (!scopedWorkspaceId) throw new Error("WORKSPACE_UNAVAILABLE");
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
            <p className="mt-3 text-[11px] leading-5 text-[#aab7cf]">Answers use current project records and authorized Notion pages. Related-meaning search is not enabled yet.</p>
            <div className="mt-3 flex flex-wrap gap-2">{suggestions.map((prompt) => <button className="rounded-full border border-[#384561] bg-[#202a42] px-3 py-1.5 text-[10px] font-semibold text-[#c4cfff] hover:border-[#857cdb] disabled:opacity-50" disabled={busy} key={prompt} onClick={() => void askQuestion(prompt)} type="button">{prompt}</button>)}</div>
          </div>}
        {errorText && <p className="mt-4 rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-sm text-[#ffd0d8]" role="alert">{errorText}</p>}
        <div aria-live="polite" className="mt-5 space-y-5">
          {history.map((turn, index) => <ChatTurnView key={"history-" + index} pending={false} turn={turn} />)}
          {activeTurn && <ChatTurnView pending={busy} turn={activeTurn} />}
        </div>
      </div>
    </section>
  );
}
