import { ArrowRight, CalendarClock, CheckCircle2, FolderKanban, ListTodo, Plus } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getSupabaseClient } from "@/lib/supabase";
import { useAuth } from "@/auth/auth-context";
import { useWorkspace } from "@/workspaces/workspace-context";

type WorkspaceTask = {
  id: string;
  project_id: string;
  title: string;
  status: "todo" | "in_progress" | "in_review" | "completed";
  priority: "high" | "medium" | "low";
  deadline: string | null;
  assignee_id: string | null;
};

function MetricCard({ label, value, detail, icon: Icon }: { label: string; value: string; detail: string; icon: typeof FolderKanban }) {
  return (
    <article className="rounded-xl border border-[#26354e] bg-[#131c2d] p-5">
      <div className="flex items-center justify-between gap-3 text-xs text-[#8c9bb4]">
        <span>{label}</span><Icon aria-hidden="true" className="text-[#a69bfd]" size={18} />
      </div>
      <p className="mt-3 text-3xl font-extrabold tracking-tight text-white">{value}</p>
      <p className="mt-1 text-[11px] text-[#8492aa]">{detail}</p>
    </article>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const { workspace, workspaceId, projects, role, loading: workspaceLoading, openProjectDialog } = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const deletionState = location.state as { projectDeleted?: unknown; pendingCleanupCount?: unknown } | null;
  const deletionNotice = typeof deletionState?.projectDeleted === "string"
    ? {
      projectName: deletionState.projectDeleted,
      pendingCleanupCount: typeof deletionState.pendingCleanupCount === "number" ? deletionState.pendingCleanupCount : 0,
    }
    : null;

  const tasksQuery = useQuery({
    queryKey: ["workspace-tasks", workspaceId],
    enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("tasks")
        .select("id, project_id, title, status, priority, deadline, assignee_id")
        .eq("workspace_id", workspaceId!)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data as WorkspaceTask[];
    },
  });

  const tasks = tasksQuery.data ?? [];
  const activeProjects = projects.filter((project) => project.status === "active");
  const openTasks = tasks.filter((task) => task.status !== "completed");
  const today = new Date().toISOString().slice(0, 10);
  const overdueCount = openTasks.filter((task) => task.deadline && task.deadline < today).length;
  const completion = tasks.length === 0 ? 0 : Math.round((tasks.length - openTasks.length) / tasks.length * 100);
  const myUpcoming = openTasks
    .filter((task) => task.assignee_id === user?.id && task.deadline && task.deadline >= today)
    .slice(0, 5);
  const projectsById = new Map(projects.map((project) => [project.id, project]));

  return (
    <div className="mx-auto max-w-[1440px]">
      <section className="mb-7 flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Workspace overview</p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">{workspace?.name ?? "Your workspace"}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#8f9eb8]">A live view of the projects and tasks you can access in this workspace.</p>
        </div>
        {(role === "owner" || role === "admin") && (
          <button className="inline-flex items-center gap-2 rounded-lg border border-[#8e7dff] bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white shadow-[0_4px_17px_#7163fb23] hover:bg-[#8c7bff]" onClick={openProjectDialog} type="button">
            <Plus size={17} /> New project
          </button>
        )}
      </section>

      {deletionNotice && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#3e604e] bg-[#1c352d] px-4 py-3 text-sm text-[#bcebd2]" role="status">
          <p>Deleted project “{deletionNotice.projectName}”. {deletionNotice.pendingCleanupCount > 0
            ? <>{deletionNotice.pendingCleanupCount} file cleanup {deletionNotice.pendingCleanupCount === 1 ? "job remains" : "jobs remain"}. <Link className="font-bold underline" to="/settings">Retry in Settings</Link>.</>
            : "Its stored files were removed."}</p>
          <button className="text-xs font-bold underline" onClick={() => navigate(location.pathname, { replace: true, state: null })} type="button">Dismiss</button>
        </div>
      )}

      {tasksQuery.isError && <p className="mb-5 rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-sm text-[#ffd0d8]" role="alert">Task totals couldn't load. Project and task data remains available in its own view.</p>}

      <section aria-label="Workspace statistics" className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard detail="Visible to your account" icon={FolderKanban} label="Active projects" value={workspaceLoading ? "…" : String(activeProjects.length)} />
        <MetricCard detail="Across projects you can access" icon={ListTodo} label="Open tasks" value={tasksQuery.isLoading ? "…" : tasksQuery.isError ? "—" : String(openTasks.length)} />
        <MetricCard detail="Open tasks past their deadline" icon={CalendarClock} label="Overdue" value={tasksQuery.isLoading ? "…" : tasksQuery.isError ? "—" : String(overdueCount)} />
        <MetricCard detail="Completed tasks in this workspace" icon={CheckCircle2} label="Completion" value={tasksQuery.isLoading ? "…" : tasksQuery.isError ? "—" : `${completion}%`} />
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(300px,1fr)]">
        <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
          <header className="flex items-center justify-between gap-3 border-b border-[#27344a] px-5 py-4">
            <div><h2 className="text-sm font-bold text-[#eff4ff]">Projects</h2><p className="mt-1 text-xs text-[#8190a9]">{projectsQueryText(projects, activeProjects.length)}</p></div>
            <span className="rounded-md bg-[#202a42] px-2 py-1 text-[10px] font-bold text-[#b5c7e5]">{activeProjects.length} active</span>
          </header>
          <div className="p-5">
            {projects.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#34435d] px-5 py-10 text-center">
                <FolderKanban className="mx-auto text-[#8e80e9]" size={24} />
                <p className="mt-3 text-sm font-semibold text-white">No projects are visible yet</p>
                <p className="mx-auto mt-2 max-w-sm text-xs leading-5 text-[#8c9ab2]">Create a project or ask a workspace admin to add you to a private project.</p>
                {(role === "owner" || role === "admin") && <button className="mt-4 rounded-lg bg-[#7868f9] px-3 py-2 text-xs font-bold text-white" onClick={openProjectDialog} type="button">Create a project</button>}
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {projects.map((project) => (
                  <Link className="rounded-lg border border-[#2c3a53] bg-[#182236] p-4 transition hover:-translate-y-0.5 hover:border-[#7469c9]" key={project.id} to={`/projects/${project.id}/overview`}>
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="size-2.5 shrink-0 rounded-[4px]" style={{ backgroundColor: project.color ?? "#8270ff" }} />
                        <span className="truncate text-sm font-bold text-white">{project.name}</span>
                      </span>
                      <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold ${project.status === "archived" ? "bg-[#303846] text-[#abb5c6]" : "bg-[#183c37] text-[#8bd8c7]"}`}>{project.status}</span>
                    </div>
                    <p className="mt-3 min-h-10 line-clamp-2 text-xs leading-5 text-[#8999b2]">{project.description || "No description added."}</p>
                    <div className="mt-3 flex items-center justify-between text-[10px] text-[#7887a0]">
                      <span>{project.visibility === "private" ? "Private access" : "Workspace access"}</span>
                      <span className="inline-flex items-center gap-1 text-[#b4aaff]">Open <ArrowRight size={12} /></span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
          <header className="flex items-center justify-between gap-2 border-b border-[#27344a] px-5 py-4">
            <div><h2 className="text-sm font-bold text-[#eff4ff]">Your upcoming tasks</h2><p className="mt-1 text-xs text-[#8190a9]">Assigned to your account</p></div>
            <Link className="text-xs font-bold text-[#b4aaff] hover:underline" to="/tasks">View all</Link>
          </header>
          <div className="p-5">
            {tasksQuery.isLoading ? <p className="text-sm text-[#8c9ab2]" role="status">Loading tasks…</p> : null}
            {tasksQuery.isError ? <p className="text-sm text-[#ffb9c6]">Tasks couldn't load.</p> : null}
            {!tasksQuery.isLoading && !tasksQuery.isError && myUpcoming.length === 0 && <p className="py-8 text-center text-xs leading-5 text-[#8c9ab2]">No upcoming tasks are assigned to you.</p>}
            {myUpcoming.map((task) => {
              const project = projectsById.get(task.project_id);
              return (
                <div className="border-b border-[#263246] py-3 last:border-b-0" key={task.id}>
                  <p className="text-sm font-semibold text-[#e6edfc]">{task.title}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-[#8291ab]">
                    <span>{project?.name ?? "Project"}</span>
                    <span aria-hidden="true">·</span>
                    <span>Due {task.deadline}</span>
                    <span className={`rounded px-1.5 py-0.5 ${task.priority === "high" ? "bg-[#4d2b3b] text-[#ffacba]" : task.priority === "low" ? "bg-[#253d38] text-[#95ddca]" : "bg-[#403928] text-[#e5ce8c]"}`}>{task.priority}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}

function projectsQueryText(projects: { status: string }[], activeCount: number) {
  const archivedCount = projects.filter((project) => project.status === "archived").length;
  return archivedCount ? `${activeCount} active · ${archivedCount} archived` : `${activeCount} active project${activeCount === 1 ? "" : "s"}`;
}
