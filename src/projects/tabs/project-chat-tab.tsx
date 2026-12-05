import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ClipboardPlus, MessagesSquare, Trash2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { AskBox } from "@/ai/ask-box";
import { AssistantIcon } from "@/components/brand/assistant-icon";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/components/ui/confirm";
import { Checkbox } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { EmptyState, ErrorState, SkeletonList } from "@/components/ui/states";
import { Status } from "@/components/ui/status";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { clockTime, dayHeading, fullDateTime } from "@/lib/format";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";
import MessageTaskDialog, { type TaskSourceMessage } from "@/projects/message-task-dialog";
import AIExtractionReview, { type ExtractedProposal } from "@/projects/ai-extraction-review";
import { useWorkspace } from "@/workspaces/workspace-context";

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
const MAX_SELECTED = 10;
/** Messages from the same person this close together read as one. */
const RUN_GAP_MS = 5 * 60_000;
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
  if (status === 401) return "Your session has ended. Sign in again, then try once more.";
  if (status === 403) return "The assistant is turned off, or you no longer have access to this project.";
  if (status === 409) return "This project is archived, so nothing can be added to it.";
  if (status === 413) return "Those messages are too long to read together. Choose fewer.";
  if (status === 429) return "This workspace has reached its limit for the assistant. Try again later.";
  if (status === 400) return "Some of those messages changed or were deleted. Reload the chat and try again.";
  return "The assistant couldn't read those messages. Nothing was added to the project.";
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

/** Days, each with its messages, and whether a message continues the one before it. */
function byDay(messages: Message[]) {
  const days: { key: string; label: string; items: { message: Message; continues: boolean }[] }[] = [];
  let previous: Message | null = null;
  for (const message of messages) {
    const label = dayHeading(message.created_at);
    let day = days.at(-1);
    if (!day || day.label !== label) {
      day = { key: message.id, label, items: [] };
      days.push(day);
      previous = null;
    }
    const continues = previous !== null && previous.sender_id === message.sender_id && !previous.deleted_at
      && new Date(message.created_at).getTime() - new Date(previous.created_at).getTime() < RUN_GAP_MS;
    day.items.push({ message, continues });
    previous = message;
  }
  return days;
}

const excerpt = (body: string, length = 48) => (body.length > length ? `${body.slice(0, length).trimEnd()}…` : body);

export default function ProjectChatTab({ currentUserId }: { currentUserId: string }) {
  const project = useProject();
  const { workspace } = useWorkspace();
  const queryClient = useQueryClient();
  const logRef = useRef<HTMLDivElement | null>(null);
  // Follow new messages only while the reader is already at the newest one.
  const followRef = useRef(true);
  const errorId = useId();
  const [connection, setConnection] = useState("Connecting");
  const [messageText, setMessageText] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [busy, setBusy] = useState(false);
  const [taskSource, setTaskSource] = useState<TaskSourceMessage | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(() => new Set());
  const [extractBusy, setExtractBusy] = useState(false);
  const [extractError, setExtractError] = useState("");
  const [extractionProposals, setExtractionProposals] = useState<ExtractedProposal[] | null>(null);
  const messagesKey = useMemo(() => ["project-messages", project.id] as const, [project.id]);

  const messagesQuery = useQuery({
    queryKey: messagesKey,
    queryFn: () => fetchProjectMessages(project.id),
  });
  const messages = useMemo(() => messagesQuery.data ?? [], [messagesQuery.data]);
  const senderIds = useMemo(() => [...new Set(messages.map((message) => message.sender_id))].sort(), [messages]);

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
    const log = logRef.current;
    if (log && followRef.current) log.scrollTop = log.scrollHeight;
  }, [messages.length]);

  async function sendMessage() {
    const body = messageText.trim();
    if (!body || body.length > 5000 || project.status !== "active") return;
    setBusy(true);
    setSubmitError("");
    const { error } = await getSupabaseClient().from("messages").insert({ project_id: project.id, body });
    setBusy(false);
    if (error) {
      setSubmitError("Your message wasn't sent. Check your connection and access to the project, then try again.");
      return;
    }
    setMessageText("");
    followRef.current = true;
    await messagesQuery.refetch();
  }

  async function deleteMessage(message: Message) {
    const confirmed = await confirmAction({
      title: "Delete this message?",
      description: "Everyone in the project will see that a message was deleted, but not what it said.",
      confirmLabel: "Delete message",
      tone: "danger",
    });
    if (!confirmed) return;
    const { data, error } = await getSupabaseClient().from("messages")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", message.id)
      .eq("project_id", project.id)
      .select("id")
      .maybeSingle();
    if (error || !data) {
      setSubmitError("We couldn't delete that message. It may already be gone.");
      return;
    }
    setSelectedMessageIds((current) => {
      const next = new Set(current);
      next.delete(message.id);
      return next;
    });
    await messagesQuery.refetch();
  }

  function toggleSelected(messageId: string, selected: boolean) {
    setSelectedMessageIds((current) => {
      const next = new Set(current);
      if (selected) next.add(messageId);
      else next.delete(messageId);
      return next;
    });
  }

  function stopSelecting() {
    setSelecting(false);
    setSelectedMessageIds(new Set());
    setExtractError("");
  }

  async function extractActions() {
    if (selectedMessageIds.size === 0 || selectedMessageIds.size > MAX_SELECTED || extractBusy) return;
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
      setSelecting(false);
    } catch (error) {
      setExtractError(error instanceof Error && error.message === "INVALID_AI_EXTRACTION"
        ? "The assistant's suggestions couldn't be checked, so nothing was added. Try again."
        : safeExtractionError(error));
    } finally {
      setExtractBusy(false);
    }
  }

  const active = project.status === "active";
  const canFind = active && !workspace?.assistant_disabled && messages.some((message) => !message.deleted_at);
  const authorOf = (message: Message) => profiles.get(message.sender_id)?.display_name ?? (message.sender_id === currentUserId ? "You" : "Someone in the project");
  const selectedCount = selectedMessageIds.size;

  return (
    <>
      <section aria-label="Project chat" className="flex h-[clamp(28rem,calc(100svh-20rem),60rem)] flex-col overflow-hidden rounded-xl border bg-card shadow-xs">
        <header className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2.5 sm:px-5">
          {selecting ? (
            <>
              <p className="text-13 font-medium" role="status">
                {selectedCount === 0 ? `Choose up to ${MAX_SELECTED} messages to look through` : `${selectedCount} of ${MAX_SELECTED} chosen`}
              </p>
              <div className="flex items-center gap-2">
                <Button disabled={extractBusy} onClick={stopSelecting} size="sm" variant="ghost">Cancel</Button>
                <Button disabled={selectedCount === 0} loading={extractBusy} onClick={() => void extractActions()} size="sm">
                  {!extractBusy && <AssistantIcon className="h-3.5" />}Find tasks and decisions
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-13 text-muted-foreground">
                <ConnectionStatus connection={connection} />
                <span>{project.visibility === "private" ? "Only people in this project can read it." : "Everyone in the workspace can read it."}</span>
              </p>
              {canFind && (
                <Button onClick={() => setSelecting(true)} size="sm" variant="outline">
                  <AssistantIcon className="h-3.5 text-brand" />Find tasks and decisions
                </Button>
              )}
            </>
          )}
        </header>
        {extractError && <Notice className="mx-4 mt-3" onDismiss={() => setExtractError("")} tone="danger">{extractError}</Notice>}
        {connection !== "SUBSCRIBED" && connection !== "Connecting" && (
          <p className="border-b bg-warning-soft px-4 py-2 text-13 text-pretty sm:px-5">New messages will appear when the connection returns. Nothing you've sent is lost.</p>
        )}

        {messagesQuery.isPending ? (
          <div className="flex-1 p-4"><SkeletonList label="Loading messages" rows={4} /></div>
        ) : messagesQuery.isError ? (
          <div className="flex-1 p-4"><ErrorState onRetry={() => void messagesQuery.refetch()} retrying={messagesQuery.isFetching} title="Messages didn't load" /></div>
        ) : messages.length === 0 ? (
          <div className="grid flex-1 place-items-center p-4">
            <EmptyState className="border-0" icon={<MessagesSquare />} title="Start the conversation">
              {active ? "Messages here stay with the project, so the team and the assistant can find them later." : "Nothing was said here before the project was archived."}
            </EmptyState>
          </div>
        ) : (
          <div
            aria-label="Messages"
            className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset sm:px-3"
            onScroll={(event) => {
              const log = event.currentTarget;
              followRef.current = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
            }}
            ref={logRef}
            role="log"
            tabIndex={0}
          >
            {byDay(messages).map((day) => (
              <div key={day.key}>
                {/* Messages pass under the day while it's pinned, so the band fades them out rather than cutting through them. */}
                <h2 className="sticky top-0 z-10 -mx-2 flex justify-center bg-linear-to-b from-card from-60% to-transparent px-2 pt-3 pb-2 sm:-mx-3 sm:px-3">
                  <span className="rounded-full border bg-card px-2.5 py-0.5 text-xs font-medium text-muted-foreground shadow-xs">{day.label}</span>
                </h2>
                <ul>
                  {day.items.map(({ message, continues }) => (
                    <MessageRow
                      active={active}
                      author={authorOf(message)}
                      continues={continues}
                      key={message.id}
                      message={message}
                      onCreateTask={() => setTaskSource({ id: message.id, body: message.body })}
                      onDelete={() => void deleteMessage(message)}
                      onSelect={(selected) => toggleSelected(message.id, selected)}
                      own={message.sender_id === currentUserId}
                      selectDisabled={extractBusy || (!selectedMessageIds.has(message.id) && selectedCount >= MAX_SELECTED)}
                      selected={selectedMessageIds.has(message.id)}
                      selecting={selecting}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        <div className="border-t bg-muted/40 p-3 sm:p-4">
          {active ? (
            <AskBox
              busy={busy}
              compact
              describedBy={submitError ? errorId : undefined}
              label="Write a message"
              maxLength={5000}
              onChange={setMessageText}
              onSubmit={() => void sendMessage()}
              placeholder="Write a message"
              submitLabel="Send"
              value={messageText}
            />
          ) : (
            <p className="text-13 text-muted-foreground">This project is archived, so the chat can be read but not added to.</p>
          )}
          {submitError && <p className="mt-2 text-13 font-medium text-danger" id={errorId} role="alert">{submitError}</p>}
        </div>
      </section>

      {taskSource && <MessageTaskDialog key={taskSource.id} message={taskSource} onClose={() => setTaskSource(null)} project={project} />}
      {extractionProposals && <AIExtractionReview key={JSON.stringify(extractionProposals.map((item) => item.source.id))} onClose={() => setExtractionProposals(null)} project={project} proposals={extractionProposals} />}
    </>
  );
}

function ConnectionStatus({ connection }: { connection: string }) {
  if (connection === "SUBSCRIBED") return <Status tone="success">Live</Status>;
  if (connection === "Connecting") return <Status pulse tone="neutral">Connecting</Status>;
  return <Status tone="warning">Reconnecting</Status>;
}

type MessageRowProps = {
  message: Message;
  author: string;
  own: boolean;
  /** Follows a message from the same person moments before, so the name and picture aren't repeated. */
  continues: boolean;
  active: boolean;
  selecting: boolean;
  selected: boolean;
  /** While the assistant is reading, or once as many as it can read are chosen. */
  selectDisabled: boolean;
  onSelect: (selected: boolean) => void;
  onCreateTask: () => void;
  onDelete: () => void;
};

function MessageRow({ message, author, own, continues, active, selecting, selected, selectDisabled, onSelect, onCreateTask, onDelete }: MessageRowProps) {
  const deleted = Boolean(message.deleted_at);
  const actions = active && !deleted && !selecting;
  // The lightest text doesn't keep its contrast on the tint of a chosen message.
  const timeTone = selected ? "text-muted-foreground" : "text-subtle-foreground";

  return (
    <li className={cn("group relative flex gap-3 rounded-lg px-2 py-1 transition-colors sm:px-3", !continues && "mt-3", selected ? "bg-accent/70" : "hover:bg-muted/60 focus-within:bg-muted/60")}>
      {selecting && (
        <label className="-my-1 -ml-1 grid w-7 shrink-0 cursor-pointer place-items-center self-stretch">
          {!deleted && (
            <Checkbox
              aria-label={`Choose ${author}'s message: ${excerpt(message.body)}`}
              checked={selected}
              disabled={selectDisabled}
              onChange={(event) => onSelect(event.target.checked)}
            />
          )}
        </label>
      )}
      <div className="w-8 shrink-0 pt-0.5">
        {continues ? (
          <time className={cn("block pt-0.5 text-right text-[0.6875rem] opacity-0 group-hover:opacity-100", timeTone)} dateTime={message.created_at} title={fullDateTime(message.created_at)}>
            {clockTime(message.created_at)}
          </time>
        ) : (
          <Avatar name={author} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {!continues && (
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-sm font-semibold">{author}</span>
            <time className={cn("text-xs", timeTone)} dateTime={message.created_at} title={fullDateTime(message.created_at)}>{clockTime(message.created_at)}</time>
          </p>
        )}
        <p className={cn("text-sm leading-6 text-pretty whitespace-pre-wrap wrap-anywhere", deleted && "text-muted-foreground italic")}>
          {deleted ? "This message was deleted." : message.body}
        </p>
      </div>
      {actions && (
        <div className="absolute -top-3 right-2 flex items-center gap-0.5 rounded-lg border bg-popover p-0.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:static pointer-coarse:self-start pointer-coarse:border-0 pointer-coarse:bg-transparent pointer-coarse:opacity-100 pointer-coarse:shadow-none">
          <Tooltip content="Create a task">
            <Button aria-label={`Create a task from ${own ? "your" : `${author}'s`} message`} className="size-7 text-muted-foreground pointer-coarse:size-9" onClick={onCreateTask} size="icon" variant="ghost">
              <ClipboardPlus aria-hidden="true" />
            </Button>
          </Tooltip>
          {own && (
            <Tooltip content="Delete">
              <Button aria-label="Delete your message" className="size-7 text-muted-foreground hover:text-danger pointer-coarse:size-9" onClick={onDelete} size="icon" variant="ghost">
                <Trash2 aria-hidden="true" />
              </Button>
            </Tooltip>
          )}
        </div>
      )}
    </li>
  );
}
