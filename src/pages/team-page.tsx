import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useWorkspace } from "@/workspaces/workspace-context";
import { getSupabaseClient } from "@/lib/supabase";

type Member = { id: string; display_name: string; role: string };

export default function TeamPage() {
  const { workspace, workspaceId, role } = useWorkspace();
  const membersQuery = useQuery({
    queryKey: ["workspace-team", workspaceId],
    enabled: Boolean(workspaceId),
    queryFn: async (): Promise<Member[]> => {
      const client = getSupabaseClient();
      const { data: memberRows, error } = await client.from("workspace_members")
        .select("user_id, role").eq("workspace_id", workspaceId!);
      if (error) throw error;
      if (!memberRows?.length) return [];
      const { data: profiles, error: profileError } = await client.from("profiles")
        .select("id, display_name").in("id", memberRows.map((row) => row.user_id));
      if (profileError) throw profileError;
      const names = new Map((profiles ?? []).map((profile) => [profile.id, profile.display_name]));
      return memberRows.map((row) => ({ id: row.user_id, role: row.role, display_name: names.get(row.user_id) ?? "Workspace member" }));
    },
  });
  const canManage = role === "owner" || role === "admin";

  return (
    <div className="mx-auto max-w-5xl">
      <section className="mb-7"><p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Workspace people</p><h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">Team</h1><p className="mt-2 text-sm leading-6 text-[#8f9eb8]">Members of {workspace?.name ?? "this workspace"} and their current roles.</p></section>
      <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
        <header className="flex items-center justify-between gap-4 border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Workspace members</h2>{canManage && <Link className="text-xs font-bold text-[#b9adff] underline" to="/settings">Manage team</Link>}</header>
        <div className="divide-y divide-[#263246] px-5">
          {membersQuery.isLoading && <p className="py-5 text-sm text-[#8c9ab2]" role="status">Loading members…</p>}
          {membersQuery.isError && <p className="py-5 text-sm text-[#ffb9c6]" role="alert">Team members could not load.</p>}
          {membersQuery.data?.map((member) => <article className="flex items-center justify-between gap-4 py-4" key={member.id}><p className="text-sm font-semibold text-white">{member.display_name}</p><span className="rounded-full bg-[#202a42] px-3 py-1 text-[10px] font-bold capitalize text-[#bcc8df]">{member.role}</span></article>)}
        </div>
      </section>
    </div>
  );
}
