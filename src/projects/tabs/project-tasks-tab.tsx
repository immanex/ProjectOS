import { useEffect, useMemo, useState } from "react";
import { Check, Circle, Clock3, Plus, Trash2 } from "lucide-react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";
import { useWorkspace } from "@/workspaces/workspace-context";

type Task = {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  assignee_id: string | null;
  priority: "high" | "medium" | "low";
  status: "todo" | "in_progress" | "in_review" | "completed";
  deadline: string | null;
  creator_id: string;
  is_external: boolean;
  sync_status: string | null;
};
type Participant = { id: string; display_name: string };

const newTaskSchema = z.object({
  title: z.string().trim().min(1, "Enter a task title.").max(150, "Use 150 characters or fewer."),
  description: z.string().max(10000, "Use 10,000 characters or fewer."),
  assigneeId: z.string(),
  priority: z.enum(["high", "medium", "low"]),
  deadline: z.string(),
});
type NewTaskFields = z.infer<typeof newTaskSchema>;

const statuses: Task["status"][] = ["todo", "in_progress", "in_review", "completed"];
const statusLabels: Record<Task["status"], string> = { todo: "To do", in_progress: "In progress", in_review: "In review", completed: "Completed" };

export default function ProjectTasksTab({ currentUserId }: { currentUserId: string }) {
  const project = useProject();
  const { role } = useWorkspace();
  const queryClient = useQueryClient();
  const [requestError, setRequestError] = useState("");
  const canManage = role === "owner" || role === "admin";
  const tasksKey = useMemo(() => ["project-tasks", project.id] as const, [project.id]);

  const tasksQuery = useQuery({
    queryKey: tasksKey,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("tasks")
        .select("id, project_id, title, description, assignee_id, priority, status, deadline, creator_id, is_external, sync_status")
        .eq("project_id", project.id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as Task[];
    },
  });

  const participantsQuery = useQuery({
    queryKey: ["project-participants", project.id],
    queryFn: async () => {
      const client = getSupabaseClient();
      let userIds: string[];
      if (project.visibility === "private") {
        const { data, error } = await client.from("project_members").select("user_id").eq("project_id", project.id);
        if (error) throw error;
        userIds = (data as { user_id: string }[]).map((row) => row.user_id);
      } else {
        const { data, error } = await client.from("workspace_members").select("user_id").eq("workspace_id", project.workspace_id);
        if (error) throw error;
        userIds = (data as { user_id: string }[]).map((row) => row.user_id);
      }
      if (!userIds.length) return [];
      const { data, error } = await client.from("profiles").select("id, display_name").in("id", userIds).order("display_name");
      if (error) throw error;
      return data as Participant[];
    },
  });

  useEffect(() => {
    const client = getSupabaseClient();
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
  }, [project.id, queryClient, tasksKey]);

  const form = useForm<NewTaskFields>({
    resolver: zodResolver(newTaskSchema),
    defaultValues: { title: "", description: "", assigneeId: "", priority: "medium", deadline: "" },
  });

  async function createTask(fields: NewTaskFields) {
    setRequestError("");
    const { error } = await getSupabaseClient().from("tasks").insert({
      project_id: project.id,
      title: fields.title,
      description: fields.description.trim() || null,
      assignee_id: fields.assigneeId || null,
      priority: fields.priority,
      deadline: fields.deadline || null,
    });
    if (error) {
      setRequestError("We couldn't create the task. Check the assignee and project access, then try again.");
      return;
    }
    form.reset({ title: "", description: "", assigneeId: "", priority: "medium", deadline: "" });
    await tasksQuery.refetch();
  }

  async function updateTask(task: Task, update: Partial<Pick<Task, "status" | "priority" | "deadline">>) {
    setRequestError("");
    const { data, error } = await getSupabaseClient().from("tasks").update(update)
      .eq("id", task.id).eq("project_id", project.id).select("id").maybeSingle();
    if (error || !data) {
      setRequestError("We couldn't update that task. Only its creator, assignee, or an authorized workspace admin can edit it.");
      return;
    }
    await tasksQuery.refetch();
  }

  async function deleteTask(task: Task) {
    if (!window.confirm(`Delete “${task.title}”?`)) return;
    setRequestError("");
    const { data, error } = await getSupabaseClient().from("tasks").update({ deleted_at: new Date().toISOString() })
      .eq("id", task.id).eq("project_id", project.id).select("id").maybeSingle();
    if (error || !data) {
      setRequestError("We couldn't delete that task. Only its creator, assignee, or an authorized workspace admin can remove it.");
      return;
    }
    await tasksQuery.refetch();
  }

  const tasks = tasksQuery.data ?? [];
  const openCount = tasks.filter((task) => task.status !== "completed").length;
  const completion = tasks.length === 0 ? 0 : Math.round(((tasks.length - openCount) / tasks.length) * 100);
  const grouped = statuses.map((status) => ({ status, tasks: tasks.filter((task) => task.status === status) }));

  return (
    <div className="space-y-5">
      {requestError && <p className="rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-sm text-[#ffd0d8]" role="alert">{requestError}</p>}
      {tasksQuery.isError && <p className="rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-sm text-[#ffd0d8]" role="alert">Tasks couldn't load. <button className="ml-2 font-bold underline" onClick={() => void tasksQuery.refetch()} type="button">Retry</button></p>}

      <section className="rounded-xl border border-[#26344a] bg-[#121a29] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-sm font-bold text-[#eff4ff]">Task progress</h2><p className="mt-1 text-xs text-[#8190a9]">{openCount} open of {tasks.length} total tasks</p></div>
          <strong className="text-xl text-white">{completion}%</strong>
        </div>
        <div aria-label={`${completion}% complete`} className="mt-4 h-2 overflow-hidden rounded-full bg-[#2b3750]" role="progressbar" aria-valuenow={completion} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-gradient-to-r from-[#7c6af7] to-[#4bbac1]" style={{ width: `${completion}%` }} /></div>
      </section>

      {project.status === "active" && (
        <details className="rounded-xl border border-[#26344a] bg-[#121a29]" open>
          <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-4 text-sm font-bold text-[#eff4ff]"><Plus size={16} className="text-[#a69bfd]" /> Add a task</summary>
          <form className="grid gap-3 border-t border-[#27344a] p-5 md:grid-cols-2" onSubmit={form.handleSubmit(createTask)}>
            <label className="text-xs font-semibold text-[#b7c5d8] md:col-span-2">Task title<input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc]" maxLength={150} placeholder="What needs to get done?" {...form.register("title")} />{form.formState.errors.title && <span className="mt-1 block text-xs text-[#ffb9c6]">{form.formState.errors.title.message}</span>}</label>
            <label className="text-xs font-semibold text-[#b7c5d8] md:col-span-2">Description <span className="font-normal text-[#7887a0]">(optional)</span><textarea className="mt-2 min-h-20 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc]" maxLength={10000} {...form.register("description")} /></label>
            <label className="text-xs font-semibold text-[#b7c5d8]">Assignee <span className="font-normal text-[#7887a0]">(optional)</span><select className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc]" {...form.register("assigneeId")}><option value="">Unassigned</option>{(participantsQuery.data ?? []).map((person) => <option key={person.id} value={person.id}>{person.display_name}{person.id === currentUserId ? " (you)" : ""}</option>)}</select>{participantsQuery.isError && <span className="mt-1 block text-xs text-[#ffb9c6]">Project members couldn't load.</span>}</label>
            <label className="text-xs font-semibold text-[#b7c5d8]">Priority<select className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc]" {...form.register("priority")}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label>
            <label className="text-xs font-semibold text-[#b7c5d8]">Deadline <span className="font-normal text-[#7887a0]">(optional)</span><input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc]" type="date" {...form.register("deadline")} /></label>
            <div className="flex items-end justify-end"><button className="inline-flex items-center gap-2 rounded-lg bg-[#7868f9] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#8c7bff] disabled:opacity-50" disabled={form.formState.isSubmitting} type="submit"><Plus size={15} />{form.formState.isSubmitting ? "Saving…" : "Add task"}</button></div>
          </form>
        </details>
      )}

      {tasksQuery.isLoading && <p className="py-8 text-center text-sm text-[#8c9ab2]" role="status">Loading tasks…</p>}
      {!tasksQuery.isLoading && !tasksQuery.isError && tasks.length === 0 && <div className="rounded-xl border border-dashed border-[#34435d] py-12 text-center"><p className="text-sm font-semibold text-white">No tasks yet</p><p className="mt-1 text-xs text-[#8c9ab2]">Tasks created here are stored with the project.</p></div>}

      <div className="grid gap-4 xl:grid-cols-2">
        {grouped.map((group) => (
          <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]" key={group.status}>
            <header className="flex items-center justify-between border-b border-[#27344a] px-4 py-3"><h3 className="text-xs font-bold text-[#dbe3f5]">{statusLabels[group.status]}</h3><span className="rounded bg-[#202a42] px-2 py-1 text-[10px] text-[#9eacc3]">{group.tasks.length}</span></header>
            <div className="p-3">
              {group.tasks.length === 0 ? <p className="px-2 py-4 text-xs text-[#71819a]">No tasks in this status.</p> : group.tasks.map((task) => {
                const editable = canManage || task.creator_id === currentUserId || task.assignee_id === currentUserId;
                const overdue = task.deadline && task.deadline < new Date().toISOString().slice(0, 10) && task.status !== "completed";
                return (
                  <article className={`mb-2 rounded-lg border border-[#2b3951] bg-[#182338] p-3 last:mb-0 ${task.status === "completed" ? "opacity-75" : ""}`} key={task.id}>
                    <div className="flex items-start gap-2.5">
                      <span className={`mt-0.5 ${task.status === "completed" ? "text-[#72d4b5]" : "text-[#8998b3]"}`}>{task.status === "completed" ? <Check size={17} /> : <Circle size={17} />}</span>
                      <div className="min-w-0 flex-1">
                        <p className={`text-sm font-semibold text-[#e6edfc] ${task.status === "completed" ? "line-through" : ""}`}>{task.title}</p>
                        {task.description && <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-[#8796ae]">{task.description}</p>}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-[#879ab8]">
                          <span className={`rounded px-1.5 py-1 ${task.priority === "high" ? "bg-[#4d2b3b] text-[#ffacba]" : task.priority === "low" ? "bg-[#253d38] text-[#95ddca]" : "bg-[#403928] text-[#e5ce8c]"}`}>{task.priority} priority</span>
                          <span className="rounded bg-[#29334c] px-1.5 py-1">{task.assignee_id === currentUserId ? "Assigned to you" : task.assignee_id ? "Assigned" : "Unassigned"}</span>
                          {task.deadline && <span className={`inline-flex items-center gap-1 rounded px-1.5 py-1 ${overdue ? "bg-[#4d2b3b] text-[#ffacba]" : "bg-[#29334c]"}`}><Clock3 size={10} />{overdue ? "Overdue · " : "Due "}{task.deadline}</span>}
                          {task.sync_status && <span className="rounded bg-[#273b4a] px-1.5 py-1 text-[#9ec9da]">Sync: {task.sync_status.replaceAll("_", " ")}</span>}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {editable && project.status === "active" && !task.is_external && (
                          <select aria-label={`Change status for ${task.title}`} className="max-w-28 rounded-md border border-[#34435d] bg-[#0d1523] px-2 py-1.5 text-[10px] text-[#dbe3f5]" onChange={(event) => void updateTask(task, { status: event.target.value as Task["status"] })} value={task.status}>
                            {statuses.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
                          </select>
                        )}
                        {(task.creator_id === currentUserId || task.assignee_id === currentUserId || canManage) && project.status === "active" && <button aria-label={`Delete ${task.title}`} className="rounded-md p-1.5 text-[#8291ab] hover:bg-[#442f46] hover:text-[#ffb3c0]" onClick={() => void deleteTask(task)} type="button"><Trash2 size={13} /></button>}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
