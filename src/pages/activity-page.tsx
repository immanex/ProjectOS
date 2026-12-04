import { useQuery } from "@tanstack/react-query";
import { Activity, CheckSquare, MessageSquare, Scale } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";

type ActivityItem = { id: string; type: "message" | "task" | "decision"; title: string; detail: string; project: string; createdAt: string };

export default function ActivityPage() {
  const { workspaceId } = useWorkspace();
  const activityQuery = useQuery({
    queryKey: ["workspace-activity", workspaceId],
    enabled: Boolean(workspaceId),
    queryFn: async (): Promise<ActivityItem[]> => {
      const client = getSupabaseClient();
      const { data: projectRows, error: projectError } = await client.from("projects")
        .select("id, name").eq("workspace_id", workspaceId!).limit(100);
      if (projectError) throw projectError;
      const projects = projectRows ?? [];
      const projectIds = projects.map((item) => item.id);
      if (!projectIds.length) return [];
      const projectNames = new Map(projects.map((item) => [item.id, item.name]));
      const [messagesResult, tasksResult, decisionsResult] = await Promise.all([
        client.from("messages").select("id, project_id, project_sequence, body, created_at")
          .in("project_id", projectIds).is("deleted_at", null).order("created_at", { ascending: false }).limit(20),
        client.from("tasks").select("id, project_id, title, status, updated_at")
          .eq("workspace_id", workspaceId!).is("deleted_at", null).order("updated_at", { ascending: false }).limit(20),
        client.from("decisions").select("id, project_id, title, created_at")
          .in("project_id", projectIds).is("deleted_at", null).order("created_at", { ascending: false }).limit(20),
      ]);
      if (messagesResult.error || tasksResult.error || decisionsResult.error) throw new Error("ACTIVITY_UNAVAILABLE");
      const items: ActivityItem[] = [
        ...((messagesResult.data ?? []) as { id: string; project_id: string; project_sequence: number; body: string; created_at: string }[]).map((row) => ({
          id: row.id, type: "message" as const, title: `Message ${row.project_sequence}`,
          detail: row.body.slice(0, 180), project: projectNames.get(row.project_id) ?? "Project", createdAt: row.created_at,
        })),
        ...((tasksResult.data ?? []) as { id: string; project_id: string; title: string; status: string; updated_at: string }[]).map((row) => ({
          id: row.id, type: "task" as const, title: row.title,
          detail: `Task ${row.status.replaceAll("_", " ")}`, project: projectNames.get(row.project_id) ?? "Project", createdAt: row.updated_at,
        })),
        ...((decisionsResult.data ?? []) as { id: string; project_id: string; title: string; created_at: string }[]).map((row) => ({
          id: row.id, type: "decision" as const, title: row.title,
          detail: "Decision recorded", project: projectNames.get(row.project_id) ?? "Project", createdAt: row.created_at,
        })),
      ];
      return items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 50);
    },
  });

  const icon = { message: MessageSquare, task: CheckSquare, decision: Scale };
  return (
    <div className="mx-auto max-w-5xl">
      <section className="mb-7"><p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Workspace updates</p><h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">Activity</h1><p className="mt-2 text-sm leading-6 text-[#8f9eb8]">Recent messages, task updates, and decisions in projects you can access.</p></section>
      <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29] px-5">
        {activityQuery.isLoading && <p className="py-6 text-sm text-[#8c9ab2]" role="status">Loading activity…</p>}
        {activityQuery.isError && <p className="py-6 text-sm text-[#ffb9c6]" role="alert">Activity could not load. Refresh and try again.</p>}
        {!activityQuery.isLoading && !activityQuery.isError && !activityQuery.data?.length && <div className="py-12 text-center"><Activity className="mx-auto text-[#8e80e9]" size={24} /><p className="mt-3 text-sm text-[#8c9ab2]">No recent project activity.</p></div>}
        <div className="divide-y divide-[#263246]">{activityQuery.data?.map((item) => { const Icon = icon[item.type]; return <article className="flex gap-3 py-4" key={`${item.type}-${item.id}`}><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#202a42] text-[#aba2ff]"><Icon size={16} /></span><div className="min-w-0 flex-1"><p className="text-sm font-semibold text-white">{item.title}</p><p className="mt-1 truncate text-xs text-[#9aaac5]">{item.project} · {item.detail}</p></div><time className="shrink-0 text-[10px] text-[#71819a]" dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></article>; })}</div>
      </section>
    </div>
  );
}
