import { Plug, ShieldCheck } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";

type Connection = { id: string; provider: string; status: string; connected_at: string | null; last_sync_at: string | null };

export default function IntegrationsPage() {
  const { workspace, workspaceId, role } = useWorkspace();
  const canManage = role === "owner" || role === "admin";
  const connectionsQuery = useQuery({
    queryKey: ["integration-connections", workspaceId],
    enabled: Boolean(workspaceId && canManage),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("integration_connections")
        .select("id, provider, status, connected_at, last_sync_at")
        .eq("workspace_id", workspaceId!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as Connection[];
    },
  });

  return (
    <div className="mx-auto max-w-5xl">
      <section className="mb-7"><p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Connected workspace</p><h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">Integrations</h1><p className="mt-2 text-sm leading-6 text-[#8f9eb8]">Review the external services connected to {workspace?.name ?? "this workspace"}.</p></section>
      {!canManage && <div className="mb-5 flex gap-3 rounded-xl border border-[#35445c] bg-[#172137] p-4 text-xs leading-5 text-[#aebbd2]"><ShieldCheck className="shrink-0 text-[#9c8dff]" size={17} /><p>Only workspace owners and admins can view or manage integration connections.</p></div>}
      <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
        <header className="flex items-center gap-3 border-b border-[#27344a] px-5 py-4"><span className="grid size-9 place-items-center rounded-lg bg-[#29264c] text-[#aba2ff]"><Plug size={17} /></span><div><h2 className="text-sm font-bold text-[#eff4ff]">Workspace connections</h2><p className="mt-1 text-xs text-[#8190a9]">Provider credentials remain server-side.</p></div></header>
        <div className="p-5">
          {!canManage ? <p className="text-sm text-[#8c9ab2]">Connection details are not available for your workspace role.</p> : null}
          {canManage && connectionsQuery.isLoading && <p className="text-sm text-[#8c9ab2]" role="status">Loading connections…</p>}
          {canManage && connectionsQuery.isError && <p className="text-sm text-[#ffb9c6]" role="alert">Connections couldn't load. <button className="font-bold underline" onClick={() => void connectionsQuery.refetch()} type="button">Retry</button></p>}
          {canManage && !connectionsQuery.isLoading && !connectionsQuery.isError && (connectionsQuery.data?.length ?? 0) === 0 && <div className="rounded-lg border border-dashed border-[#34435d] py-12 text-center"><Plug className="mx-auto text-[#8e80e9]" size={23} /><p className="mt-3 text-sm font-semibold text-white">No integrations connected</p><p className="mt-1 text-xs text-[#8c9ab2]">Connection setup is not available in this build yet.</p></div>}
          {canManage && connectionsQuery.data?.map((connection) => <article className="flex flex-wrap items-center justify-between gap-3 border-b border-[#263246] py-3 last:border-0" key={connection.id}><div><p className="text-sm font-semibold capitalize text-white">{connection.provider}</p><p className="mt-1 text-xs text-[#8190a9]">{connection.last_sync_at ? `Last sync ${new Date(connection.last_sync_at).toLocaleString()}` : "No completed sync yet"}</p></div><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold capitalize ${connection.status === "connected" ? "bg-[#183c37] text-[#8bd8c7]" : "bg-[#303846] text-[#abb5c6]"}`}>{connection.status}</span></article>)}
        </div>
      </section>
    </div>
  );
}
