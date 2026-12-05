import { useEffect, useState } from "react";
import { ChevronDown, ClipboardList, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { NotionLogo } from "@/components/brand/app-logos";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { List } from "@/components/ui/card";
import { confirmAction } from "@/components/ui/confirm";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, ErrorState, SkeletonList } from "@/components/ui/states";
import { Status } from "@/components/ui/status";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { daysFromNow } from "@/lib/format";
import { getSupabaseClient } from "@/lib/supabase";
import { NewTaskDialog } from "@/projects/new-task-dialog";
import { useProject } from "@/projects/project-context";
import { projectTasksKey, useProjectParticipants, useProjectTasks, type ProjectTask, type TaskStatus } from "@/projects/project-data";
import { byUrgency, describeSync, statusLabels, taskStatuses } from "@/projects/task-labels";
import { Due, TaskStatusIcon } from "@/projects/task-parts";
import { useWorkspace } from "@/workspaces/workspace-context";

type Filter = "everyone" | "mine";

export default function ProjectTasksTab({ currentUserId }: { currentUserId: string }) {
  const project = useProject();
  const { role } = useWorkspace();
  const queryClient = useQueryClient();
  const [requestError, setRequestError] = useState("");
  const [filter, setFilter] = useState<Filter>("everyone");
  const [showDone, setShowDone] = useState<boolean | null>(null);
  const [newTask, setNewTask] = useState({ open: false, key: 0 });
  const canManage = role === "owner" || role === "admin";
  const active = project.status === "active";

  const tasksQuery = useProjectTasks(project.id);
  const participants = useProjectParticipants(project);

  useEffect(() => {
    const client = getSupabaseClient();
    const tasksKey = projectTasksKey(project.id);
    let alive = true;
    const channel = client.channel(`project:${project.id}`, { config: { private: true } })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "tasks", filter: `project_id=eq.${project.id}` }, () => {
        void queryClient.invalidateQueries({ queryKey: tasksKey });
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "tasks", filter: `project_id=eq.${project.id}` }, () => {
        void queryClient.invalidateQueries({ queryKey: tasksKey });
      })
      .subscribe((status) => {
        if (alive && status === "SUBSCRIBED") void queryClient.invalidateQueries({ queryKey: tasksKey });
      });
    return () => {
      alive = false;
      void client.removeChannel(channel);
    };
  }, [project.id, queryClient]);

  async function refresh() {
    await Promise.all([
      tasksQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: ["workspace-tasks", project.workspace_id] }),
    ]);
  }

  async function updateTask(task: ProjectTask, update: Partial<Pick<ProjectTask, "status" | "priority" | "deadline">>) {
    setRequestError("");
    const { data, error } = await getSupabaseClient().from("tasks").update(update)
      .eq("id", task.id).eq("project_id", project.id).select("id").maybeSingle();
    if (error || !data) {
      setRequestError("We couldn't change that task. Only the person who created it, the person it's assigned to, or a workspace owner or admin can.");
      return;
    }
    await refresh();
  }

  async function deleteTask(task: ProjectTask) {
    const confirmed = await confirmAction({
      title: `Delete “${task.title}”?`,
      description: "It will be removed from this project for everyone.",
      confirmLabel: "Delete task",
      tone: "danger",
    });
    if (!confirmed) return;
    setRequestError("");
    const { data, error } = await getSupabaseClient().from("tasks").update({ deleted_at: new Date().toISOString() })
      .eq("id", task.id).eq("project_id", project.id).select("id").maybeSingle();
    if (error || !data) {
      setRequestError("We couldn't delete that task. Only the person who created it, the person it's assigned to, or a workspace owner or admin can.");
      return;
    }
    await refresh();
  }

  const tasks = tasksQuery.data ?? [];
  const shown = filter === "mine" ? tasks.filter((task) => task.assignee_id === currentUserId) : tasks;
  const open = tasks.filter((task) => task.status !== "completed");
  const late = open.filter((task) => task.deadline && daysFromNow(task.deadline) < 0).length;
  const done = tasks.length - open.length;
  const names = new Map((participants.data ?? []).map((person) => [person.id, person.display_name]));
  const openNewTask = () => setNewTask((current) => ({ open: true, key: current.key + 1 }));
  // Done work stays folded away while there's still something open, unless someone opens it.
  const doneOpen = showDone ?? shown.every((task) => task.status === "completed");

  return (
    <div>
      {tasksQuery.isPending ? (
        <SkeletonList label="Loading tasks" rows={4} />
      ) : tasksQuery.isError ? (
        <ErrorState onRetry={() => void tasksQuery.refetch()} retrying={tasksQuery.isFetching} title="Tasks didn't load" />
      ) : tasks.length === 0 ? (
        <EmptyState
          action={active ? <Button onClick={openNewTask}><Plus aria-hidden="true" />New task</Button> : undefined}
          icon={<ClipboardList />}
          title="No tasks yet"
        >
          Tasks keep track of who's doing what, and by when. You can also turn a chat message into one.
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <Segmented
              label="Show tasks for"
              onChange={setFilter}
              options={[{ value: "everyone", label: "Everyone" }, { value: "mine", label: "Assigned to me" }]}
              value={filter}
            />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="flex items-center gap-3 text-13 text-muted-foreground">
                <span aria-hidden="true" className="h-1.5 w-24 overflow-hidden rounded-full bg-secondary">
                  <span className="block h-full rounded-full bg-success" style={{ width: `${Math.round((done / tasks.length) * 100)}%` }} />
                </span>
                <span>{open.length} open{late > 0 && <>, <span className="font-medium text-danger">{late} overdue</span></>}, {done} done</span>
              </p>
              {active && <Button onClick={openNewTask}><Plus aria-hidden="true" />New task</Button>}
            </div>
          </div>

          {requestError && <Notice className="mt-5" onDismiss={() => setRequestError("")} tone="danger">{requestError}</Notice>}

          {shown.length === 0 ? (
            <p className="mt-8 rounded-xl border border-dashed border-border-strong px-4 py-6 text-center text-13 text-muted-foreground">Nothing here is assigned to you.</p>
          ) : (
            <div className="mt-8 space-y-10">
              {taskStatuses.map((status) => {
                const group = shown.filter((task) => task.status === status).sort(byUrgency);
                if (group.length === 0) return null;
                const folded = status === "completed" && !doneOpen;
                return (
                  <section aria-labelledby={`tasks-${status}`} key={status}>
                    <div className="mb-3 flex items-center gap-2">
                      <TaskStatusIcon status={status} />
                      <h2 className="text-15 font-semibold tracking-[-0.01em]" id={`tasks-${status}`}>{statusLabels[status]}</h2>
                      <span className="text-13 text-subtle-foreground">{group.length}</span>
                      {status === "completed" && (
                        <Button aria-expanded={!folded} className="ml-auto" onClick={() => setShowDone(folded)} size="sm" variant="ghost">
                          {folded ? "Show" : "Hide"}
                          <ChevronDown aria-hidden="true" className={cn("transition-transform", !folded && "rotate-180")} />
                        </Button>
                      )}
                    </div>
                    {!folded && (
                      <List>
                        {group.map((task) => (
                          <TaskRow
                            active={active}
                            assignee={task.assignee_id ? names.get(task.assignee_id) ?? "Someone in the project" : null}
                            editable={canManage || task.creator_id === currentUserId || task.assignee_id === currentUserId}
                            key={task.id}
                            onDelete={() => void deleteTask(task)}
                            onStatus={(next) => void updateTask(task, { status: next })}
                            task={task}
                            you={task.assignee_id === currentUserId}
                          />
                        ))}
                      </List>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      {active && (
        <NewTaskDialog
          currentUserId={currentUserId}
          key={newTask.key}
          onOpenChange={(isOpen) => setNewTask((current) => ({ ...current, open: isOpen }))}
          open={newTask.open}
          project={project}
        />
      )}
    </div>
  );
}

type TaskRowProps = {
  task: ProjectTask;
  assignee: string | null;
  you: boolean;
  /** The creator, the assignee, and workspace owners and admins can change a task. */
  editable: boolean;
  active: boolean;
  onStatus: (status: TaskStatus) => void;
  onDelete: () => void;
};

function TaskRow({ task, assignee, you, editable, active, onStatus, onDelete }: TaskRowProps) {
  const done = task.status === "completed";
  const sync = describeSync(task.sync_status);
  const canChange = editable && active;

  return (
    <li className="flex items-start gap-3 px-3 py-3 sm:px-4">
      {canChange ? (
        <DropdownMenu>
          <Tooltip content="Change status">
            <DropdownMenuTrigger asChild>
              <button
                aria-label={`Change the status of ${task.title}, now ${statusLabels[task.status]}`}
                className="-m-1 grid size-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-secondary pointer-coarse:size-10 pointer-coarse:-m-2.5"
                type="button"
              >
                <TaskStatusIcon status={task.status} />
              </button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>Status</DropdownMenuLabel>
            <DropdownMenuRadioGroup onValueChange={(value) => { if (value !== task.status) onStatus(value as TaskStatus); }} value={task.status}>
              {taskStatuses.map((status) => (
                <DropdownMenuRadioItem key={status} value={status}><TaskStatusIcon status={status} />{statusLabels[status]}</DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="grid size-5 shrink-0 place-items-center"><TaskStatusIcon status={task.status} /></span>
      )}

      <div className="min-w-0 flex-1">
        <p className={cn("text-sm font-medium wrap-anywhere", done && "text-muted-foreground line-through decoration-border-strong")}>{task.title}</p>
        {task.description && <p className="mt-0.5 line-clamp-2 text-13 text-pretty whitespace-pre-line text-muted-foreground">{task.description}</p>}
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-13 text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            {assignee ? <><Avatar name={assignee} size="xs" />{you ? "You" : assignee}</> : "Not assigned"}
          </span>
          {task.deadline && <><span aria-hidden="true">·</span><Due deadline={task.deadline} done={done} /></>}
          {task.priority !== "medium" && !done && (
            <><span aria-hidden="true">·</span><span className={cn(task.priority === "high" && "font-medium text-warning")}>{task.priority === "high" ? "High priority" : "Low priority"}</span></>
          )}
          {task.is_external && (
            <><span aria-hidden="true">·</span>{sync ? <Status tone={sync.tone}>{sync.label}</Status> : <span className="inline-flex items-center gap-1.5"><NotionLogo className="size-3.5" />In Notion</span>}</>
          )}
        </p>
      </div>

      {canChange && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button aria-label={`More actions for ${task.title}`} className="-my-1 shrink-0 text-subtle-foreground" size="icon" variant="ghost"><MoreHorizontal aria-hidden="true" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {!done && <DropdownMenuItem onSelect={() => onStatus("completed")}><TaskStatusIcon status="completed" />Mark as done</DropdownMenuItem>}
            <DropdownMenuItem onSelect={onDelete} tone="danger"><Trash2 aria-hidden="true" />Delete task</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}
