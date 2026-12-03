import { useState } from "react";
import { ArrowLeft, Archive, CalendarDays, Pencil, RotateCcw, Trash2, Users } from "lucide-react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Link, Navigate, NavLink, useNavigate, useParams } from "react-router-dom";
import { z } from "zod";
import { useAuth } from "@/auth/auth-context";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";
import { ProjectScope, type ProjectRecord } from "@/projects/project-context";
import ProjectOverviewTab from "@/projects/tabs/project-overview-tab";
import ProjectChatTab from "@/projects/tabs/project-chat-tab";
import ProjectTasksTab from "@/projects/tabs/project-tasks-tab";
import ProjectFilesTab from "@/projects/tabs/project-files-tab";
import ProjectDecisionsTab from "@/projects/tabs/project-decisions-tab";
import ProjectAiTab from "@/projects/tabs/project-ai-tab";
import ProjectMembersDialog from "@/projects/project-members-dialog";

const projectTabs = [
  { key: "overview", label: "Overview" },
  { key: "chat", label: "Chat" },
  { key: "tasks", label: "Tasks" },
  { key: "files", label: "Files" },
  { key: "decisions", label: "Decisions" },
  { key: "ai", label: "AI Assistant" },
] as const;

const editSchema = z.object({
  name: z.string().trim().min(1, "Enter a project name.").max(100),
  description: z.string().max(2000),
  color: z.enum(["#8270ff", "#43c9ad", "#e9a774", "#e17fa5", "#53a7ed"]),
  start_date: z.string(),
  deadline: z.string(),
});

type EditFields = z.infer<typeof editSchema>;

function EditProjectDialog({ project, onClose }: { project: ProjectRecord; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [requestError, setRequestError] = useState("");
  const form = useForm<EditFields>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      name: project.name,
      description: project.description ?? "",
      color: (project.color as EditFields["color"]) || "#8270ff",
      start_date: project.start_date ?? "",
      deadline: project.deadline ?? "",
    },
  });

  async function submit(fields: EditFields) {
    setRequestError("");
    const { data, error } = await getSupabaseClient().from("projects").update({
      name: fields.name,
      description: fields.description.trim() || null,
      color: fields.color,
      start_date: fields.start_date || null,
      deadline: fields.deadline || null,
    }).eq("id", project.id).select("id").maybeSingle();
    if (error || !data) {
      setRequestError("We couldn't save these project changes. Check your access and try again.");
      return;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["project", project.workspace_id, project.id] }),
      queryClient.invalidateQueries({ queryKey: ["projects", project.workspace_id] }),
    ]);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#030711cc] p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section aria-labelledby="edit-project-title" aria-modal="true" className="w-full max-w-lg rounded-2xl border border-[#35445c] bg-[#151f31] p-6 shadow-2xl" role="dialog">
        <h2 className="text-xl font-extrabold text-white" id="edit-project-title">Edit project</h2>
        <form className="mt-5 space-y-4" onSubmit={form.handleSubmit(submit)}>
          <label className="block text-sm font-semibold text-[#b7c5d8]">Name<input autoFocus className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" maxLength={100} {...form.register("name")} /></label>
          {form.formState.errors.name && <p className="-mt-3 text-xs text-[#ffb9c6]">{form.formState.errors.name.message}</p>}
          <label className="block text-sm font-semibold text-[#b7c5d8]">Description<textarea className="mt-2 min-h-24 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" maxLength={2000} {...form.register("description")} /></label>
          <label className="block text-sm font-semibold text-[#b7c5d8]">Project color<select className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" {...form.register("color")}><option value="#8270ff">Violet</option><option value="#43c9ad">Teal</option><option value="#e9a774">Amber</option><option value="#e17fa5">Rose</option><option value="#53a7ed">Blue</option></select></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-[#b7c5d8]">Start date<input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" type="date" {...form.register("start_date")} /></label>
            <label className="block text-sm font-semibold text-[#b7c5d8]">Deadline<input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" type="date" {...form.register("deadline")} /></label>
          </div>
          {requestError && <p className="rounded-lg border border-[#743749] bg-[#3d1f2c] px-3 py-2 text-sm text-[#ffd0d8]" role="alert">{requestError}</p>}
          <div className="flex justify-end gap-3 pt-2"><button className="rounded-lg border border-[#34435d] px-4 py-2.5 text-sm font-semibold text-[#cbd5ed]" onClick={onClose} type="button">Cancel</button><button className="rounded-lg bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60" disabled={form.formState.isSubmitting} type="submit">{form.formState.isSubmitting ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>
  );
}

export default function ProjectPage() {
  const { projectId = "", tab = "overview" } = useParams();
  const { user } = useAuth();
  const { workspaceId, role } = useWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [editOpen, setEditOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [actionError, setActionError] = useState("");
  const [deletePending, setDeletePending] = useState(false);

  const projectQuery = useQuery({
    queryKey: ["project", workspaceId, projectId],
    enabled: Boolean(workspaceId && projectId),
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("projects")
        .select("id, workspace_id, name, description, color, status, visibility, start_date, deadline, creator_id")
        .eq("workspace_id", workspaceId!)
        .eq("id", projectId)
        .maybeSingle();
      if (error) throw error;
      return data as ProjectRecord | null;
    },
  });

  async function setProjectStatus(status: "active" | "archived") {
    if (!projectQuery.data) return;
    setActionError("");
    const { data, error } = await getSupabaseClient().from("projects").update({ status }).eq("id", projectId).select("id").maybeSingle();
    if (error || !data) {
      setActionError("We couldn't update the project status. Check your access and try again.");
      return;
    }
    await Promise.all([
      projectQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: ["projects", workspaceId] }),
    ]);
  }

  async function deleteProject(project: ProjectRecord) {
    const confirmed = window.confirm(
      `Permanently delete “${project.name}” and its ProjectOS records? Files will be removed from Storage. Pages in Notion will remain in Notion.`,
    );
    if (!confirmed) return;
    setActionError("");
    setDeletePending(true);
    const client = getSupabaseClient();
    let pendingCleanupCount = 0;
    try {
      const { data: queuedCount, error } = await client.rpc("delete_project", { p_project_id: project.id });
      if (error) {
        setActionError("We couldn't delete this project. Check your workspace role and try again.");
        return;
      }
      const { data: cleanupJobs, error: cleanupQueryError } = await client.from("file_cleanup_operations")
        .select("id")
        .eq("project_id", project.id)
        .eq("workspace_id", project.workspace_id)
        .eq("status", "queued");
      if (cleanupQueryError) {
        pendingCleanupCount = typeof queuedCount === "number" ? queuedCount : 0;
      } else {
        for (let index = 0; index < cleanupJobs.length; index += 5) {
          const batch = cleanupJobs.slice(index, index + 5);
          const results = await Promise.all(batch.map((job) => client.functions.invoke("file-cleanup-retry", { body: { operationId: job.id } })));
          pendingCleanupCount += results.filter(({ data, error: cleanupError }) => cleanupError || data?.error || data?.cleanupPending).length;
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["projects", project.workspace_id] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-tasks", project.workspace_id] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-file-cleanups", project.workspace_id] }),
        queryClient.invalidateQueries({ queryKey: ["project", project.workspace_id, project.id] }),
      ]);
      navigate("/", { replace: true, state: { projectDeleted: project.name, pendingCleanupCount } });
    } catch {
      setActionError("The project was deleted, but file cleanup status could not be confirmed. Check Settings for pending cleanup jobs.");
      await queryClient.invalidateQueries({ queryKey: ["projects", project.workspace_id] });
    } finally {
      setDeletePending(false);
    }
  }

  if (!projectTabs.some((item) => item.key === tab)) return <Navigate replace to={`/projects/${projectId}/overview`} />;
  if (projectQuery.isLoading) return <p className="py-16 text-center text-sm text-[#8c9ab2]" role="status">Loading project…</p>;
  if (projectQuery.isError) return <div className="mx-auto max-w-xl rounded-xl border border-[#743749] bg-[#3d1f2c] p-5 text-sm text-[#ffd0d8]" role="alert">We couldn't load this project. <button className="ml-2 font-bold underline" onClick={() => void projectQuery.refetch()} type="button">Try again</button></div>;
  if (!projectQuery.data) return <section className="mx-auto max-w-xl py-16 text-center"><h1 className="text-xl font-bold text-white">Project unavailable</h1><p className="mt-2 text-sm text-[#8c9ab2]">This project may have been removed or you may no longer have access.</p><Link className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#b4aaff]" to="/"><ArrowLeft size={15} /> Back to overview</Link></section>;

  const project = projectQuery.data;
  const canManage = role === "owner" || role === "admin";
  const activeTab = projectTabs.find((item) => item.key === tab)!;

  return (
    <ProjectScope.Provider value={project}>
      <div className="mx-auto max-w-[1440px]">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <Link className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#8291ab] hover:text-white" to="/"><ArrowLeft size={14} /> Workspace overview</Link>
            <div className="flex items-center gap-3">
              <span className="size-3 shrink-0 rounded-[4px]" style={{ backgroundColor: project.color ?? "#8270ff" }} />
              <h1 className="truncate text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{project.name}</h1>
              <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${project.status === "archived" ? "bg-[#303846] text-[#abb5c6]" : "bg-[#183c37] text-[#8bd8c7]"}`}>{project.status}</span>
              {project.visibility === "private" && <span className="rounded-full bg-[#272345] px-2.5 py-1 text-[10px] font-bold text-[#c1b8ff]">Private</span>}
            </div>
            {project.description && <p className="mt-2 max-w-3xl text-sm leading-6 text-[#8f9eb8]">{project.description}</p>}
            {(project.start_date || project.deadline) && <p className="mt-2 flex items-center gap-1.5 text-xs text-[#8190a9]"><CalendarDays size={13} />{project.start_date ? `Starts ${project.start_date}` : ""}{project.start_date && project.deadline ? " · " : ""}{project.deadline ? `Due ${project.deadline}` : ""}</p>}
          </div>
          {canManage && (
            <div className="flex shrink-0 items-center gap-2">
              {project.visibility === "private" && <button className="inline-flex items-center gap-2 rounded-lg border border-[#32405c] bg-[#172137] px-3 py-2 text-xs font-semibold text-[#cbd5ed] hover:bg-[#27354d]" onClick={() => setMembersOpen(true)} type="button"><Users size={14} /> Members</button>}
              <button className="inline-flex items-center gap-2 rounded-lg border border-[#32405c] bg-[#172137] px-3 py-2 text-xs font-semibold text-[#cbd5ed] hover:bg-[#27354d]" onClick={() => setEditOpen(true)} type="button"><Pencil size={14} /> Edit</button>
              <button className="inline-flex items-center gap-2 rounded-lg border border-[#32405c] bg-[#172137] px-3 py-2 text-xs font-semibold text-[#cbd5ed] hover:bg-[#27354d]" onClick={() => void setProjectStatus(project.status === "active" ? "archived" : "active")} type="button">
                {project.status === "active" ? <Archive size={14} /> : <RotateCcw size={14} />}{project.status === "active" ? "Archive" : "Restore"}
              </button>
              <button className="inline-flex items-center gap-2 rounded-lg border border-[#743749] bg-[#351f2b] px-3 py-2 text-xs font-semibold text-[#ffd0d8] hover:bg-[#4b2939] disabled:opacity-60" disabled={deletePending} onClick={() => void deleteProject(project)} type="button">
                {deletePending ? <RotateCcw className="animate-spin" size={14} /> : <Trash2 size={14} />}Delete
              </button>
            </div>
          )}
        </div>

        {actionError && <p className="mb-4 rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-sm text-[#ffd0d8]" role="alert">{actionError}</p>}

        <nav aria-label="Project sections" className="mb-6 flex gap-5 overflow-x-auto border-b border-[#26344b]">
          {projectTabs.map((item) => (
            <NavLink className={({ isActive }) => `whitespace-nowrap border-b-2 px-1 pb-3 pt-2 text-sm font-semibold transition ${isActive ? "border-[#8b77ff] text-[#ae9eff]" : "border-transparent text-[#91a0bb] hover:text-white"}`} key={item.key} to={`/projects/${project.id}/${item.key}`}>
              {item.label}
            </NavLink>
          ))}
        </nav>

        {project.status === "archived" && <div className="mb-5 rounded-lg border border-[#55516d] bg-[#25243b] px-4 py-3 text-sm text-[#c7c1ef]">This project is archived. Its records are available to read; project changes are disabled until it is restored.</div>}
        <ProjectTabContent tab={activeTab.key} project={project} userId={user?.id ?? ""} />
      </div>
      {editOpen && <EditProjectDialog onClose={() => setEditOpen(false)} project={project} />}
      {membersOpen && <ProjectMembersDialog onClose={() => setMembersOpen(false)} />}
    </ProjectScope.Provider>
  );
}

function ProjectTabContent({ tab, project, userId }: { tab: string; project: ProjectRecord; userId: string }) {
  switch (tab) {
    case "overview": return <ProjectOverviewTab />;
    case "chat": return <ProjectChatTab currentUserId={userId} />;
    case "tasks": return <ProjectTasksTab currentUserId={userId} />;
    case "files": return <ProjectFilesTab />;
    case "decisions": return <ProjectDecisionsTab currentUserId={userId} />;
    case "ai": return <ProjectAiTab />;
    default: return <p>{project.name}</p>;
  }
}
