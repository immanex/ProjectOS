import { useQuery } from "@tanstack/react-query";
import type { AppId } from "@/integrations/apps";
import { getSupabaseClient } from "@/lib/supabase";
import type { ProjectRecord } from "./project-context";

/* Reads shared by a project's overview and its tabs, so both draw on the same cache and stay in step. */

export type TaskStatus = "todo" | "in_progress" | "in_review" | "completed";
export type TaskPriority = "high" | "medium" | "low";

export type ProjectTask = {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  assignee_id: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  deadline: string | null;
  creator_id: string;
  is_external: boolean;
  sync_status: string | null;
};

export const projectTasksKey = (projectId: string) => ["project-tasks", projectId] as const;

export function useProjectTasks(projectId: string) {
  return useQuery({
    queryKey: projectTasksKey(projectId),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("tasks")
        .select("id, project_id, title, description, assignee_id, priority, status, deadline, creator_id, is_external, sync_status")
        .eq("project_id", projectId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as ProjectTask[];
    },
  });
}

export type Participant = { id: string; display_name: string };

/** Everyone who can open the project: its members when it's private, otherwise the whole workspace. */
export function useProjectParticipants(project: Pick<ProjectRecord, "id" | "visibility" | "workspace_id">) {
  return useQuery({
    queryKey: ["project-participants", project.id],
    queryFn: async () => {
      const client = getSupabaseClient();
      const { data, error } = project.visibility === "private"
        ? await client.from("project_members").select("user_id").eq("project_id", project.id)
        : await client.from("workspace_members").select("user_id").eq("workspace_id", project.workspace_id);
      if (error) throw error;
      const userIds = (data as { user_id: string }[]).map((row) => row.user_id);
      if (userIds.length === 0) return [] as Participant[];
      const { data: profiles, error: profilesError } = await client.from("profiles").select("id, display_name").in("id", userIds).order("display_name");
      if (profilesError) throw profilesError;
      return profiles as Participant[];
    },
  });
}

export type ProjectDecision = {
  id: string;
  project_id: string;
  title: string;
  rationale: string;
  author_id: string;
  source_message_id: string | null;
  created_at: string;
};

export function useProjectDecisions(projectId: string) {
  return useQuery({
    queryKey: ["project-decisions", projectId],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("decisions")
        .select("id, project_id, title, rationale, author_id, source_message_id, created_at")
        .eq("project_id", projectId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as ProjectDecision[];
    },
  });
}

export type SourceMessage = { id: string; body: string; project_sequence: number };

/** The latest hundred messages, for pointing a decision at the one it came from. */
export function useMessageSources(projectId: string) {
  return useQuery({
    queryKey: ["project-message-sources", projectId],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("messages")
        .select("id, body, project_sequence")
        .eq("project_id", projectId)
        .is("deleted_at", null)
        .order("project_sequence", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data as SourceMessage[];
    },
  });
}

export type ProjectFile = {
  id: string;
  project_id: string;
  uploader_id: string;
  original_name: string;
  storage_path: string;
  size_bytes: number;
  verified_mime_type: string;
  created_at: string;
};

export function useProjectFiles(projectId: string) {
  return useQuery({
    queryKey: ["project-files", projectId],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("files")
        .select("id, project_id, uploader_id, original_name, storage_path, size_bytes, verified_mime_type, created_at")
        .eq("project_id", projectId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as ProjectFile[];
    },
  });
}

export type RecentMessage = { id: string; sender_id: string; body: string; created_at: string };

export function useRecentMessages(projectId: string, limit = 3) {
  return useQuery({
    queryKey: ["project-recent-messages", projectId, limit],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("messages")
        .select("id, sender_id, body, created_at")
        .eq("project_id", projectId)
        .is("deleted_at", null)
        .order("project_sequence", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data as RecentMessage[];
    },
  });
}

/** Display names for a set of people, for places that show who did something. */
export function useNames(userIds: string[]) {
  const ids = [...new Set(userIds)].sort();
  return useQuery({
    queryKey: ["profile-names", ids],
    enabled: ids.length > 0,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("profiles").select("id, display_name").in("id", ids);
      if (error) throw error;
      return new Map((data as { id: string; display_name: string }[]).map((row) => [row.id, row.display_name]));
    },
  });
}

export type ProjectLink =
  | { kind: "task-sync"; id: string; name: string | null; state: "connected" | "disconnected" | "error"; syncedAt: string | null }
  | { kind: "chat"; id: string; title: string; messages: number; importedAt: string | null }
  /** Calendars are read live when asked about, so they have no copy to keep current. */
  | { kind: "source"; id: string; app: AppId; name: string; url: string | null; indexed: "indexed" | "waiting" | "failed" | "live"; indexedAt: string | null };

const appByProvider: Record<string, AppId> = { notion: "notion", gmail: "gmail", google_calendar: "google-calendar" };

/**
 * What's linked to this project from connected apps: the Notion database its tasks sync with, chats imported into it,
 * and sources shared with it alone. Each part that can't be read is left out rather than failing the rest; sources
 * shared with a project are only visible to the people who manage them.
 */
export function useProjectLinks(project: Pick<ProjectRecord, "id">) {
  return useQuery({
    queryKey: ["project-links", project.id],
    queryFn: async () => {
      const client = getSupabaseClient();
      const [syncs, chats, grants] = await Promise.all([
        client.from("project_integrations").select("id, connection_id, external_source_id, status, last_successful_sync_at").eq("project_id", project.id),
        client.from("whatsapp_imports").select("id, title, message_count, imported_at").eq("project_id", project.id).eq("status", "active"),
        client.from("integration_resource_grants").select("resource_id").eq("project_id", project.id).eq("audience", "project"),
      ]);
      const syncRows = (syncs.error ? [] : syncs.data) as { id: string; connection_id: string; external_source_id: string; status: "connected" | "disconnected" | "error"; last_successful_sync_at: string | null }[];
      const grantIds = (grants.error ? [] : grants.data as { resource_id: string }[]).map((row) => row.resource_id);

      type ResourceRow = { id: string; connection_id: string; provider_resource_id: string; display_name: string; canonical_url: string | null; index_status: string; last_indexed_at: string | null };
      const resourceColumns = "id, connection_id, provider_resource_id, display_name, canonical_url, index_status, last_indexed_at";
      const [shared, synced] = await Promise.all([
        grantIds.length ? client.from("integration_resources").select(resourceColumns).in("id", grantIds).eq("status", "available") : null,
        syncRows.length ? client.from("integration_resources").select(resourceColumns).in("provider_resource_id", syncRows.map((row) => row.external_source_id)) : null,
      ]);
      const sharedRows = (shared && !shared.error ? shared.data : []) as ResourceRow[];
      const syncedRows = (synced && !synced.error ? synced.data : []) as ResourceRow[];

      const connectionIds = [...new Set(sharedRows.map((row) => row.connection_id))];
      const connections = connectionIds.length ? await client.from("integration_connections").select("id, provider").in("id", connectionIds) : null;
      const providers = new Map(((connections && !connections.error ? connections.data : []) as { id: string; provider: string }[]).map((row) => [row.id, row.provider]));

      const links: ProjectLink[] = [
        ...syncRows.map((row): ProjectLink => ({
          kind: "task-sync",
          id: row.id,
          name: syncedRows.find((resource) => resource.connection_id === row.connection_id && resource.provider_resource_id === row.external_source_id)?.display_name ?? null,
          state: row.status,
          syncedAt: row.last_successful_sync_at,
        })),
        ...((chats.error ? [] : chats.data) as { id: string; title: string; message_count: number; imported_at: string | null }[]).map((row): ProjectLink => ({
          kind: "chat", id: row.id, title: row.title, messages: row.message_count, importedAt: row.imported_at,
        })),
        ...sharedRows.flatMap((row): ProjectLink[] => {
          const app = appByProvider[providers.get(row.connection_id) ?? ""];
          if (!app) return [];
          const indexed = app === "google-calendar" ? "live" : row.index_status === "indexed" ? "indexed" : row.index_status === "failed" ? "failed" : "waiting";
          return [{ kind: "source", id: row.id, app, name: row.display_name, url: row.canonical_url, indexed, indexedAt: row.last_indexed_at }];
        }),
      ];
      return links;
    },
  });
}
