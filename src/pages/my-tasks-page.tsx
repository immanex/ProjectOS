import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ListChecks } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/auth/auth-context";
import { Button } from "@/components/ui/button";
import { List } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { Page, PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState, SkeletonList } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import { getSupabaseClient } from "@/lib/supabase";
import type { TaskStatus } from "@/projects/project-data";
import { ProjectDot } from "@/projects/project-dot";
import { byUrgency, dueGroup, dueGroups, statusLabels } from "@/projects/task-labels";
import { Due, TaskStatusIcon, TaskStatusMenu } from "@/projects/task-parts";
import { useWorkspace, type ProjectSummary } from "@/workspaces/workspace-context";

type MyTask = {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: "high" | "medium" | "low";
  deadline: string | null;
  creator_id: string;
};

export default function MyTasksPage() {
  const { user } = useAuth();
  const { workspace, workspaceId, projects } = useWorkspace();
  const queryClient = useQueryClient();
  const [errorText, setErrorText] = useState("");
  const [showDone, setShowDone] = useState(false);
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
  const open = tasks.filter((task) => task.status !== "completed").sort(byUrgency);
  const done = tasks.filter((task) => task.status === "completed");
  const groups = dueGroups
    .map((group) => ({ ...group, tasks: open.filter((task) => dueGroup(task.deadline) === group.key) }))
    .filter((group) => group.tasks.length > 0);

  async function setStatus(task: MyTask, status: TaskStatus) {
    setErrorText("");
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

  const row = (task: MyTask) => (
    <MyTaskRow key={task.id} onStatus={(status) => void setStatus(task, status)} project={projectsById.get(task.project_id)} task={task} />
  );

  return (
    <Page>
      <PageHeader
        description={`Everything assigned to you in ${workspace?.name ?? "this workspace"}, soonest first.`}
        title="My tasks"
      />
      {errorText && <Notice className="mb-6" onDismiss={() => setErrorText("")} tone="danger">{errorText}</Notice>}

      {tasksQuery.isPending ? (
        <SkeletonList label="Loading your tasks" rows={4} />
      ) : tasksQuery.isError ? (
        <ErrorState onRetry={() => void tasksQuery.refetch()} retrying={tasksQuery.isFetching} title="Your tasks didn't load" />
      ) : tasks.length === 0 ? (
        <EmptyState icon={<ListChecks />} title="Nothing is assigned to you">
          When someone gives you a task in one of your projects, it shows up here.
        </EmptyState>
      ) : (
        <div className="space-y-10">
          {open.length === 0 && (
            <p className="rounded-xl border border-dashed border-border-strong px-4 py-6 text-center text-13 text-muted-foreground">
              You've finished everything assigned to you.
            </p>
          )}
          {groups.map((group) => (
            <section aria-labelledby={`due-${group.key}`} key={group.key}>
              <div className="mb-3 flex items-baseline gap-2">
                <h2 className={cn("text-15 font-semibold tracking-[-0.01em]", group.key === "overdue" && "text-danger")} id={`due-${group.key}`}>{group.label}</h2>
                <span className="text-13 text-subtle-foreground">{group.tasks.length}</span>
              </div>
              <List>{group.tasks.map(row)}</List>
            </section>
          ))}
          {done.length > 0 && (
            <section aria-labelledby="due-done">
              <div className="mb-3 flex items-center gap-2">
                <TaskStatusIcon status="completed" />
                <h2 className="text-15 font-semibold tracking-[-0.01em]" id="due-done">Done</h2>
                <span className="text-13 text-subtle-foreground">{done.length}</span>
                <Button aria-expanded={showDone} className="ml-auto" onClick={() => setShowDone((current) => !current)} size="sm" variant="ghost">
                  {showDone ? "Hide" : "Show"}
                  <ChevronDown aria-hidden="true" className={cn("transition-transform", showDone && "rotate-180")} />
                </Button>
              </div>
              {showDone && <List>{done.map(row)}</List>}
            </section>
          )}
        </div>
      )}
    </Page>
  );
}

function MyTaskRow({ task, project, onStatus }: { task: MyTask; project: ProjectSummary | undefined; onStatus: (status: TaskStatus) => void }) {
  const done = task.status === "completed";
  // Archived projects can be read but not changed, so their tasks show where they stand without a menu.
  const archived = project?.status === "archived";
  const midway = task.status === "in_progress" || task.status === "in_review";

  return (
    <li className="flex items-start gap-3 px-3 py-3 sm:px-4">
      {archived ? (
        <span className="grid size-5 shrink-0 place-items-center"><TaskStatusIcon status={task.status} /></span>
      ) : (
        <TaskStatusMenu onChange={onStatus} status={task.status} title={task.title} />
      )}
      <div className="min-w-0 flex-1">
        <Link
          className={cn("rounded-sm text-sm font-medium wrap-anywhere hover:underline", done && "text-muted-foreground line-through decoration-border-strong")}
          to={`/projects/${task.project_id}/tasks`}
        >
          {task.title}
        </Link>
        {task.description && <p className="mt-0.5 line-clamp-2 text-13 text-pretty whitespace-pre-line text-muted-foreground">{task.description}</p>}
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-13 text-muted-foreground">
          <span className="inline-flex min-w-0 items-center gap-1.5"><ProjectDot color={project?.color ?? null} /><span className="truncate">{project?.name ?? "A project"}</span></span>
          {archived && <><span aria-hidden="true">·</span><span>Archived</span></>}
          {midway && <><span aria-hidden="true">·</span><span>{statusLabels[task.status]}</span></>}
          {task.deadline && <><span aria-hidden="true">·</span><Due deadline={task.deadline} done={done} /></>}
          {task.priority !== "medium" && !done && (
            <><span aria-hidden="true">·</span><span className={cn(task.priority === "high" && "font-medium text-warning")}>{task.priority === "high" ? "High priority" : "Low priority"}</span></>
          )}
        </p>
      </div>
    </li>
  );
}
