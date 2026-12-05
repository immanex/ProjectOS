import { useQuery } from "@tanstack/react-query";
import { fromCalendarRow, fromNotionRow, type ActionRecord, type CalendarRow, type NotionRow } from "@/actions/action-records";
import { getSupabaseClient } from "@/lib/supabase";

/* What Home reads. Every query is limited by the database to what you're allowed to see, and the secondary ones
   give up quietly, so one missing table never takes the whole page down. */

export type WorkspaceTask = {
  id: string;
  project_id: string;
  title: string;
  status: "todo" | "in_progress" | "in_review" | "completed";
  priority: "high" | "medium" | "low";
  deadline: string | null;
  assignee_id: string | null;
  /** Set for tasks that sync with Notion. */
  sync_status: string | null;
};

/** Every task you can see in the workspace. Projects you can't open are left out. */
export function useWorkspaceTasks(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace-tasks", workspaceId],
    enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("tasks")
        .select("id, project_id, title, status, priority, deadline, assignee_id, sync_status")
        .eq("workspace_id", workspaceId!)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data as WorkspaceTask[];
    },
  });
}

/** An action can still need you in any of these. Finished ones are listed on the Activity page. */
const UNFINISHED = ["pending_confirmation", "confirmed", "executing", "reconciliation_required"];

/** Actions you asked for that haven't finished: approvals still waiting, and results nobody has confirmed. */
export function useUnfinishedActions(workspaceId: string | null, userId: string | null) {
  return useQuery({
    queryKey: ["unfinished-actions", workspaceId, userId],
    enabled: Boolean(workspaceId && userId),
    // Approving and checking happen in the assistant, so look again each time Home is shown.
    staleTime: 0,
    queryFn: async (): Promise<ActionRecord[]> => {
      const client = getSupabaseClient();
      const [calendar, notion] = await Promise.all([
        client.from("external_action_requests")
          .select("id, input, status, result, safe_error_code, created_at, expires_at, project_id, operation")
          .eq("workspace_id", workspaceId!)
          .eq("requested_by", userId!)
          .in("status", UNFINISHED)
          .order("created_at", { ascending: false })
          .limit(20),
        client.from("integration_action_requests")
          .select("id, input, status, safe_error_code, created_at, provider_page_url, expires_at, project_id, operation")
          .eq("workspace_id", workspaceId!)
          .eq("requested_by", userId!)
          .in("status", UNFINISHED)
          .order("created_at", { ascending: false })
          .limit(20),
      ]);
      // Either table is missing where the newest database changes haven't been applied yet.
      return [
        ...(calendar.error ? [] : (calendar.data as CalendarRow[]).map(fromCalendarRow)),
        ...(notion.error ? [] : (notion.data as NotionRow[]).map(fromNotionRow)),
      ];
    },
  });
}

export type RecentDecision = {
  id: string;
  project_id: string;
  title: string;
  rationale: string | null;
  created_at: string;
  /** Null when the name can't be read. */
  author: string | null;
};

/** The latest decisions recorded in the given projects. */
export function useRecentDecisions(projectIds: string[], limit = 3) {
  return useQuery({
    queryKey: ["recent-decisions", projectIds, limit],
    enabled: projectIds.length > 0,
    queryFn: async (): Promise<RecentDecision[]> => {
      const client = getSupabaseClient();
      const { data, error } = await client
        .from("decisions")
        .select("id, project_id, title, rationale, author_id, created_at")
        .in("project_id", projectIds)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      const rows = data as (Omit<RecentDecision, "author"> & { author_id: string | null })[];
      const authorIds = [...new Set(rows.flatMap((row) => (row.author_id ? [row.author_id] : [])))];
      // A name that can't be read is no reason to hide the decision.
      const profiles = authorIds.length > 0 ? await client.from("profiles").select("id, display_name").in("id", authorIds) : null;
      const names = new Map(((profiles?.data ?? []) as { id: string; display_name: string | null }[]).map((profile) => [profile.id, profile.display_name]));
      return rows.map(({ author_id: authorId, ...decision }) => ({ ...decision, author: (authorId && names.get(authorId)) || null }));
    },
  });
}

export type AppProblem =
  | { kind: "connection"; id: string; provider: string }
  | { kind: "source"; id: string; provider: string; name: string };

type ConnectionRow = { id: string; provider: string; status: string; owner_user_id: string | null; connection_scope: string | null };
type SourceRow = { id: string; display_name: string; connection_id: string };

/**
 * Connected accounts that stopped working, and sources that couldn't be read for answers. Only the ones you can put
 * right: your own connections, and for owners and admins the shared ones too.
 */
export function useAppProblems(workspaceId: string | null, userId: string | null, canManage: boolean, enabled = true) {
  return useQuery({
    queryKey: ["app-problems", workspaceId, userId, canManage],
    enabled: Boolean(workspaceId && userId) && enabled,
    staleTime: 0,
    queryFn: async (): Promise<AppProblem[]> => {
      const client = getSupabaseClient();
      const connections = await client
        .from("integration_connections")
        .select("id, provider, status, owner_user_id, connection_scope")
        .eq("workspace_id", workspaceId!);
      if (connections.error) return [];
      const yours = (connections.data as ConnectionRow[]).filter((row) => row.owner_user_id === userId || (canManage && row.connection_scope === "shared"));
      const problems: AppProblem[] = yours.filter((row) => row.status === "error").map((row) => ({ kind: "connection", id: row.id, provider: row.provider }));
      const working = new Map(yours.filter((row) => row.status === "connected").map((row) => [row.id, row.provider]));
      if (working.size === 0) return problems;
      const sources = await client
        .from("integration_resources")
        .select("id, display_name, connection_id")
        .in("connection_id", [...working.keys()])
        .eq("status", "available")
        .eq("index_status", "failed")
        .order("updated_at", { ascending: false })
        .limit(5);
      if (sources.error) return problems;
      return [
        ...problems,
        ...(sources.data as SourceRow[]).map((row): AppProblem => ({ kind: "source", id: row.id, provider: working.get(row.connection_id) ?? "", name: row.display_name })),
      ];
    },
  });
}

/** How far a new workspace has come. Counts only. */
export function useSetupProgress(workspaceId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["setup-progress", workspaceId],
    enabled: Boolean(workspaceId) && enabled,
    queryFn: async () => {
      const client = getSupabaseClient();
      const [members, conversations] = await Promise.all([
        client.from("workspace_members").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId!),
        client.from("assistant_conversations").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId!),
      ]);
      return { invited: (members.count ?? 0) > 1, asked: (conversations.count ?? 0) > 0 };
    },
  });
}
