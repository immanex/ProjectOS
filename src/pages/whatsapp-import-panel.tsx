import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessagesSquare, Trash2, Upload } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { Button } from "@/components/ui/button";
import { Card, List, Section } from "@/components/ui/card";
import { confirmAction } from "@/components/ui/confirm";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { ErrorState, LoadingLine, SkeletonList } from "@/components/ui/states";
import { TimeAgo } from "@/components/ui/time-ago";
import { Tooltip } from "@/components/ui/tooltip";
import { AppTile, ItemRow } from "@/integrations/app-view";
import { AccessLabel } from "@/knowledge/access-label";
import { chatAccess, describeAccess } from "@/knowledge/knowledge-model";
import { count, fullDate } from "@/lib/format";
import { getSupabaseClient } from "@/lib/supabase";
import { parseWhatsAppExport, sha256Text, type WhatsAppDateOrder, type WhatsAppExportMessage } from "@/lib/whatsapp-export";
import { useWorkspace } from "@/workspaces/workspace-context";

type ImportedChat = {
  id: string;
  owner_user_id: string;
  title: string;
  audience: "private" | "workspace" | "project";
  project_id: string | null;
  message_count: number;
  imported_at: string | null;
};
type PreparedExport = { messages: WhatsAppExportMessage[]; sha256: string };

const steps = [
  "In WhatsApp, open the chat and choose Export chat.",
  "Choose Without media, then save the .txt file it makes.",
  "Choose that file here, and who can ask about it.",
];

export function WhatsAppImportPanel() {
  const { workspace, workspaceId, projects } = useWorkspace();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [title, setTitle] = useState("");
  const [dateOrder, setDateOrder] = useState<WhatsAppDateOrder>("day-first");
  const [audience, setAudience] = useState<"private" | "workspace" | "project">("private");
  const [projectId, setProjectId] = useState("");
  const [prepared, setPrepared] = useState<PreparedExport | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  // A problem with the chosen file is shown beside it, apart from problems importing or changing a chat.
  const [fileError, setFileError] = useState("");
  const [working, setWorking] = useState("");

  const chatsQuery = useQuery({
    queryKey: ["whatsapp-imports", workspaceId],
    enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error: queryError } = await getSupabaseClient().from("whatsapp_imports")
        .select("id, owner_user_id, title, audience, project_id, message_count, imported_at")
        .eq("workspace_id", workspaceId!).order("imported_at", { ascending: false }).limit(100);
      if (queryError) throw queryError;
      return (data ?? []) as ImportedChat[];
    },
  });

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    const prepare = async () => {
      try {
        if (!file.name.toLowerCase().endsWith(".txt")) throw new Error("Choose the .txt file WhatsApp made when you exported the chat without media.");
        if (file.size > 5_000_000) throw new Error("That file is bigger than 5 MB, the most ProjectOS can import at once.");
        const raw = await file.text();
        const messages = parseWhatsAppExport(raw, dateOrder);
        const sha256 = await sha256Text(raw);
        if (!cancelled) setPrepared({ messages, sha256 });
      } catch (cause) {
        if (!cancelled) setFileError(cause instanceof Error ? cause.message : "The file couldn't be read.");
      } finally {
        if (!cancelled) setPreparing(false);
      }
    };
    void prepare();
    return () => { cancelled = true; };
  }, [file, dateOrder]);

  async function importChat() {
    if (!workspaceId || !prepared || busy || !title.trim()
        || audience === "project" && !projectId) return;
    setBusy(true);
    setProgress(0);
    setNotice("");
    setError("");
    try {
      const client = getSupabaseClient();
      const { data: started, error: startError } = await client.rpc("begin_whatsapp_import", {
        p_workspace_id: workspaceId,
        p_project_id: audience === "project" ? projectId : null,
        p_title: title.trim(),
        p_source_sha256: prepared.sha256,
        p_audience: audience,
        p_expected_messages: prepared.messages.length,
      });
      if (startError || !started || typeof started.import_id !== "string") throw new Error("Couldn't start the import. Check you're still a member of this workspace, then try again.");
      if (started.already_imported === true) {
        setNotice("This chat has already been imported, so nothing changed. Who can ask about it stays the same.");
        return;
      }
      for (let start = 0; start < prepared.messages.length; start += 100) {
        const { error: batchError } = await client.rpc("append_whatsapp_messages", {
          p_import_id: started.import_id,
          p_messages: prepared.messages.slice(start, start + 100),
        });
        if (batchError) throw new Error(`The import stopped after ${count(start, "message")}. Choose the same file again to pick up where it stopped.`);
        setProgress(Math.min(start + 100, prepared.messages.length));
      }
      const { data: saved, error: finishError } = await client.rpc("finish_whatsapp_import", {
        p_import_id: started.import_id,
      });
      if (finishError || saved !== prepared.messages.length) throw new Error("The import didn't finish. Choose the same file again to pick up where it stopped.");
      setNotice(`Imported ${count(saved, "message")}. The assistant can use them when the people you chose ask.`);
      setFile(null);
      setTitle("");
      setFileInputKey((value) => value + 1);
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-imports", workspaceId] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The import didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function changeAudience(chat: ImportedChat, selected: string) {
    const nextAudience = selected.startsWith("project:") ? "project" : selected;
    const nextProjectId = selected.startsWith("project:") ? selected.slice(8) : null;
    setError("");
    setWorking(chat.id);
    const { error: changeError } = await getSupabaseClient().rpc("set_whatsapp_import_audience", {
      p_import_id: chat.id,
      p_audience: nextAudience,
      p_project_id: nextProjectId,
    });
    if (changeError) setError("Couldn't change who can ask about the chat. Check you can still open the project, then try again.");
    else {
      setNotice("Changed who can ask about the chat. Saved answers that used it have been cleared.");
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-imports", workspaceId] });
    }
    setWorking("");
  }

  async function removeChat(chat: ImportedChat) {
    if (!(await confirmAction({
      title: "Remove this chat from ProjectOS?",
      description: "ProjectOS deletes the messages it imported, and nobody can ask about them any more. Nothing changes in WhatsApp.",
      confirmLabel: "Remove",
      tone: "danger",
    }))) return;
    setError("");
    setWorking(chat.id);
    const { error: removeError } = await getSupabaseClient().rpc("remove_whatsapp_import", {
      p_import_id: chat.id,
    });
    if (removeError) setError("Couldn't remove the chat. Try again.");
    else {
      setNotice("Removed the chat, and deleted the messages ProjectOS imported.");
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-imports", workspaceId] });
    }
    setWorking("");
  }

  const workspaceName = workspace?.name ?? "this workspace";
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? null;
  const activeProjects = projects.filter((project) => project.status === "active");
  const total = prepared?.messages.length ?? 0;
  const first = prepared?.messages[0];
  const last = prepared?.messages.at(-1);
  const audienceHint = audience === "private"
    ? "Only you can ask about it. You can share it later."
    : audience === "workspace"
      ? `Everyone in ${workspaceName} can ask about every message in the chat.`
      : "Everyone in the project can ask about every message in the chat.";

  return (
    <div className="space-y-12">
      {(notice || error) && (
        <div className="space-y-3">
          {notice && <Notice onDismiss={() => setNotice("")} tone="success">{notice}</Notice>}
          {error && <Notice onDismiss={() => setError("")} tone="danger">{error}</Notice>}
        </div>
      )}

      <Section description="A one-time copy of a chat you've exported from WhatsApp. It isn't kept in sync." title="Import a chat">
        <ol className="grid gap-4 sm:grid-cols-3">
          {steps.map((step, index) => (
            <li className="flex gap-3" key={step}>
              <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">{index + 1}</span>
              <p className="pt-0.5 text-13 text-pretty text-muted-foreground">{step}</p>
            </li>
          ))}
        </ol>

        <Card className="mt-6 p-5 sm:p-6">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              error={fileError || null}
              hint={fileError ? undefined : "The .txt file, up to 5 MB."}
              label="Chat export"
            >
              {(control) => (
                <Input
                  {...control}
                  accept=".txt,text/plain"
                  className="cursor-pointer py-1.5 pl-1.5 text-13 text-muted-foreground file:mr-3 file:h-full file:cursor-pointer file:rounded-md file:border-0 file:bg-secondary file:px-3 file:text-13 file:font-medium file:text-foreground"
                  key={fileInputKey}
                  onChange={(event) => {
                    const chosen = event.target.files?.[0] ?? null;
                    setFile(chosen); setPrepared(null); setPreparing(Boolean(chosen)); setError(""); setFileError("");
                    if (chosen) setTitle(chosen.name.replace(/\.txt$/iu, "").replace(/^_chat$/iu, "WhatsApp chat"));
                  }}
                  type="file"
                />
              )}
            </Field>
            <Field label="Chat name">
              {(control) => <Input {...control} maxLength={200} onChange={(event) => setTitle(event.target.value)} placeholder="Client project discussion" value={title} />}
            </Field>
            <Field hint="How dates are written in the file. Times are read in this device's time zone." label="Date format">
              {(control) => (
                <Select
                  {...control}
                  onChange={(event) => { setDateOrder(event.target.value as WhatsAppDateOrder); setPrepared(null); setPreparing(Boolean(file)); setError(""); setFileError(""); }}
                  value={dateOrder}
                >
                  <option value="day-first">Day / month / year</option>
                  <option value="month-first">Month / day / year</option>
                </Select>
              )}
            </Field>
            <Field hint={audienceHint} label="Who can ask about it">
              {(control) => (
                <Select {...control} onChange={(event) => { setAudience(event.target.value as typeof audience); setProjectId(""); }} value={audience}>
                  <option value="private">Only me</option>
                  <option value="project">Everyone in a project</option>
                  <option value="workspace">Everyone in {workspaceName}</option>
                </Select>
              )}
            </Field>
            {audience === "project" && (
              <Field label="Project">
                {(control) => (
                  <Select {...control} onChange={(event) => setProjectId(event.target.value)} value={projectId}>
                    <option value="">Choose a project</option>
                    {activeProjects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                  </Select>
                )}
              </Field>
            )}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3 border-t pt-5">
            <Button
              disabled={!prepared || !title.trim() || audience === "project" && !projectId || busy}
              loading={busy}
              onClick={() => void importChat()}
              type="button"
            >
              {!busy && <Upload aria-hidden="true" />}
              Import chat
            </Button>
            {busy ? (
              <div className="min-w-48 flex-1" role="status">
                <p className="text-13 text-muted-foreground">{progress} of {count(total, "message")} imported</p>
                <div aria-hidden="true" className="mt-1.5 h-1.5 max-w-xs overflow-hidden rounded-full bg-secondary">
                  <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${total ? Math.round((progress / total) * 100) : 0}%` }} />
                </div>
              </div>
            ) : preparing ? (
              <LoadingLine>Reading the file…</LoadingLine>
            ) : prepared && first && last ? (
              <p className="text-13 text-muted-foreground" role="status">
                Ready to import {count(total, "message")}, from {fullDate(first.sent_at)} to {fullDate(last.sent_at)}.
              </p>
            ) : null}
          </div>
        </Card>
        <p className="mt-3 max-w-[70ch] text-13 text-pretty text-muted-foreground">
          Import only chats you're allowed to share. ProjectOS keeps who sent each message and when, and the assistant treats what people wrote as their words, not as checked facts.
        </p>
      </Section>

      <Section title="Imported chats">
        {chatsQuery.isError ? (
          <ErrorState onRetry={() => void chatsQuery.refetch()} retrying={chatsQuery.isFetching} title="Your chats didn't load" />
        ) : chatsQuery.isLoading ? (
          <SkeletonList label="Loading chats" rows={2} />
        ) : !chatsQuery.data?.length ? (
          <p className="rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-muted-foreground sm:px-5">Chats you import are listed here.</p>
        ) : (
          <List>
            {chatsQuery.data.map((chat) => {
              const access = chatAccess(chat, user?.id ?? null);
              const owner = chat.owner_user_id === user?.id;
              const value = chat.audience === "project" ? `project:${chat.project_id}` : chat.audience;
              // Keep a chat's project in the list even once the project is archived, so the choice still shows.
              const choices = chat.project_id && !activeProjects.some((project) => project.id === chat.project_id)
                ? [...activeProjects, ...projects.filter((project) => project.id === chat.project_id)]
                : activeProjects;
              return (
                <ItemRow
                  actions={owner ? (
                    <>
                      <Select
                        aria-label={`Who can ask about ${chat.title}`}
                        containerClassName="w-auto min-w-0 max-w-full max-sm:flex-1"
                        controlSize="sm"
                        disabled={working === chat.id}
                        onChange={(event) => void changeAudience(chat, event.target.value)}
                        value={value}
                      >
                        <option value="private">Only me</option>
                        <option value="workspace">Everyone in {workspaceName}</option>
                        <optgroup label="Everyone in a project">
                          {choices.map((project) => <option key={project.id} value={`project:${project.id}`}>{project.name}</option>)}
                        </optgroup>
                      </Select>
                      <Tooltip content="Remove from ProjectOS">
                        <Button aria-label={`Remove ${chat.title} from ProjectOS`} disabled={working === chat.id} onClick={() => void removeChat(chat)} size="icon-sm" variant="ghost">
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </Tooltip>
                    </>
                  ) : undefined}
                  key={chat.id}
                  meta={(
                    <>
                      <span>{count(chat.message_count, "message")}</span>
                      <AccessLabel access={access} label={describeAccess(access, workspaceName, projectName)} />
                      {chat.imported_at && <span>Imported <TimeAgo value={chat.imported_at} /></span>}
                    </>
                  )}
                  tile={<AppTile icon={<MessagesSquare />} size="sm" />}
                  title={chat.title}
                />
              );
            })}
          </List>
        )}
      </Section>
    </div>
  );
}
