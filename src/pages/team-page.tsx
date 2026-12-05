import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { UserMinus, UserPlus } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { List, Section } from "@/components/ui/card";
import { confirmAction } from "@/components/ui/confirm";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Page, PageHeader } from "@/components/ui/page-header";
import { ErrorState, SkeletonList } from "@/components/ui/states";
import { Badge } from "@/components/ui/status";
import { Tooltip } from "@/components/ui/tooltip";
import { count } from "@/lib/format";
import { getSupabaseClient } from "@/lib/supabase";
import { InviteDialog } from "@/team/invite-dialog";
import { byRole, roleNames, useWorkspaceMembers, workspaceMembersKey, type WorkspaceMember } from "@/team/team-data";
import { useWorkspace } from "@/workspaces/workspace-context";

const roles = [
  { key: "owner", name: "Owner", detail: "Everything an admin can do, plus changing roles and handing over ownership. Each workspace has one." },
  { key: "admin", name: "Admin", detail: "Invites and removes people, runs projects and changes workspace settings." },
  { key: "member", name: "Member", detail: "Works in the projects they can open: the chat, tasks, files, decisions and assistant." },
];

export default function TeamPage() {
  const { user } = useAuth();
  const { workspace, workspaceId, role } = useWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const membersQuery = useWorkspaceMembers(workspaceId);
  const [invite, setInvite] = useState({ open: false, key: 0 });
  const [actionError, setActionError] = useState("");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const isOwner = role === "owner";
  const isAdmin = role === "admin";
  const canInvite = isOwner || isAdmin;
  const workspaceName = workspace?.name ?? "this workspace";
  const members = [...(membersQuery.data ?? [])].sort(byRole);
  const nonOwnerMembers = members.filter((m) => m.role !== "owner");

  async function changeRole(member: WorkspaceMember, newRole: "admin" | "member") {
    if (!workspaceId) return;
    setBusyUserId(member.id);
    setActionError("");
    const { error } = await getSupabaseClient().rpc("change_workspace_member_role", {
      p_workspace_id: workspaceId,
      p_target_user_id: member.id,
      p_role: newRole,
    });
    setBusyUserId(null);
    if (error) {
      setActionError(`We couldn't change ${member.display_name}'s role. Check your access and try again.`);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: workspaceMembersKey(workspaceId) });
  }

  async function removeMember(member: WorkspaceMember) {
    if (!workspaceId) return;
    const removingSelf = member.id === user?.id;
    const confirmed = await confirmAction(removingSelf
      ? {
        title: `Leave ${workspaceName}?`,
        description: "You'll lose access to its projects straight away, and you'll need a new invitation to come back.",
        confirmLabel: "Leave workspace",
        tone: "danger",
      }
      : {
        title: `Remove ${member.display_name}?`,
        description: `They'll no longer be able to open ${workspaceName} or any of its projects. You can invite them again later.`,
        confirmLabel: "Remove",
        tone: "danger",
      });
    if (!confirmed) return;
    setBusyUserId(member.id);
    setActionError("");
    const { error } = await getSupabaseClient().rpc("remove_workspace_member", {
      p_workspace_id: workspaceId,
      p_target_user_id: member.id,
    });
    setBusyUserId(null);
    if (error) {
      setActionError(`We couldn't remove ${member.display_name}. Check your access and try again.`);
      return;
    }
    if (removingSelf) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspaces"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-role", workspaceId] }),
      ]);
      navigate("/");
      return;
    }
    await queryClient.invalidateQueries({ queryKey: workspaceMembersKey(workspaceId) });
  }

  return (
    <Page>
      <PageHeader
        actions={canInvite && workspaceId ? (
          <Button onClick={() => setInvite((current) => ({ open: true, key: current.key + 1 }))}><UserPlus aria-hidden="true" />Invite someone</Button>
        ) : undefined}
        description={`The people in ${workspaceName}, and what each of them can do.`}
        title="Team"
      />
      {actionError && <Notice className="mb-6" onDismiss={() => setActionError("")} tone="danger">{actionError}</Notice>}

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start lg:gap-12">
        <div className="min-w-0">
          <Section
            description={membersQuery.data
              ? `${count(members.length, "person", "people")}${canInvite ? "" : ". Owners and admins can invite more."}`
              : undefined}
            title="Members"
          >
            {membersQuery.isPending ? (
              <SkeletonList label="Loading members" rows={4} />
            ) : membersQuery.isError ? (
              <ErrorState onRetry={() => void membersQuery.refetch()} retrying={membersQuery.isFetching} title="Members didn't load" />
            ) : (
              <List>
                {members.map((member) => {
                  const isSelf = member.id === user?.id;
                  const isOwnerMember = member.role === "owner";
                  return (
                    <MemberRow
                      busy={busyUserId === member.id}
                      canChangeRole={!isOwnerMember && isOwner}
                      canRemove={!isOwnerMember && !isSelf && (isOwner || isAdmin)}
                      isSelf={isSelf}
                      key={member.id}
                      member={member}
                      onRemove={() => void removeMember(member)}
                      onRole={(next) => void changeRole(member, next)}
                      showActions={canInvite}
                    />
                  );
                })}
              </List>
            )}
          </Section>

          {isOwner && workspaceId && nonOwnerMembers.length > 0 && (
            <TransferOwnership candidates={nonOwnerMembers} workspaceId={workspaceId} workspaceName={workspaceName} />
          )}
        </div>

        <aside aria-labelledby="roles-heading" className="mt-12 lg:mt-0">
          <h2 className="mb-3 text-15 font-semibold tracking-[-0.01em]" id="roles-heading">What each role can do</h2>
          <dl className="divide-y rounded-xl border bg-card shadow-xs">
            {roles.map((item) => (
              <div className="px-4 py-3.5" key={item.key}>
                <dt className="flex items-center gap-2 text-sm font-medium">{item.name}{role === item.key && <Badge tone="brand">Your role</Badge>}</dt>
                <dd className="mt-0.5 text-13 text-pretty text-muted-foreground">{item.detail}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-13 text-pretty text-muted-foreground">Private projects are open only to the people added to them, whatever their role.</p>
        </aside>
      </div>

      {canInvite && workspaceId && (
        <InviteDialog
          key={invite.key}
          onOpenChange={(isOpen) => setInvite((current) => ({ ...current, open: isOpen }))}
          open={invite.open}
          workspaceId={workspaceId}
          workspaceName={workspaceName}
        />
      )}
    </Page>
  );
}

type MemberRowProps = {
  member: WorkspaceMember;
  isSelf: boolean;
  canChangeRole: boolean;
  canRemove: boolean;
  /** Keeps the role column lined up when some rows have a remove button and others don't. */
  showActions: boolean;
  busy: boolean;
  onRole: (role: "admin" | "member") => void;
  onRemove: () => void;
};

function MemberRow({ member, isSelf, canChangeRole, canRemove, showActions, busy, onRole, onRemove }: MemberRowProps) {
  return (
    <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
      <Avatar name={member.display_name} />
      {/* On a phone the role sits under the name, so neither has to be cut short. */}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:gap-3">
        <p className="w-full min-w-0 truncate text-sm font-medium sm:flex-1">
          {member.display_name}
          {isSelf && <span className="font-normal text-muted-foreground"> (you)</span>}
        </p>
        {canChangeRole ? (
          <Select
            aria-label={`Role for ${member.display_name}`}
            containerClassName="w-32 shrink-0"
            controlSize="sm"
            disabled={busy}
            onChange={(event) => onRole(event.target.value as "admin" | "member")}
            value={member.role}
          >
            <option value="admin">Admin</option>
            <option value="member">Member</option>
          </Select>
        ) : (
          <span className="shrink-0 text-13 text-muted-foreground sm:w-32 sm:pl-3">{roleNames[member.role] ?? "Member"}</span>
        )}
      </div>
      {showActions && (canRemove ? (
        <Tooltip content="Remove from workspace">
          <Button aria-label={`Remove ${member.display_name}`} className="text-subtle-foreground hover:text-danger" disabled={busy} loading={busy} onClick={onRemove} size="icon" variant="ghost">
            {!busy && <UserMinus aria-hidden="true" />}
          </Button>
        </Tooltip>
      ) : (
        <span aria-hidden="true" className="size-9 shrink-0 pointer-coarse:size-10" />
      ))}
    </li>
  );
}

function TransferOwnership({ workspaceId, workspaceName, candidates }: { workspaceId: string; workspaceName: string; candidates: WorkspaceMember[] }) {
  const queryClient = useQueryClient();
  const [transferUserId, setTransferUserId] = useState("");
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState("");

  async function transferOwnership() {
    if (!transferUserId) return;
    const transferTarget = candidates.find((m) => m.id === transferUserId);
    const confirmed = await confirmAction({
      title: `Make ${transferTarget?.display_name ?? "this member"} the owner?`,
      description: `You'll become a member of ${workspaceName}. Only the new owner can change roles or hand ownership back.`,
      confirmLabel: "Transfer ownership",
      tone: "danger",
    });
    if (!confirmed) return;
    setTransferring(true);
    setTransferError("");
    const { error } = await getSupabaseClient().rpc("transfer_workspace_owner", {
      p_workspace_id: workspaceId,
      p_new_owner_id: transferUserId,
    });
    setTransferring(false);
    if (error) {
      setTransferError("We couldn't transfer ownership. Make sure they're still in the workspace and try again.");
      return;
    }
    setTransferUserId("");
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["workspaces"] }),
      queryClient.invalidateQueries({ queryKey: ["workspace-role", workspaceId] }),
      queryClient.invalidateQueries({ queryKey: workspaceMembersKey(workspaceId) }),
    ]);
  }

  return (
    <Section className="mt-12" description="Make someone else the owner. You'll become a member, and only they can make you an admin again." title="Hand over ownership">
      <Field error={transferError} label="New owner">
        {(control) => (
          <div className="flex flex-wrap gap-2">
            <Select {...control} containerClassName="min-w-0 flex-1 sm:max-w-xs" disabled={transferring} onChange={(event) => setTransferUserId(event.target.value)} value={transferUserId}>
              <option value="">Choose a member</option>
              {candidates.map((m) => <option key={m.id} value={m.id}>{m.display_name} · {roleNames[m.role] ?? "Member"}</option>)}
            </Select>
            <Button disabled={!transferUserId} loading={transferring} onClick={() => void transferOwnership()} variant="outline">Transfer ownership</Button>
          </div>
        )}
      </Field>
    </Section>
  );
}
