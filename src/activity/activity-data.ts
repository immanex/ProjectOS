import { useQuery } from "@tanstack/react-query";
import { fromCalendarRow, fromNotionRow, type ActionApp, type ActionRecord, type CalendarRow, type NotionRow } from "@/actions/action-records";
import { getSupabaseClient } from "@/lib/supabase";
import { historyActions, toProjectUpdates, type HistoryEntry, type ProjectUpdate } from "./activity-model";

/* What the Activity page reads. The database limits each list to what you're allowed to see. */

/** Display names for the people behind some rows. A name that can't be read is left out, never the row. */
async function readNames(ids: (string | null)[]): Promise<Record<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return {};
  const { data } = await getSupabaseClient().from("profiles").select("id, display_name").in("id", wanted);
  const names: Record<string, string> = {};
  for (const profile of (data ?? []) as { id: string; display_name: string | null }[]) {
    if (profile.display_name) names[profile.id] = profile.display_name;
  }
  return names;
}

/** The latest messages, task changes and decisions in the projects you can open. */
export function useProjectUpdates(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace-activity", workspaceId],
    enabled: Boolean(workspaceId),
    queryFn: async (): Promise<ProjectUpdate[]> => {
      const client = getSupabaseClient();
      const { data: projectRows, error: projectError } = await client.from("projects")
        .select("id, name").eq("workspace_id", workspaceId!).limit(100);
      if (projectError) throw projectError;
      const projectIds = (projectRows ?? []).map((item) => item.id as string);
      if (!projectIds.length) return [];
      const [messagesResult, tasksResult, decisionsResult] = await Promise.all([
        client.from("messages").select("id, project_id, sender_id, body, created_at")
          .in("project_id", projectIds).is("deleted_at", null).order("created_at", { ascending: false }).limit(20),
        client.from("tasks").select("id, project_id, title, status, updated_at")
          .eq("workspace_id", workspaceId!).is("deleted_at", null).order("updated_at", { ascending: false }).limit(20),
        client.from("decisions").select("id, project_id, title, author_id, created_at")
          .in("project_id", projectIds).is("deleted_at", null).order("created_at", { ascending: false }).limit(20),
      ]);
      if (messagesResult.error || tasksResult.error || decisionsResult.error) throw new Error("ACTIVITY_UNAVAILABLE");
      const rows = {
        messages: (messagesResult.data ?? []) as Parameters<typeof toProjectUpdates>[0]["messages"],
        tasks: (tasksResult.data ?? []) as Parameters<typeof toProjectUpdates>[0]["tasks"],
        decisions: (decisionsResult.data ?? []) as Parameters<typeof toProjectUpdates>[0]["decisions"],
      };
      const names = await readNames([...rows.messages.map((row) => row.sender_id), ...rows.decisions.map((row) => row.author_id)]);
      return toProjectUpdates(rows, names);
    },
  });
}

export type ActionHistory = {
  actions: ActionRecord[];
  /** Who asked for each, for the actions owners and admins can see beyond their own. */
  names: Record<string, string>;
  /** Apps whose actions couldn't be read, so the list may be missing some. */
  missing: ActionApp[];
};

/**
 * What the assistant has prepared or done in connected apps, newest first. Everyone sees their own; owners and
 * admins also see the Notion tasks others asked for.
 */
export function useActionHistory(workspaceId: string | null, userId: string | null) {
  return useQuery({
    queryKey: ["action-history", workspaceId, userId],
    enabled: Boolean(workspaceId && userId),
    // Approving and checking happen in the assistant, so look again each time the list is shown.
    staleTime: 0,
    queryFn: async (): Promise<ActionHistory> => {
      const client = getSupabaseClient();
      const [calendar, notion] = await Promise.all([
        client.from("external_action_requests")
          .select("id, input, status, result, safe_error_code, created_at, expires_at, project_id, requested_by, operation")
          .eq("workspace_id", workspaceId!)
          .order("created_at", { ascending: false })
          .limit(50),
        client.from("integration_action_requests")
          .select("id, input, status, safe_error_code, created_at, provider_page_url, expires_at, project_id, requested_by, operation")
          .eq("workspace_id", workspaceId!)
          .order("created_at", { ascending: false })
          .limit(50),
      ]);
      if (calendar.error && notion.error) throw new Error("ACTIONS_UNAVAILABLE");
      const actions = [
        ...(calendar.error ? [] : (calendar.data as CalendarRow[]).map(fromCalendarRow)),
        ...(notion.error ? [] : (notion.data as NotionRow[]).map(fromNotionRow)),
      ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 50);
      const missing: ActionApp[] = [...(calendar.error ? ["google-calendar" as const] : []), ...(notion.error ? ["notion" as const] : [])];
      return { actions, names: await readNames(actions.map((action) => action.requestedBy)), missing };
    },
  });
}

type AuditRow = { id: string; actor_id: string | null; action: string; target_id: string | null; metadata: Record<string, unknown> | null; created_at: string };

/** Changes to the workspace, its people, projects and apps. The database shows these to the owner only. */
export function useWorkspaceHistory(workspaceId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["workspace-history", workspaceId],
    enabled: Boolean(workspaceId) && enabled,
    queryFn: async (): Promise<{ entries: HistoryEntry[]; names: Record<string, string> }> => {
      const { data, error } = await getSupabaseClient().from("audit_log")
        .select("id, actor_id, action, target_id, metadata, created_at")
        .eq("workspace_id", workspaceId!)
        .in("action", [...historyActions])
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      const rows = data as AuditRow[];
      const entries = rows.map((row): HistoryEntry => ({
        id: row.id, actorId: row.actor_id, action: row.action, targetId: row.target_id, metadata: row.metadata ?? {}, createdAt: row.created_at, count: 1,
      }));
      // The new owner is the only person named as the subject of a change.
      const names = await readNames(rows.flatMap((row) => [row.actor_id, row.action === "workspace.owner.transfer" ? row.target_id : null]));
      return { entries, names };
    },
  });
}
