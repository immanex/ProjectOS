import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ClipboardList, Send, Sparkles, Trash2, Wifi, WifiOff } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";
import MessageTaskDialog, { type TaskSourceMessage } from "@/projects/message-task-dialog";
import AIExtractionReview, { type ExtractedProposal } from "@/projects/ai-extraction-review";
import { z } from "zod";

type Message = {
  id: string;
  project_id: string;
  sender_id: string;
  body: string;
  project_sequence: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

type Profile = { id: string; display_name: string; avatar_url: string | null };
const PAGE_SIZE = 50;
const extractionResponseSchema = z.object({
  proposals: z.array(z.object({
    kind: z.enum(["task", "decision"]),
    title: z.string().min(1).max(150),
    description: z.string().max(10000),
    rationale: z.string().max(10000),
    deadline: z.string().date().nullable(),
    suggested_assignee_id: z.string().uuid().nullable(),
    source: z.object({ id: z.string().uuid(), project_sequence: z.number().int().positive(), excerpt: z.string().max(1000) }),
  })).max(15),
});

function safeExtractionError(error: unknown) {
  const status = typeof error === "object" && error !== null && "context" in error
    ? (error.context as { status?: number } | undefined)?.status
    : undefined;
  if (status === 401) return "Your session has expired. Sign in again before extracting actions.";
  if (status === 403) return "The assistant is disabled or you no longer have access to this project.";
  if (status === 409) return "Archived projects are read-only.";
  if (status === 413) return "Those messages are too long to analyze together. Select fewer messages.";
  if (status === 429) return "This workspace has reached its AI request limit. Try again later.";
  if (status === 400) return "One or more selected messages changed or are no longer available. Refresh the chat and try again.";
  return "The project assistant couldn't extract actions. No project records were changed.";
}

function mergeMessages(current: Message[] | undefined, incoming: Message[]) {
  const byId = new Map((current ?? []).map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.project_sequence - b.project_sequence);
}

async function fetchProjectMessages(projectId: string): Promise<Message[]> {
  const client = getSupabaseClient();
  const result: Message[] = [];
  let cursor = 0;
  while (true) {
    const { data, error } = await client.from("messages")
      .select("id, project_id, sender_id, body, project_sequence, created_at, updated_at, deleted_at")
      .eq("project_id", projectId)
      .gt("project_sequence", cursor)
      .order("project_sequence", { ascending: true })
      .limit(PAGE_SIZE);
    if (error) throw error;
    const page = data as Message[];
    result.push(...page);
    if (page.length < PAGE_SIZE) break;
    const nextCursor = page.at(-1)?.project_sequence;
    if (typeof nextCursor !== "number" || nextCursor <= cursor) throw new Error("MESSAGE_CURSOR_DID_NOT_ADVANCE");
    cursor = nextCursor;
  }
  return result;
}

export default function ProjectChatTab({ currentUserId }: { currentUserId: string }) {
  const project = useProject();
  const queryClient = useQueryClient();
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [connection, setConnection] = useState("Connecting");
  const [messageText, setMessageText] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [busy, setBusy] = useState(false);
  const [taskSource, setTaskSource] = useState<TaskSourceMessage | null>(null);
  const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(() => new Set());
  const [extractBusy, setExtractBusy] = useState(false);
  const [extractError, setExtractError] = useState("");
  const [extractionProposals, setExtractionProposals] = useState<ExtractedProposal[] | null>(null);
  const messagesKey = useMemo(() => ["project-messages", project.id] as const, [project.id]);

  const messagesQuery = useQuery({
    queryKey: messagesKey,
    queryFn: () => fetchProjectMessages(project.id),
  });
  const messages = messagesQuery.data ?? [];
  const senderIds = useMemo(() => [...new Set((messagesQuery.data ?? []).map((message) => message.sender_id))].sort(), [messagesQuery.data]);

  const profilesQuery = useQuery({
    queryKey: ["project-message-profiles", project.id, senderIds],
    enabled: senderIds.length > 0,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("profiles").select("id, display_name, avatar_url").in("id", senderIds);
      if (error) throw error;
      return data as Profile[];
    },
  });
  const profiles = new Map((profilesQuery.data ?? []).map((profile) => [profile.id, profile]));

  useEffect(() => {
    const client = getSupabaseClient();
    const pending = new Map<string, Message>();
    let alive = true;
    const onMessage = (raw: unknown) => {
      const row = raw as Message;
      if (!row?.id || row.project_id !== project.id) return;
      pending.set(row.id, row);
      queryClient.setQueryData<Message[]>(messagesKey, (current) => mergeMessages(current, [row]));
      void queryClient.invalidateQueries({ queryKey: ["project-message-profiles", project.id] });
    };

    const channel = client.channel(`project:${project.id}`, { config: { private: true } })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `project_id=eq.${project.id}` }, (payload) => onMessage(payload.new))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages", filter: `project_id=eq.${project.id}` }, (payload) => onMessage(payload.new))
      .subscribe((status) => {
        if (!alive) return;
        setConnection(status);
        if (status === "SUBSCRIBED") {
          void queryClient.invalidateQueries({ queryKey: messagesKey }).then(() => {
            if (!alive) return;
            queryClient.setQueryData<Message[]>(messagesKey, (current) => mergeMessages(current, [...pending.values()]));
            pending.clear();
          });
        }
      });
    return () => {
      alive = false;
      void client.removeChannel(channel);
    };
  }, [project.id, queryClient, messagesKey]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = messageText.trim();
    if (!body || body.length > 5000 || project.status !== "active") return;
    setBusy(true);
    setSubmitError("");
    const { error } = await getSupabaseClient().from("messages").insert({ project_id: project.id, body });
    setBusy(false);
    if (error) {
      setSubmitError("Your message wasn't sent. Check your access and connection, then try again.");
      return;
    }
    setMessageText("");
    await messagesQuery.refetch();
  }

  async function deleteMessage(message: Message) {
    const { data, error } = await getSupabaseClient().from("messages")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", message.id)
      .eq("project_id", project.id)
      .select("id")
      .maybeSingle();
    if (error || !data) {
      setSubmitError("We couldn't remove that message. It may already be unavailable.");
      return;
    }
    setSelectedMessageIds((current) => {
      const next = new Set(current);
      next.delete(message.id);
      return next;
    });
    await messagesQuery.refetch();
  }

  async function extractActions() {
    if (selectedMessageIds.size === 0 || selectedMessageIds.size > 10 || extractBusy) return;
    setExtractBusy(true);
    setExtractError("");
    try {
      const { data, error } = await getSupabaseClient().functions.invoke("ai-extract", {
        body: { project_id: project.id, message_ids: [...selectedMessageIds] },
      });
      if (error) throw error;
      const parsed = extractionResponseSchema.safeParse(data);
      if (!parsed.success) throw new Error("INVALID_AI_EXTRACTION");
      setExtractionProposals(parsed.data.proposals as ExtractedProposal[]);
      setSelectedMessageIds(new Set());
    } catch (error) {
      setExtractError(error instanceof Error && error.message === "INVALID_AI_EXTRACTION"
        ? "The assistant returned proposals we couldn't validate. No project records were changed."
        : safeExtractionError(error));
    } finally {
      setExtractBusy(false);
    }
  }

  const isConnected = connection === "SUBSCRIBED";

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(260px,.8fr)]">
      <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27344a] px-5 py-4">
          <div><h2 className="text-sm font-bold text-[#eff4ff]">Project conversation</h2><p className="mt-1 text-xs text-[#8190a9]">Messages are visible to authorized project members.</p></div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {selectedMessageIds.size > 0 && <button className="inline-flex items-center gap-1.5 rounded-lg border border-[#514a84] bg-[#29264c] px-3 py-2 text-[10px] font-bold text-[#d3ccff] hover:bg-[#36315e] disabled:opacity-50" disabled={extractBusy || project.status !== "active"} onClick={() => void extractActions()} type="button"><Sparkles size={13} />{extractBusy ? "Reviewing…" : `Extract actions (${selectedMessageIds.size}/10)`}</button>}
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[10px] font-semibold ${isConnected ? "bg-[#18342f] text-[#8bd8c7]" : "bg-[#3d2b30] text-[#ffb9c6]"}`}>
              {isConnected ? <Wifi size={13} /> : <WifiOff size={13} />}{isConnected ? "Live" : connection === "Connecting" ? "Connecting" : "Reconnecting"}
            </span>
          </div>
        </header>

        {extractError && <p className="mx-4 mt-4 rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-xs text-[#ffd0d8]" role="alert">{extractError}</p>}

        <div aria-live="polite" className="max-h-[62vh] min-h-[340px] space-y-4 overflow-y-auto px-4 py-5 sm:px-6" role="log" aria-label="Project messages">
          {messagesQuery.isLoading && <p className="py-12 text-center text-sm text-[#8c9ab2]" role="status">Loading messages…</p>}
          {messagesQuery.isError && <div className="rounded-lg border border-[#743749] bg-[#3d1f2c] p-4 text-sm text-[#ffd0d8]" role="alert">Messages couldn't load. <button className="ml-2 font-bold underline" onClick={() => void messagesQuery.refetch()} type="button">Retry</button></div>}
          {!messagesQuery.isLoading && !messagesQuery.isError && messages.length === 0 && <div className="py-14 text-center"><MessageSquarePlaceholder /><p className="mt-3 text-sm font-semibold text-white">Start the conversation</p><p className="mt-1 text-xs text-[#8c9ab2]">Messages you send are stored with this project.</p></div>}
          {messages.map((message) => {
            const own = message.sender_id === currentUserId;
            const author = profiles.get(message.sender_id)?.display_name ?? (own ? "You" : "Project member");
            const selected = selectedMessageIds.has(message.id);
            const selectionAtLimit = selectedMessageIds.size >= 10 && !selected;
            return (
              <article className={`flex items-start gap-2.5 ${own ? "flex-row-reverse" : ""}`} key={message.id}>
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-[#3f4784] text-[10px] font-extrabold text-white">{author.slice(0, 1).toUpperCase()}</span>
                <div className={`max-w-[88%] rounded-xl border px-3.5 py-2.5 ${own ? "border-[#504b88] bg-[#302e58]" : "border-[#34425c] bg-[#202c40]"}`}>
                  <div className="flex items-center gap-2"><p className="text-[11px] font-bold text-[#c1b8ff]">{author}</p><time className="text-[10px] text-[#8291ab]">{new Date(message.created_at).toLocaleString()}</time>
                    {own && !message.deleted_at && project.status === "active" && <button aria-label="Delete your message" className="ml-auto rounded p-1 text-[#8291ab] hover:bg-[#442f46] hover:text-[#ffb3c0]" onClick={() => void deleteMessage(message)} type="button"><Trash2 size={12} /></button>}
                  </div>
                  <p className={`mt-1 whitespace-pre-wrap break-words text-[13px] leading-6 ${message.deleted_at ? "italic text-[#8794aa]" : "text-[#e2e8f3]"}`}>{message.deleted_at ? "Message deleted" : message.body}</p>
                  {!message.deleted_at && project.status === "active" && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <button className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[10px] font-semibold text-[#b7adff] hover:bg-[#29264c]" onClick={() => setTaskSource({ id: message.id, body: message.body })} type="button"><ClipboardList size={12} /> Create task from message</button>
                    <label className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[10px] font-semibold text-[#9babc3] hover:bg-[#202942]"><input aria-label={`Select message ${message.project_sequence} for AI extraction`} checked={selected} className="accent-[#8978ff]" disabled={selectionAtLimit || extractBusy} onChange={(event) => setSelectedMessageIds((current) => {
                      const next = new Set(current);
                      if (event.target.checked) next.add(message.id);
                      else next.delete(message.id);
                      return next;
                    })} type="checkbox" /> Include for AI extraction</label>
                  </div>}
                </div>
              </article>
            );
          })}
          <div ref={bottomRef} />
        </div>

        <div className="border-t border-[#29354b] px-4 py-4 sm:px-5">
          {project.status !== "active" ? <p className="text-sm text-[#929db2]">This archived project is read-only.</p> : (
            <form className="flex items-end gap-2" onSubmit={sendMessage}>
              <label className="sr-only" htmlFor="project-message">Write a message</label>
              <textarea aria-describedby={submitError ? "message-error" : undefined} className="min-h-11 max-h-32 flex-1 resize-y rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc] placeholder:text-[#6f7d94]" id="project-message" maxLength={5000} onChange={(event) => setMessageText(event.target.value)} placeholder="Write a message…" value={messageText} />
              <button aria-label="Send message" className="grid size-11 shrink-0 place-items-center rounded-lg bg-[#7868f9] text-white hover:bg-[#8c7bff] disabled:cursor-not-allowed disabled:opacity-50" disabled={busy || !messageText.trim()} type="submit"><Send size={16} /></button>
            </form>
          )}
          {submitError && <p className="mt-2 text-xs text-[#ffb9c6]" id="message-error" role="alert">{submitError}</p>}
        </div>
      </section>

      <aside className="space-y-4">
        <section className="rounded-xl border border-[#26344a] bg-[#121a29] p-5"><h2 className="text-sm font-bold text-[#eff4ff]">Conversation guide</h2><ul className="mt-3 list-disc space-y-2 pl-4 text-xs leading-5 text-[#8c9ab2]"><li>Keep each message focused on project work.</li><li>Use the Tasks tab to track assignments and deadlines.</li><li>Use Decisions to record choices the team needs to revisit.</li></ul></section>
        {!isConnected && <p className="rounded-lg border border-[#6b3347] bg-[#3d1f2c] px-4 py-3 text-xs leading-5 text-[#ffd0d8]" role="status">Live updates are disconnected. The chat will catch up from the server when the connection returns.</p>}
      </aside>
      {taskSource && <MessageTaskDialog key={taskSource.id} message={taskSource} onClose={() => setTaskSource(null)} project={project} />}
      {extractionProposals && <AIExtractionReview key={JSON.stringify(extractionProposals.map((item) => item.source.id))} onClose={() => setExtractionProposals(null)} project={project} proposals={extractionProposals} />}
    </div>
  );
}

function MessageSquarePlaceholder() {
  return <span aria-hidden="true" className="mx-auto grid size-10 place-items-center rounded-xl bg-[#29264c] text-lg text-[#aba2ff]">…</span>;
}
