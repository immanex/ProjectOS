import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { UserMinus, UserPlus, Users } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/auth-context";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";

type Member = { id: string; display_name: string; role: string };

export default function ProjectMembersDialog({ onClose }: { onClose: () => void }) {
  const project = useProject();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selectedUserId, setSelectedUserId] = useState("");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [requestError, setRequestError] = useState("");

  const membersQuery = useQuery({
    queryKey: ["project-members", project.id],
    queryFn: async () => {
      const client = getSupabaseClient();
      const [projectMembers, workspaceMembers] = await Promise.all([
        client.from("project_members").select("user_id").eq("project_id", project.id),
        client.from("workspace_members").select("user_id, role").eq("workspace_id", project.workspace_id),
      ]);
      if (projectMembers.error) throw projectMembers.error;
      if (workspaceMembers.error) throw workspaceMembers.error;
      const projectUserIds = new Set((projectMembers.data as { user_id: string }[]).map((row) => row.user_id));
      const workspaceRows = workspaceMembers.data as { user_id: string; role: string }[];
      if (workspaceRows.length === 0) return { members: [] as Member[], candidates: [] as Member[] };
      const { data, error } = await client.from("profiles").select("id, display_name").in("id", workspaceRows.map((row) => row.user_id));
      if (error) throw error;
      const names = new Map((data as { id: string; display_name: string }[]).map((row) => [row.id, row.display_name]));
      const people = workspaceRows.map((row) => ({
        id: row.user_id,
        display_name: names.get(row.user_id) ?? "Workspace member",
        role: row.role,
      }));
      return {
        members: people.filter((person) => projectUserIds.has(person.id)),
        candidates: people.filter((person) => !projectUserIds.has(person.id) && person.id !== user?.id),
      };
    },
  });

  async function refreshMembershipData() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["project-members", project.id] }),
      queryClient.invalidateQueries({ queryKey: ["project-participants", project.id] }),
      queryClient.invalidateQueries({ queryKey: ["projects", project.workspace_id] }),
    ]);
  }

  async function addMember() {
    if (!selectedUserId) return;
    setBusyUserId(selectedUserId);
    setRequestError("");
    const { error } = await getSupabaseClient().rpc("add_project_member", {
      p_project_id: project.id,
      p_target_user_id: selectedUserId,
    });
    setBusyUserId(null);
    if (error) {
      setRequestError("We couldn't add that member. They may no longer belong to this workspace.");
      return;
    }
    setSelectedUserId("");
    await refreshMembershipData();
  }

  async function removeMember(member: Member) {
    const removingSelf = member.id === user?.id;
    const prompt = removingSelf
      ? "Remove your access to this private project? You will leave this project immediately."
      : `Remove ${member.display_name}'s access to this private project?`;
    if (!window.confirm(prompt)) return;
    setBusyUserId(member.id);
    setRequestError("");
    const { error } = await getSupabaseClient().rpc("remove_project_member", {
      p_project_id: project.id,
      p_target_user_id: member.id,
    });
    setBusyUserId(null);
    if (error) {
      setRequestError("We couldn't remove that member. Check your access and try again.");
      return;
    }
    if (removingSelf) {
      queryClient.removeQueries({ predicate: (query) => query.queryKey.includes(project.id) });
      onClose();
      navigate("/");
      return;
    }
    await refreshMembershipData();
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#030711cc] p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section aria-labelledby="project-members-title" aria-modal="true" className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#35445c] bg-[#151f31] p-6 shadow-2xl" role="dialog">
        <div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-[#29264c] text-[#aba2ff]"><Users size={19} /></span><div><h2 className="text-xl font-extrabold text-white" id="project-members-title">Private project members</h2><p className="mt-0.5 text-xs text-[#8c9ab2]">Only these workspace members can open this project.</p></div></div>
        {requestError && <p className="mt-4 rounded-lg border border-[#743749] bg-[#3d1f2c] px-3 py-2 text-sm text-[#ffd0d8]" role="alert">{requestError}</p>}
        {membersQuery.isLoading && <p className="py-7 text-center text-sm text-[#8c9ab2]" role="status">Loading members…</p>}
        {membersQuery.isError && <div className="mt-4 rounded-lg border border-[#743749] bg-[#3d1f2c] p-3 text-sm text-[#ffd0d8]" role="alert">Members couldn't load. <button className="ml-2 font-bold underline" onClick={() => void membersQuery.refetch()} type="button">Try again</button></div>}
        {membersQuery.data && <>
          <ul aria-label="Current project members" className="mt-5 divide-y divide-[#2b3850] rounded-lg border border-[#2b3850]">
            {membersQuery.data.members.map((member) => (
              <li className="flex items-center gap-3 px-3 py-3" key={member.id}>
                <span className="grid size-8 place-items-center rounded-full bg-[#3f4784] text-xs font-bold text-white">{member.display_name.slice(0, 1).toUpperCase()}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-white">{member.display_name}{member.id === user?.id ? " (you)" : ""}</span><span className="text-[10px] capitalize text-[#8796ae]">{member.role}</span></span>
                <button aria-label={`Remove ${member.display_name}`} className="rounded-md p-2 text-[#8796ae] hover:bg-[#442f46] hover:text-[#ffb3c0] disabled:opacity-50" disabled={busyUserId === member.id} onClick={() => void removeMember(member)} type="button"><UserMinus size={15} /></button>
              </li>
            ))}
            {membersQuery.data.members.length === 0 && <li className="px-4 py-5 text-center text-xs text-[#8c9ab2]">No explicit project members are listed.</li>}
          </ul>
          <div className="mt-5 border-t border-[#2b3850] pt-5">
            <label className="block text-xs font-semibold text-[#b7c5d8]">Add a workspace member<select className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc]" onChange={(event) => setSelectedUserId(event.target.value)} value={selectedUserId}><option value="">Select a member</option>{membersQuery.data.candidates.map((member) => <option key={member.id} value={member.id}>{member.display_name} · {member.role}</option>)}</select></label>
            <button className="mt-3 inline-flex items-center gap-2 rounded-lg bg-[#7868f9] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#8c7bff] disabled:opacity-50" disabled={!selectedUserId || busyUserId !== null} onClick={() => void addMember()} type="button"><UserPlus size={14} />{busyUserId === selectedUserId ? "Adding…" : "Add member"}</button>
            {membersQuery.data.candidates.length === 0 && <p className="mt-2 text-xs text-[#8190a9]">All other workspace members already have access.</p>}
          </div>
        </>}
        <div className="mt-5 flex justify-end"><button className="rounded-lg border border-[#34435d] px-4 py-2.5 text-sm font-semibold text-[#cbd5ed]" onClick={onClose} type="button">Close</button></div>
      </section>
    </div>
  );
}
