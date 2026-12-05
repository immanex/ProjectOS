import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { UserMinus } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/auth-context";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/components/ui/confirm";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { ErrorState, SkeletonList } from "@/components/ui/states";
import { Tooltip } from "@/components/ui/tooltip";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";

type Member = { id: string; display_name: string; role: string };

const roleNames: Record<string, string> = { owner: "Owner", admin: "Admin", member: "Member" };

/** Who can open a private project. Only offered to the workspace's owners and admins. */
export default function ProjectMembersDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const project = useProject();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const listId = useId();
  const [selectedUserId, setSelectedUserId] = useState("");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [requestError, setRequestError] = useState("");

  const membersQuery = useQuery({
    queryKey: ["project-members", project.id],
    enabled: open,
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
      setRequestError("We couldn't add them. They may no longer be in this workspace.");
      return;
    }
    setSelectedUserId("");
    await refreshMembershipData();
  }

  async function removeMember(member: Member) {
    const removingSelf = member.id === user?.id;
    const confirmed = await confirmAction(removingSelf
      ? {
        title: "Leave this project?",
        description: `You'll lose access to ${project.name} straight away. Someone still in it can add you back.`,
        confirmLabel: "Leave project",
        tone: "danger",
      }
      : {
        title: `Remove ${member.display_name}?`,
        description: `They won't be able to open ${project.name} any more.`,
        confirmLabel: "Remove",
        tone: "danger",
      });
    if (!confirmed) return;
    setBusyUserId(member.id);
    setRequestError("");
    const { error } = await getSupabaseClient().rpc("remove_project_member", {
      p_project_id: project.id,
      p_target_user_id: member.id,
    });
    setBusyUserId(null);
    if (error) {
      setRequestError("We couldn't remove them. Check your access and try again.");
      return;
    }
    if (removingSelf) {
      queryClient.removeQueries({ predicate: (query) => query.queryKey.includes(project.id) });
      onOpenChange(false);
      navigate("/");
      return;
    }
    await refreshMembershipData();
  }

  const data = membersQuery.data;

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        description={`${project.name} is private. Only the people listed here can open it.`}
        footer={<DialogClose asChild><Button variant="outline">Done</Button></DialogClose>}
        title="Project members"
      >
        {requestError && <Notice className="mb-4" tone="danger">{requestError}</Notice>}
        {membersQuery.isLoading && <SkeletonList label="Loading members" rows={3} />}
        {membersQuery.isError && <ErrorState onRetry={() => void membersQuery.refetch()} retrying={membersQuery.isFetching} title="Members didn't load" />}
        {data && (
          <>
            <h3 className="sr-only" id={listId}>Members</h3>
            {data.members.length > 0 ? (
              <ul aria-labelledby={listId} className="-mx-2">
                {data.members.map((member) => (
                  <li className="flex items-center gap-3 rounded-lg px-2 py-2" key={member.id}>
                    <Avatar name={member.display_name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {member.display_name}
                        {member.id === user?.id && <span className="font-normal text-muted-foreground"> (you)</span>}
                      </span>
                      <span className="block text-13 text-muted-foreground">{roleNames[member.role] ?? "Member"}</span>
                    </span>
                    <Tooltip content={member.id === user?.id ? "Leave" : "Remove"}>
                      <Button
                        aria-label={member.id === user?.id ? "Leave this project" : `Remove ${member.display_name}`}
                        className="text-subtle-foreground hover:text-danger"
                        disabled={busyUserId !== null}
                        loading={busyUserId === member.id}
                        onClick={() => void removeMember(member)}
                        size="icon"
                        variant="ghost"
                      >
                        {busyUserId !== member.id && <UserMinus aria-hidden="true" />}
                      </Button>
                    </Tooltip>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-lg border border-dashed px-4 py-5 text-center text-13 text-muted-foreground">No one is listed yet.</p>
            )}

            <div className="mt-5 border-t pt-5">
              {data.candidates.length > 0 ? (
                <Field label="Add someone from the workspace">
                  {(control) => (
                    <div className="flex gap-2">
                      <Select {...control} containerClassName="min-w-0 flex-1" onChange={(event) => setSelectedUserId(event.target.value)} value={selectedUserId}>
                        <option value="">Choose a person</option>
                        {data.candidates.map((member) => <option key={member.id} value={member.id}>{member.display_name} · {roleNames[member.role] ?? "Member"}</option>)}
                      </Select>
                      <Button disabled={!selectedUserId || busyUserId !== null} loading={busyUserId !== null && busyUserId === selectedUserId} onClick={() => void addMember()}>Add</Button>
                    </div>
                  )}
                </Field>
              ) : (
                <p className="text-13 text-muted-foreground">Everyone else in the workspace already has access.</p>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
