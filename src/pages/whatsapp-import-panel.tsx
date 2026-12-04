import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, LoaderCircle, Trash2, Upload } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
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

const inputClass = "mt-2 w-full rounded-lg border border-[#35445c] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc]";

export function WhatsAppImportPanel() {
  const { workspaceId, projects } = useWorkspace();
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
        if (!file.name.toLowerCase().endsWith(".txt")) throw new Error("Select the .txt file from a WhatsApp chat export without media.");
        if (file.size > 5_000_000) throw new Error("The export is larger than 5 MB.");
        const raw = await file.text();
        const messages = parseWhatsAppExport(raw, dateOrder);
        const sha256 = await sha256Text(raw);
        if (!cancelled) setPrepared({ messages, sha256 });
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "The export could not be read.");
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
      if (startError || !started || typeof started.import_id !== "string") throw new Error("The chat import could not start. Check your workspace access and try again.");
      if (started.already_imported === true) {
        setNotice("This exact chat export is already imported. Its existing access settings were kept.");
        return;
      }
      for (let start = 0; start < prepared.messages.length; start += 100) {
        const { error: batchError } = await client.rpc("append_whatsapp_messages", {
          p_import_id: started.import_id,
          p_messages: prepared.messages.slice(start, start + 100),
        });
        if (batchError) throw new Error(`The import paused after ${start} messages. Choose the same file to resume it.`);
        setProgress(Math.min(start + 100, prepared.messages.length));
      }
      const { data: count, error: finishError } = await client.rpc("finish_whatsapp_import", {
        p_import_id: started.import_id,
      });
      if (finishError || count !== prepared.messages.length) throw new Error("The import did not finish. Choose the same file to resume it.");
      setNotice(`${count} messages imported. They can now be cited in authorized AI answers.`);
      setFile(null);
      setTitle("");
      setFileInputKey((value) => value + 1);
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-imports", workspaceId] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The chat import failed.");
    } finally {
      setBusy(false);
    }
  }

  async function changeAudience(chat: ImportedChat, selected: string) {
    const nextAudience = selected.startsWith("project:") ? "project" : selected;
    const nextProjectId = selected.startsWith("project:") ? selected.slice(8) : null;
    setError("");
    const { error: changeError } = await getSupabaseClient().rpc("set_whatsapp_import_audience", {
      p_import_id: chat.id,
      p_audience: nextAudience,
      p_project_id: nextProjectId,
    });
    if (changeError) setError("Chat access could not be changed. Check that you still own this import and can access the project.");
    else {
      setNotice("Chat access updated. Earlier saved AI answers were invalidated.");
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-imports", workspaceId] });
    }
  }

  async function removeChat(chat: ImportedChat) {
    if (!window.confirm(`Remove “${chat.title}” and its imported messages from ProjectOS?`)) return;
    setError("");
    const { error: removeError } = await getSupabaseClient().rpc("remove_whatsapp_import", {
      p_import_id: chat.id,
    });
    if (removeError) setError("The chat could not be removed. Check your access and try again.");
    else {
      setNotice("Imported chat removed. Its messages can no longer be retrieved by the AI.");
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-imports", workspaceId] });
    }
  }

  return (
    <section className="mb-6 overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
      <header className="border-b border-[#27344a] px-5 py-4">
        <div className="flex items-center gap-3"><BookOpen className="text-[#8bd8c7]" size={18} /><div><h2 className="text-sm font-bold text-white">WhatsApp chat exports</h2><p className="mt-1 text-xs text-[#8190a9]">Import an authorized .txt chat export. This is a one-time copy, not a live WhatsApp connection.</p></div></div>
      </header>
      <div className="space-y-4 p-5">
        <p className="text-xs leading-5 text-[#aab7cf]">In WhatsApp, open the chat, choose Export chat, and select Without media. Import only conversations you are allowed to share. ProjectOS records the sender and time of each message; imported content is treated as unverified source material.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-semibold text-[#c6d1e5]">Chat export (.txt)<input accept=".txt,text/plain" className={inputClass} key={fileInputKey} onChange={(event) => { const chosen = event.target.files?.[0] ?? null; setFile(chosen); setPrepared(null); setPreparing(Boolean(chosen)); setError(""); if (chosen) setTitle(chosen.name.replace(/\.txt$/iu, "").replace(/^_chat$/iu, "WhatsApp chat")); }} type="file" /></label>
          <label className="text-xs font-semibold text-[#c6d1e5]">Chat name<input className={inputClass} maxLength={200} onChange={(event) => setTitle(event.target.value)} placeholder="Client project discussion" value={title} /></label>
          <label className="text-xs font-semibold text-[#c6d1e5]">Date format in the export<select className={inputClass} onChange={(event) => { setDateOrder(event.target.value as WhatsAppDateOrder); setPrepared(null); setPreparing(Boolean(file)); setError(""); }} value={dateOrder}><option value="day-first">Day / month / year</option><option value="month-first">Month / day / year</option></select></label>
          <label className="text-xs font-semibold text-[#c6d1e5]">Who can ask about this chat?<select className={inputClass} onChange={(event) => { setAudience(event.target.value as typeof audience); setProjectId(""); }} value={audience}><option value="private">Only me</option><option value="project">A project</option><option value="workspace">Everyone in this workspace</option></select></label>
          {audience === "project" && <label className="text-xs font-semibold text-[#c6d1e5]">Project<select className={inputClass} onChange={(event) => setProjectId(event.target.value)} value={projectId}><option value="">Choose a project</option>{projects.filter((project) => project.status === "active").map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>}
        </div>
        {preparing && <p className="text-xs text-[#9aaac5]" role="status">Reading export…</p>}
        {prepared && <p className="text-xs text-[#a9e4d1]" role="status">Ready: {prepared.messages.length} messages · {new Date(prepared.messages[0].sent_at).toLocaleString()} to {new Date(prepared.messages.at(-1)!.sent_at).toLocaleString()}. Times are read in this device’s timezone.</p>}
        {audience !== "private" && <p className="text-xs text-[#e6dba5]">The selected audience will be able to ask the AI about every imported message in this chat.</p>}
        <button className="inline-flex items-center gap-2 rounded-lg bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50" disabled={!prepared || !title.trim() || audience === "project" && !projectId || busy} onClick={() => void importChat()} type="button">{busy ? <LoaderCircle className="animate-spin" size={15} /> : <Upload size={15} />}{busy ? `Importing ${progress} of ${prepared?.messages.length ?? 0}…` : "Import chat for AI"}</button>
        {notice && <p className="text-xs text-[#a9e4d1]" role="status">{notice}</p>}
        {error && <p className="text-xs text-[#ffb9c6]" role="alert">{error}</p>}
      </div>
      <div className="border-t border-[#27344a] px-5 py-4">
        <h3 className="text-xs font-bold text-[#dce4f5]">Imported chats</h3>
        {chatsQuery.isLoading && <p className="mt-3 text-xs text-[#9aaac5]">Loading chats…</p>}
        {chatsQuery.isError && <p className="mt-3 text-xs text-[#ffb9c6]">Chats could not load. <button className="underline" onClick={() => void chatsQuery.refetch()} type="button">Retry</button></p>}
        {chatsQuery.isSuccess && chatsQuery.data.length === 0 && <p className="mt-3 text-xs text-[#9aaac5]">No chat exports imported yet.</p>}
        <div className="mt-3 divide-y divide-[#263246]">
          {chatsQuery.data?.map((chat) => <div className="flex flex-wrap items-center justify-between gap-3 py-3" key={chat.id}>
            <div><p className="text-sm font-semibold text-white">{chat.title}</p><p className="mt-1 text-xs text-[#8c9ab2]">{chat.message_count} messages · {chat.audience === "project" ? projects.find((project) => project.id === chat.project_id)?.name ?? "Project" : chat.audience === "workspace" ? "Workspace" : "Only owner"}{chat.imported_at ? ` · imported ${new Date(chat.imported_at).toLocaleDateString()}` : ""}</p></div>
            {chat.owner_user_id === user?.id && <div className="flex flex-wrap items-center gap-2"><select aria-label={`Access for ${chat.title}`} className="rounded-lg border border-[#35445c] bg-[#0d1523] px-2 py-2 text-xs text-[#dce4f5]" onChange={(event) => void changeAudience(chat, event.target.value)} value={chat.audience === "project" ? `project:${chat.project_id}` : chat.audience}><option value="private">Only me</option><option value="workspace">Workspace</option>{projects.filter((project) => project.status === "active").map((project) => <option key={project.id} value={`project:${project.id}`}>Project: {project.name}</option>)}</select><button aria-label={`Remove ${chat.title}`} className="rounded-lg border border-[#4b3644] p-2 text-[#f1c1cc]" onClick={() => void removeChat(chat)} type="button"><Trash2 size={14} /></button></div>}
          </div>)}
        </div>
      </div>
    </section>
  );
}
