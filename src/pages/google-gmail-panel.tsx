import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, LoaderCircle } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";

type Connection = { id: string; account_name: string | null; owner_user_id: string | null; status: string };
type Thread = { id: string; title: string; snippet: string; messageCount: number };
type Resource = { id: string; connection_id: string; display_name: string; canonical_url: string | null; index_status: string };
type Grant = { id: string; resource_id: string; audience: "workspace" | "project"; project_id: string | null };

export function GoogleGmailPanel() {
  const { workspaceId, projects } = useWorkspace();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [connectionId, setConnectionId] = useState("");
  const [query, setQuery] = useState("");
  const [threads, setThreads] = useState<Thread[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [audiences, setAudiences] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const connectionsQuery = useQuery({
    queryKey: ["gmail-connections", workspaceId], enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error: failure } = await getSupabaseClient().from("integration_connections")
        .select("id, account_name, owner_user_id, status")
        .eq("workspace_id", workspaceId!).eq("provider", "gmail").eq("status", "connected");
      if (failure) throw failure;
      return (data ?? []) as Connection[];
    },
  });
  const connections = connectionsQuery.data ?? [];
  const selectedId = connections.some((item) => item.id === connectionId) ? connectionId : connections[0]?.id ?? "";
  const selected = connections.find((item) => item.id === selectedId);
  const isOwner = selected?.owner_user_id === user?.id;

  const resourcesQuery = useQuery({
    queryKey: ["gmail-resources", workspaceId], enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error: failure } = await getSupabaseClient().from("integration_resources")
        .select("id, connection_id, display_name, canonical_url, index_status")
        .eq("workspace_id", workspaceId!).eq("resource_kind", "gmail_thread").eq("status", "available")
        .order("updated_at", { ascending: false }).limit(200);
      if (failure) throw failure;
      return (data ?? []) as Resource[];
    },
  });
  const resources = (resourcesQuery.data ?? []).filter((resource) => resource.connection_id === selectedId);
  const grantsQuery = useQuery({
    queryKey: ["gmail-grants", workspaceId], enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error: failure } = await getSupabaseClient().from("integration_resource_grants")
        .select("id, resource_id, audience, project_id").eq("workspace_id", workspaceId!);
      if (failure) throw failure;
      return (data ?? []) as Grant[];
    },
  });
  async function invoke(operation: string, extras: Record<string, unknown> = {}) {
    const { data, error: failure } = await getSupabaseClient().functions.invoke("google-gmail-api", {
      body: { workspaceId, connectionId: selectedId, operation, ...extras },
    });
    if (failure || data?.error) throw new Error(typeof data?.error === "string" ? data.error : "Gmail is unavailable.");
    return data as Record<string, unknown>;
  }
  async function connect() {
    if (!workspaceId) return;
    setBusy("connect"); setError("");
    try {
      const { data, error: failure } = await getSupabaseClient().functions.invoke("google-gmail-oauth-start", {
        body: { workspaceId },
      });
      if (failure || typeof data?.authorizationUrl !== "string") throw new Error("Gmail authorization could not start. Check OAuth setup.");
      window.location.assign(data.authorizationUrl);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not connect Gmail."); setBusy(""); }
  }
  async function search(append = false) {
    if (!selectedId || !query.trim()) return;
    setBusy("search"); setError(""); setNotice("");
    try {
      const data = await invoke("search_threads", {
        query: query.trim(), ...(append && nextPageToken ? { pageToken: nextPageToken } : {}),
      });
      const found = Array.isArray(data.threads) ? data.threads as Thread[] : [];
      setThreads((current) => append ? [...current, ...found] : found);
      setNextPageToken(typeof data.nextPageToken === "string" ? data.nextPageToken : null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Search failed."); }
    finally { setBusy(""); }
  }
  async function index(threadId: string) {
    setBusy(threadId); setError(""); setNotice("");
    try {
      const result = await invoke("index_thread", { threadId });
      setNotice(`${result.title as string} is ready for AI. It is private until you choose an audience.`);
      await queryClient.invalidateQueries({ queryKey: ["gmail-resources", workspaceId] });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Thread indexing failed."); }
    finally { setBusy(""); }
  }
  async function share(resource: Resource) {
    const selectedAudience = audiences[resource.id];
    if (!selectedAudience) return;
    setBusy(resource.id); setError("");
    const projectId = selectedAudience.startsWith("project:") ? selectedAudience.slice(8) : null;
    const { error: failure } = await getSupabaseClient().rpc("grant_integration_resource_access", {
      p_resource_id: resource.id, p_audience: projectId ? "project" : "workspace", p_project_id: projectId,
    });
    if (failure) setError("Gmail thread could not be shared. Check your connection ownership and project access.");
    else {
      setNotice(`${resource.display_name} is now available to the selected audience in AI answers.`);
      await queryClient.invalidateQueries({ queryKey: ["gmail-grants", workspaceId] });
    }
    setBusy("");
  }
  async function revoke(grant: Grant) {
    setBusy(grant.id); setError("");
    const { error: failure } = await getSupabaseClient().rpc("revoke_integration_resource_access", {
      p_resource_id: grant.resource_id, p_audience: grant.audience, p_project_id: grant.project_id,
    });
    if (failure) setError("Gmail thread access could not be revoked.");
    else {
      setNotice("Gmail thread access revoked; saved AI answers using it were invalidated.");
      await queryClient.invalidateQueries({ queryKey: ["gmail-grants", workspaceId] });
    }
    setBusy("");
  }
  async function remove(resource: Resource) {
    if (!window.confirm(`Remove ${resource.display_name} from ProjectOS knowledge?`)) return;
    setBusy(resource.id); setError("");
    const { error: failure } = await getSupabaseClient().rpc("revoke_integration_resource", {
      p_resource_id: resource.id, p_status: "deleted",
    });
    if (failure) setError("Gmail thread could not be removed.");
    else {
      setNotice("Thread removed from the knowledge index.");
      await queryClient.invalidateQueries({ queryKey: ["gmail-resources", workspaceId] });
    }
    setBusy("");
  }
  async function disconnect() {
    if (!selected || !window.confirm(`Disconnect Gmail account ${selected.account_name ?? "this account"}?`)) return;
    setBusy("disconnect"); setError("");
    try {
      const result = await invoke("disconnect");
      setThreads([]); setNextPageToken(null);
      setNotice(result.remoteRevoked === true ? "Gmail disconnected and Google authorization revoked."
        : "Gmail disconnected locally. You can also remove ProjectOS access in Google Account settings.");
      await queryClient.invalidateQueries({ queryKey: ["gmail-connections", workspaceId] });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not disconnect Gmail."); }
    finally { setBusy(""); }
  }
  return <section className="mb-6 overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27344a] px-5 py-4">
      <div className="flex items-center gap-3"><Mail className="text-[#a99fff]" size={18} /><div><h2 className="text-sm font-bold text-white">Gmail knowledge</h2><p className="mt-1 text-xs text-[#8190a9]">Select conversations for AI. Mail stays private until you share an indexed thread.</p></div></div>
      <button className="rounded-lg bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50" disabled={Boolean(busy)} onClick={() => void connect()} type="button">Connect Gmail</button>
    </header>
    <div className="space-y-4 p-5">
      {connectionsQuery.isError && <p className="text-xs text-[#ffb9c6]">Gmail connections could not load.</p>}
      {connections.length > 0 && <div className="flex flex-wrap items-end gap-3"><label className="text-xs font-semibold text-[#c6d1e5]">Account<select className="mt-2 block rounded-lg border border-[#35445c] bg-[#0d1523] px-3 py-2 text-xs" onChange={(event) => { setConnectionId(event.target.value); setThreads([]); }} value={selectedId}>{connections.map((item) => <option key={item.id} value={item.id}>{item.account_name ?? "Gmail account"}</option>)}</select></label>{isOwner && <button className="rounded-lg border border-[#4b3644] px-3 py-2 text-xs text-[#f1c1cc]" disabled={Boolean(busy)} onClick={() => void disconnect()} type="button">Disconnect</button>}</div>}
      {connections.length === 0 && <p className="text-xs text-[#9aaac5]">No Gmail account connected. Connecting requests read-only email access from Google.</p>}
      {isOwner && <div className="rounded-lg border border-[#35445c] bg-[#0e1727] p-4"><label className="text-xs font-semibold text-[#c6d1e5]" htmlFor="gmail-search">Find email conversations</label><form className="mt-2 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void search(); }}><input className="min-w-56 flex-1 rounded-lg border border-[#35445c] bg-[#0d1523] px-3 py-2.5 text-sm text-white" id="gmail-search" maxLength={200} onChange={(event) => setQuery(event.target.value)} placeholder="Search subject, sender or Gmail terms" value={query} /><button className="rounded-lg bg-[#7868f9] px-4 py-2 text-xs font-bold text-white disabled:opacity-50" disabled={Boolean(busy) || query.trim().length < 2} type="submit">Search Gmail</button></form><p className="mt-2 text-xs text-[#8999b4]">Searching does not share mail with your team. Choose a conversation to index it.</p></div>}
      {threads.map((thread) => <article className="rounded-lg border border-[#35445c] bg-[#0e1727] p-4" key={thread.id}><p className="text-sm font-bold text-white">{thread.title}</p><p className="mt-1 text-xs text-[#9aaac5]">{thread.messageCount} messages · {thread.snippet}</p><button className="mt-3 rounded-lg border border-[#655aa0] px-3 py-2 text-xs font-bold text-[#e1dbff] disabled:opacity-50" disabled={Boolean(busy)} onClick={() => void index(thread.id)} type="button">{busy === thread.id ? <LoaderCircle className="inline animate-spin" size={13} /> : null} Index conversation for AI</button></article>)}
      {nextPageToken && <button className="text-xs font-bold text-[#c6bfff] underline" disabled={Boolean(busy)} onClick={() => void search(true)} type="button">Load more conversations</button>}
      {resourcesQuery.isError && <p className="text-xs text-[#ffb9c6]">Indexed conversations could not load.</p>}
      {resources.length > 0 && <h3 className="text-xs font-bold uppercase tracking-wider text-[#aab7d0]">Selected conversations</h3>}
      {resources.map((resource) => {
        const grants = (grantsQuery.data ?? []).filter((grant) => grant.resource_id === resource.id);
        return <article className="rounded-lg border border-[#35445c] bg-[#0e1727] p-4" key={resource.id}><p className="text-sm font-bold text-white">{resource.display_name}</p><p className="mt-1 text-xs text-[#9aaac5]">{resource.index_status === "indexed" ? "Ready for AI" : resource.index_status} · {grants.length ? "Shared with selected audiences" : "Private to connection owner"}</p>{isOwner && <div className="mt-3 flex flex-wrap gap-2"><select aria-label={`Audience for ${resource.display_name}`} className="rounded-lg border border-[#35445c] bg-[#0d1523] px-3 py-2 text-xs" onChange={(event) => setAudiences((current) => ({ ...current, [resource.id]: event.target.value }))} value={audiences[resource.id] ?? ""}><option value="">Choose audience</option><option value="workspace">Workspace</option>{projects.filter((project) => project.status === "active").map((project) => <option key={project.id} value={`project:${project.id}`}>{project.name}</option>)}</select><button className="rounded-lg border border-[#655aa0] px-3 py-2 text-xs text-[#e1dbff] disabled:opacity-50" disabled={Boolean(busy) || !audiences[resource.id]} onClick={() => void share(resource)} type="button">Share for AI</button><button className="rounded-lg border border-[#4b3644] px-3 py-2 text-xs text-[#f1c1cc] disabled:opacity-50" disabled={Boolean(busy)} onClick={() => void remove(resource)} type="button">Remove</button></div>}{grants.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{grants.map((grant) => <span className="rounded-full bg-[#263348] px-2.5 py-1 text-xs text-[#dce4f5]" key={grant.id}>{grant.audience === "workspace" ? "Workspace" : projects.find((project) => project.id === grant.project_id)?.name ?? "Project"}{isOwner && <button aria-label="Revoke Gmail share" className="ml-2 text-[#ffb9c6]" onClick={() => void revoke(grant)} type="button">×</button>}</span>)}</div>}</article>;
      })}
      {notice && <p className="text-xs text-[#a9e4d1]" role="status">{notice}</p>}{error && <p className="text-xs text-[#ffb9c6]" role="alert">{error}</p>}
    </div>
  </section>;
}
