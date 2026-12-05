import { useState, type CSSProperties } from "react";
import { Archive, ChevronLeft, Lock, MoreHorizontal, Pencil, RotateCcw, Trash2, UsersRound } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, NavLink, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "@/auth/auth-context";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { confirmAction } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Notice } from "@/components/ui/notice";
import { Page } from "@/components/ui/page-header";
import { EmptyState, ErrorState, LoadingLine, Skeleton } from "@/components/ui/states";
import { Status } from "@/components/ui/status";
import { cn } from "@/lib/cn";
import { daysFromNow, nearbyDate } from "@/lib/format";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";
import { EditProjectDialog } from "@/projects/edit-project-dialog";
import { ProjectScope, type ProjectRecord } from "@/projects/project-context";
import { ProjectDot } from "@/projects/project-dot";
import ProjectMembersDialog from "@/projects/project-members-dialog";
import ProjectAiTab from "@/projects/tabs/project-ai-tab";
import ProjectChatTab from "@/projects/tabs/project-chat-tab";
import ProjectDecisionsTab from "@/projects/tabs/project-decisions-tab";
import ProjectFilesTab from "@/projects/tabs/project-files-tab";
import ProjectOverviewTab from "@/projects/tabs/project-overview-tab";
import ProjectTasksTab from "@/projects/tabs/project-tasks-tab";

/* The keys are part of each tab's address, so they stay as they are even where the label reads differently. */
const projectTabs = [
  { key: "overview", label: "Overview" },
  { key: "ai", label: "Assistant" },
  { key: "tasks", label: "Tasks" },
  { key: "chat", label: "Chat" },
  { key: "files", label: "Files" },
  { key: "decisions", label: "Decisions" },
] as const;

type TabKey = (typeof projectTabs)[number]["key"];

export default function ProjectPage() {
  const { projectId = "", tab = "overview" } = useParams();
  const { user } = useAuth();
  const { workspaceId, role } = useWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // New keys each time they open, so each starts from the project as it is now.
  const [editDialog, setEditDialog] = useState({ open: false, key: 0 });
  const [membersDialog, setMembersDialog] = useState({ open: false, key: 0 });
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState<"status" | "delete" | null>(null);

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
    setBusy("status");
    const { data, error } = await getSupabaseClient().from("projects").update({ status }).eq("id", projectId).select("id").maybeSingle();
    if (error || !data) {
      setBusy(null);
      setActionError(status === "archived"
        ? "We couldn't archive the project. Check your access and try again."
        : "We couldn't restore the project. Check your access and try again.");
      return;
    }
    await Promise.all([
      projectQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: ["projects", workspaceId] }),
    ]);
    setBusy(null);
  }

  async function deleteProject(project: ProjectRecord) {
    const confirmed = await confirmAction({
      title: `Delete ${project.name}?`,
      description: "Its messages, tasks, decisions and files will be removed from ProjectOS for everyone. Pages in Notion stay in Notion. This can't be undone.",
      confirmLabel: "Delete project",
      tone: "danger",
    });
    if (!confirmed) return;
    setActionError("");
    setBusy("delete");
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
      setActionError("The project was deleted, but we couldn't confirm that its stored files were removed. Settings lists any files still waiting to be removed.");
      await queryClient.invalidateQueries({ queryKey: ["projects", project.workspace_id] });
    } finally {
      setBusy(null);
    }
  }

  if (!projectTabs.some((item) => item.key === tab)) return <Navigate replace to={`/projects/${projectId}/overview`} />;
  // Pending also covers the moment before the workspace is known and the query can start.
  if (projectQuery.isPending) return <ProjectSkeleton />;
  if (projectQuery.isError) {
    return <Page width="wide"><ErrorState onRetry={() => void projectQuery.refetch()} retrying={projectQuery.isFetching} title="This project didn't load" titleAs="h1" /></Page>;
  }
  if (!projectQuery.data) {
    return (
      <Page width="wide">
        <EmptyState
          action={<Link className={buttonVariants({ variant: "outline" })} to="/projects">See all projects</Link>}
          title="This project isn't available"
          titleAs="h1"
        >
          It may have been deleted, or you may no longer have access to it.
        </EmptyState>
      </Page>
    );
  }

  const project = projectQuery.data;
  const canManage = role === "owner" || role === "admin";
  const archived = project.status === "archived";
  const isPrivate = project.visibility === "private";
  const wash = { "--project": project.color ?? "var(--primary)" } as CSSProperties;

  return (
    <ProjectScope.Provider value={project}>
      <div className="relative isolate">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 -z-10 h-80 bg-[radial-gradient(46rem_17rem_at_22%_-6rem,color-mix(in_oklab,var(--project)_15%,transparent),transparent_72%)]"
          style={wash}
        />
        <Page width="wide">
          <Link className="-ml-1 inline-flex items-center gap-1 rounded-md px-1 text-13 font-medium text-muted-foreground transition-colors hover:text-foreground" to="/projects">
            <ChevronLeft aria-hidden="true" className="size-4" />Projects
          </Link>

          <header className="mt-4 flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
            <div className="min-w-0 max-w-3xl">
              <div className="flex items-center gap-3">
                <ProjectDot className="size-3" color={project.color} />
                <h1 className="text-2xl leading-tight font-semibold tracking-[-0.025em] wrap-anywhere sm:text-[1.75rem]">{project.name}</h1>
              </div>
              <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-13 text-muted-foreground">
                {archived && <Status tone="neutral">Archived</Status>}
                <span className="inline-flex items-center gap-1.5">
                  {isPrivate ? <Lock aria-hidden="true" className="size-3.5" /> : <UsersRound aria-hidden="true" className="size-3.5" />}
                  {isPrivate ? "Private" : "Everyone in the workspace"}
                </span>
                <Schedule project={project} />
              </p>
              {project.description && <p className="mt-3 max-w-[68ch] text-15 text-pretty text-muted-foreground">{project.description}</p>}
            </div>
            {canManage && (
              <div className="flex items-center gap-2">
                {isPrivate && (
                  <Button onClick={() => setMembersDialog((current) => ({ open: true, key: current.key + 1 }))} variant="outline">
                    <UsersRound aria-hidden="true" />Members
                  </Button>
                )}
                <Button onClick={() => setEditDialog((current) => ({ open: true, key: current.key + 1 }))} variant="outline">
                  <Pencil aria-hidden="true" />Edit
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button aria-label="More project actions" disabled={busy !== null} size="icon" variant="outline"><MoreHorizontal aria-hidden="true" /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    {archived
                      ? <DropdownMenuItem onSelect={() => void setProjectStatus("active")}><RotateCcw aria-hidden="true" />Restore project</DropdownMenuItem>
                      : <DropdownMenuItem onSelect={() => void setProjectStatus("archived")}><Archive aria-hidden="true" />Archive project</DropdownMenuItem>}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => void deleteProject(project)} tone="danger"><Trash2 aria-hidden="true" />Delete project</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </header>

          <nav aria-label="Project sections" className="-mx-4 mt-7 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
            <ul className="flex min-w-max gap-6 border-b">
              {projectTabs.map((item) => (
                <li key={item.key}>
                  <NavLink
                    className={({ isActive }) => cn(
                      "-mb-px flex h-11 items-center border-b-2 text-sm font-medium transition-colors",
                      isActive ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:border-border-strong hover:text-foreground",
                    )}
                    to={`/projects/${project.id}/${item.key}`}
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>

          {busy === "delete" && <LoadingLine className="mt-6">Deleting {project.name} and its files</LoadingLine>}
          {actionError && <Notice className="mt-6" onDismiss={() => setActionError("")} tone="danger">{actionError}</Notice>}
          {archived && (
            <Notice
              action={canManage ? <Button loading={busy === "status"} onClick={() => void setProjectStatus("active")} size="sm" variant="outline">Restore</Button> : undefined}
              className="mt-6 items-center"
              tone="neutral"
            >
              This project is archived. Its chat, tasks and decisions can be read, but not changed until it's restored.
            </Notice>
          )}

          <div className="pt-8">
            <ProjectTabContent project={project} tab={tab as TabKey} userId={user?.id ?? ""} />
          </div>
        </Page>
      </div>

      {canManage && (
        <>
          <EditProjectDialog
            key={`edit-${editDialog.key}`}
            onOpenChange={(open) => setEditDialog((current) => ({ ...current, open }))}
            open={editDialog.open}
            project={project}
          />
          {isPrivate && (
            <ProjectMembersDialog
              key={`members-${membersDialog.key}`}
              onOpenChange={(open) => setMembersDialog((current) => ({ ...current, open }))}
              open={membersDialog.open}
            />
          )}
        </>
      )}
    </ProjectScope.Provider>
  );
}

/** When it started and when it's due, in words that read naturally after the label. */
function Schedule({ project }: { project: ProjectRecord }) {
  const late = project.deadline !== null && project.status === "active" && daysFromNow(project.deadline) < 0;
  return (
    <>
      {project.start_date && <span>{daysFromNow(project.start_date) > 0 ? "Starts" : "Started"} {nearbyDate(project.start_date)}</span>}
      {project.deadline && (
        <span className={cn(late && "font-medium text-danger")}>{late ? "Was due" : "Due"} {nearbyDate(project.deadline)}</span>
      )}
    </>
  );
}

function ProjectSkeleton() {
  return (
    <Page width="wide">
      <div role="status">
        <span className="sr-only">Loading project</span>
        <Skeleton className="h-4 w-20" />
        <Skeleton className="mt-6 h-8 w-72 max-w-full" />
        <Skeleton className="mt-3 h-4 w-96 max-w-full" />
        <div className="mt-8 flex gap-6 border-b pb-3">
          {["w-16", "w-18", "w-12", "w-10", "w-10", "w-18"].map((width, index) => <Skeleton className={cn("h-4", width)} key={index} />)}
        </div>
      </div>
    </Page>
  );
}

function ProjectTabContent({ tab, project, userId }: { tab: TabKey; project: ProjectRecord; userId: string }) {
  switch (tab) {
    case "overview": return <ProjectOverviewTab />;
    case "ai": return <ProjectAiTab />;
    case "tasks": return <ProjectTasksTab currentUserId={userId} />;
    case "chat": return <ProjectChatTab currentUserId={userId} />;
    case "files": return <ProjectFilesTab />;
    case "decisions": return <ProjectDecisionsTab currentUserId={userId} />;
    default: return <p>{project.name}</p>;
  }
}
