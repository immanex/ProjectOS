import { useEffect, useRef, useState } from "react";
import { BookOpenText, LoaderCircle, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";
import { useWorkspace } from "@/workspaces/workspace-context";
import { z } from "zod";

type SourceReference = { id: string; type: "message" | "task" | "decision"; title: string; excerpt: string };
type Answer = { answer: string; sources: SourceReference[] };
const sourcesSchema = z.array(z.object({
  id: z.string().uuid(),
  type: z.enum(["message", "task", "decision"]),
  title: z.string().max(200),
  excerpt: z.string().max(1000),
})).max(20);

class ProjectAIError extends Error {}

function safeFunctionError(status?: number): string {
  if (status === 401) return "Your session has expired. Sign in again before asking a question.";
  if (status === 429) return "This workspace has reached its AI request limit. Try again later.";
  if (status === 403) return "The assistant is disabled or you no longer have access to this project.";
  if (status === 409) return "Archived projects are read-only. Restore this project before asking a question.";
  return "The project assistant is temporarily unavailable. No answer was generated.";
}

export default function ProjectAiTab() {
  const project = useProject();
  const { workspace } = useWorkspace();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [errorText, setErrorText] = useState("");
  const [busy, setBusy] = useState(false);
  const requestController = useRef<AbortController | null>(null);

  useEffect(() => () => requestController.current?.abort(), []);

  async function askQuestion(suggested?: string) {
    const input = (suggested ?? question).trim();
    if (!input || input.length > 4000 || project.status !== "active" || workspace?.assistant_disabled) return;
    setQuestion(input);
    setAnswer({ answer: "", sources: [] });
    setErrorText("");
    setBusy(true);
    const controller = new AbortController();
    requestController.current = controller;
    try {
      const client = getSupabaseClient();
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError || !sessionData.session?.access_token) throw new Error("UNAUTHENTICATED");
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL.replace(/\/$/u, "")}/functions/v1/ai-query`, {
        method: "POST",
        headers: {
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY,
          Authorization: `Bearer ${sessionData.session.access_token}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({ project_id: project.id, question: input }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const message = safeFunctionError(response.status);
        await response.body?.cancel();
        throw new Error(message);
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
        try {
          payload = JSON.parse(dataLine);
        } catch {
          streamError = "The assistant returned an invalid response.";
          return;
        }
        if (eventName === "token" && typeof payload === "object" && payload !== null && "delta" in payload && typeof payload.delta === "string") {
          receivedText ||= payload.delta.length > 0;
          setAnswer((current) => ({ answer: `${current?.answer ?? ""}${payload.delta}`, sources: current?.sources ?? [] }));
        } else if (eventName === "sources" && typeof payload === "object" && payload !== null && "sources" in payload) {
          const parsed = sourcesSchema.safeParse(payload.sources);
          if (!parsed.success) {
            streamError = "The assistant returned invalid source references.";
            return;
          }
          setAnswer((current) => ({ answer: current?.answer ?? "", sources: parsed.data }));
        } else if (eventName === "error") {
          streamError = "The project assistant is temporarily unavailable. No complete answer was generated.";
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
      if (streamError) throw new ProjectAIError(streamError);
      if (!receivedText) throw new ProjectAIError("The assistant returned an empty answer.");
    } catch (error) {
      if (controller.signal.aborted) return;
      setAnswer(null);
      setErrorText(error instanceof ProjectAIError
        ? error.message
        : safeFunctionError(error instanceof Error && error.message === "UNAUTHENTICATED" ? 401 : undefined));
    } finally {
      if (requestController.current === controller) requestController.current = null;
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(280px,.85fr)]">
      <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
        <header className="border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Project Assistant</h2><p className="mt-1 text-xs text-[#8190a9]">Answers are grounded in records you can access in this project.</p></header>
        <div className="p-5 sm:p-6">
          {workspace?.assistant_disabled ? (
            <div className="rounded-xl border border-[#55516d] bg-[#25243b] p-5"><p className="text-sm font-bold text-[#d8d2f4]">The assistant is disabled for this workspace</p><p className="mt-2 text-xs leading-5 text-[#a7a0c5]">A workspace owner or admin can enable it in Settings.</p></div>
          ) : project.status !== "active" ? (
            <div className="rounded-xl border border-[#55516d] bg-[#25243b] p-5"><p className="text-sm font-bold text-[#d8d2f4]">Archived project</p><p className="mt-2 text-xs leading-5 text-[#a7a0c5]">Restore this project before sending an AI request.</p></div>
          ) : (
            <div className="rounded-xl border border-[#544b8b] bg-gradient-to-br from-[#28254c] to-[#18263f] p-5">
              <div className="flex items-center gap-2 text-sm font-extrabold text-[#dad0ff]"><Sparkles size={16} /> Ask about this project</div>
              <p className="mt-2 text-xs leading-5 text-[#aeb9d2]">The server checks current project access, retrieves bounded project context, and returns source references with its answer.</p>
              <form className="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); void askQuestion(); }}>
                <label className="sr-only" htmlFor="project-ai-question">Ask a project question</label>
                <input className="min-w-0 flex-1 rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-sm text-[#e6edfc] placeholder:text-[#6f7d94]" id="project-ai-question" maxLength={4000} onChange={(event) => setQuestion(event.target.value)} placeholder="What are the current priorities?" value={question} />
                <button className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#7868f9] px-4 py-3 text-sm font-bold text-white hover:bg-[#8c7bff] disabled:opacity-50" disabled={busy || !question.trim()} type="submit">{busy ? <LoaderCircle className="animate-spin" size={15} /> : <Sparkles size={15} />}{busy ? "Thinking…" : "Ask"}</button>
              </form>
              <div className="mt-3 flex flex-wrap gap-2">
                {["Summarize this project", "What tasks are still open?", "What decisions were recorded?"].map((prompt) => <button className="rounded-full border border-[#384561] bg-[#202a42] px-3 py-1.5 text-[10px] font-semibold text-[#c4cfff] hover:border-[#857cdb] disabled:opacity-50" disabled={busy} key={prompt} onClick={() => void askQuestion(prompt)} type="button">{prompt}</button>)}
              </div>
            </div>
          )}

          {errorText && <p className="mt-4 rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-sm text-[#ffd0d8]" role="alert">{errorText}</p>}
          {busy && <p className="mt-5 text-sm text-[#b7c5d8]" role="status">Retrieving project context…</p>}
          {answer && (
            <article className="mt-5 rounded-xl border border-[#394e6c] bg-[#1b2940] p-5">
              <h3 className="flex items-center gap-2 text-sm font-bold text-[#dbe5ff]"><Sparkles size={15} className="text-[#b5aaff]" /> Answer</h3>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-[#cfdaee]">{answer.answer}</p>
              {answer.sources.length > 0 && <div className="mt-4 border-t border-[#33445f] pt-4"><p className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#9aaac5]">Sources</p><ul className="space-y-2">{answer.sources.map((source) => <li className="rounded-lg bg-[#172338] p-3" key={`${source.type}-${source.id}`}><p className="text-xs font-bold text-[#dce4f5]">{source.title} <span className="ml-1 font-normal capitalize text-[#9a8fff]">· {source.type}</span></p><p className="mt-1 text-xs leading-5 text-[#8999b2]">{source.excerpt}</p></li>)}</ul></div>}
              <p className="mt-4 text-[10px] text-[#71819a]">Generated from the current records available to this project session.</p>
            </article>
          )}
        </div>
      </section>

      <aside className="h-fit rounded-xl border border-[#26344a] bg-[#121a29] p-5">
        <h2 className="text-sm font-bold text-[#eff4ff]">Project context</h2>
        <p className="mt-2 text-xs leading-5 text-[#8c9ab2]">The assistant can use project messages, tasks, and decisions that your current session is authorized to read.</p>
        <div className="mt-4 space-y-2">
          <Link className="flex items-center justify-between rounded-lg bg-[#182338] px-3 py-2.5 text-xs font-semibold text-[#c5d0e3] hover:bg-[#202942]" to={`/projects/${project.id}/chat`}>Messages <BookOpenText size={14} className="text-[#a69bfd]" /></Link>
          <Link className="flex items-center justify-between rounded-lg bg-[#182338] px-3 py-2.5 text-xs font-semibold text-[#c5d0e3] hover:bg-[#202942]" to={`/projects/${project.id}/tasks`}>Tasks <BookOpenText size={14} className="text-[#a69bfd]" /></Link>
          <Link className="flex items-center justify-between rounded-lg bg-[#182338] px-3 py-2.5 text-xs font-semibold text-[#c5d0e3] hover:bg-[#202942]" to={`/projects/${project.id}/decisions`}>Decisions <BookOpenText size={14} className="text-[#a69bfd]" /></Link>
        </div>
      </aside>
    </div>
  );
}
