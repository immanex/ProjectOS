import { useState } from "react";
import { CalendarClock, Check } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getSupabaseClient } from "@/lib/supabase";
import { useAuth } from "@/auth/auth-context";
import { useWorkspace } from "@/workspaces/workspace-context";
import type { ProjectSummary } from "@/workspaces/workspace-context";

type MyTask = {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  status: "todo" | "in_progress" | "in_review" | "completed";
  priority: "high" | "medium" | "low";
  deadline: string | null;
  creator_id: string;
};

export default function MyTasksPage() {
  const { user } = useAuth();
  const { workspace, workspaceId, projects } = useWorkspace();
  const queryClient = useQueryClient();
  const [errorText, setErrorText] = useState("");
  const tasksQuery = useQuery({
    queryKey: ["my-tasks", workspaceId, user?.id],
    enabled: Boolean(workspaceId && user),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("tasks")
        .select("id, project_id, title, description, status, priority, deadline, creator_id")
        .eq("workspace_id", workspaceId!)
        .eq("assignee_id", user!.id)
        .is("deleted_at", null)
        .order("deadline", { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data as MyTask[];
    },
  });

  const projectsById = new Map<string, ProjectSummary>(projects.map((project) => [project.id, project]));
  const tasks = tasksQuery.data ?? [];
  const today = new Date().toISOString().slice(0, 10);

  async function toggleCompleted(task: MyTask) {
    setErrorText("");
    const status = task.status === "completed" ? "todo" : "completed";
    const { data, error } = await getSupabaseClient().from("tasks").update({ status }).eq("id", task.id).select("id").maybeSingle();
    if (error || !data) {
      setErrorText("We couldn't update that task. Your project access may have changed.");
      return;
    }
    await Promise.all([
      tasksQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: ["workspace-tasks", workspaceId] }),
      queryClient.invalidateQueries({ queryKey: ["project-tasks", task.project_id] }),
    ]);
  }

  return (
    <div className="mx-auto max-w-5xl">
      <section className="mb-7"><p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Your work</p><h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">My Tasks</h1><p className="mt-2 text-sm leading-6 text-[#8f9eb8]">Tasks assigned to you in {workspace?.name ?? "this workspace"}.</p></section>
      {errorText && <p className="mb-4 rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-sm text-[#ffd0d8]" role="alert">{errorText}</p>}
      {tasksQuery.isLoading && <p className="py-12 text-center text-sm text-[#8c9ab2]" role="status">Loading your tasks…</p>}
      {tasksQuery.isError && <div className="rounded-xl border border-[#743749] bg-[#3d1f2c] p-5 text-sm text-[#ffd0d8]" role="alert">Tasks couldn't load. <button className="ml-2 font-bold underline" onClick={() => void tasksQuery.refetch()} type="button">Retry</button></div>}
      {!tasksQuery.isLoading && !tasksQuery.isError && tasks.length === 0 && <div className="rounded-xl border border-dashed border-[#34435d] bg-[#111a29] py-14 text-center"><Check className="mx-auto text-[#78d8b5]" size={25} /><p className="mt-3 text-sm font-semibold text-white">No tasks assigned to you</p><p className="mt-1 text-xs text-[#8c9ab2]">When a project member assigns you a task, it will show here.</p></div>}
      <div className="space-y-3">
        {tasks.map((task) => {
          const project = projectsById.get(task.project_id);
          const overdue = Boolean(task.deadline && task.deadline < today && task.status !== "completed");
          return (
            <article className="flex items-start gap-3 rounded-xl border border-[#26344a] bg-[#121a29] p-4 sm:p-5" key={task.id}>
              <button aria-label={task.status === "completed" ? `Reopen ${task.title}` : `Complete ${task.title}`} className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border ${task.status === "completed" ? "border-[#64caa6] bg-[#1f5b4b] text-white" : "border-[#64748b] text-transparent hover:border-[#a99fff]"}`} onClick={() => void toggleCompleted(task)} type="button">{task.status === "completed" ? <Check size={12} /> : <span className="size-2 rounded-full bg-[#65738a]" />}</button>
              <div className="min-w-0 flex-1"><p className={`text-sm font-semibold text-[#e6edfc] ${task.status === "completed" ? "line-through text-[#8291ab]" : ""}`}>{task.title}</p>{task.description && <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-[#8c9ab2]">{task.description}</p>}<div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-[#8392aa]"><span>{project?.name ?? "Project"}</span><span aria-hidden="true">·</span><span className="capitalize">{task.status.replaceAll("_", " ")}</span><span className={`rounded px-1.5 py-1 ${task.priority === "high" ? "bg-[#4d2b3b] text-[#ffacba]" : task.priority === "low" ? "bg-[#253d38] text-[#95ddca]" : "bg-[#403928] text-[#e5ce8c]"}`}>{task.priority}</span>{task.deadline && <span className={`inline-flex items-center gap-1 rounded px-1.5 py-1 ${overdue ? "bg-[#4d2b3b] text-[#ffacba]" : "bg-[#29334c]"}`}><CalendarClock size={11} />{overdue ? "Overdue · " : "Due "}{task.deadline}</span>}</div></div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
