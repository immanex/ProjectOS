import { useQuery } from "@tanstack/react-query";
import { getSupabaseClient } from "@/lib/supabase";

export type WorkspaceMember = { id: string; display_name: string; role: string };

export const roleNames: Record<string, string> = { owner: "Owner", admin: "Admin", member: "Member" };

const roleOrder: Record<string, number> = { owner: 0, admin: 1, member: 2 };

/** The owner first, then admins, then everyone else, each by name. */
export function byRole(a: WorkspaceMember, b: WorkspaceMember) {
  return (roleOrder[a.role] ?? 3) - (roleOrder[b.role] ?? 3) || a.display_name.localeCompare(b.display_name);
}

export const workspaceMembersKey = (workspaceId: string | null | undefined) => ["workspace-members", workspaceId] as const;

/** Everyone in the workspace and their role. */
export function useWorkspaceMembers(workspaceId: string | null | undefined) {
  return useQuery({
    queryKey: workspaceMembersKey(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: async () => {
      const client = getSupabaseClient();
      const { data: memberRows, error: memberError } = await client
        .from("workspace_members")
        .select("user_id, role")
        .eq("workspace_id", workspaceId!);
      if (memberError) throw memberError;
      const rows = memberRows as { user_id: string; role: string }[];
      if (rows.length === 0) return [] as WorkspaceMember[];
      const { data: profiles, error: profileError } = await client
        .from("profiles")
        .select("id, display_name")
        .in("id", rows.map((r) => r.user_id));
      if (profileError) throw profileError;
      const names = new Map((profiles as { id: string; display_name: string }[]).map((p) => [p.id, p.display_name]));
      return rows.map((r) => ({
        id: r.user_id,
        display_name: names.get(r.user_id) ?? "Workspace member",
        role: r.role,
      })) as WorkspaceMember[];
    },
  });
}

/**
 * The token from create_workspace_invitation. The function returns a table, so the API answers with a list of one
 * row; a single row is accepted too.
 */
export function invitationToken(data: unknown): string | null {
  const row: unknown = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object" || !("invitation_token" in row)) return null;
  return typeof row.invitation_token === "string" && row.invitation_token ? row.invitation_token : null;
}
