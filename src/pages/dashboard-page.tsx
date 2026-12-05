import { useId } from "react";
import { Plus } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/auth-context";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { Page } from "@/components/ui/page-header";
import { PageSkeleton } from "@/components/ui/states";
import { AppList } from "@/home/app-list";
import { AttentionList } from "@/home/attention-list";
import { DecisionList } from "@/home/decision-list";
import { HomeAsk } from "@/home/home-ask";
import { useAppProblems, useRecentDecisions, useUnfinishedActions, useWorkspaceTasks } from "@/home/home-data";
import { buildAttention, greeting, openWorkByProject, yourNextTasks } from "@/home/home-model";
import { ProjectList } from "@/home/project-list";
import { SetupChecklist } from "@/home/setup-checklist";
import { YourTasks } from "@/home/your-tasks";
import { useWorkspace } from "@/workspaces/workspace-context";

/** Deleting a project lands here with its name in the navigation state, so the notice doesn't return on reload. */
function deletionFrom(state: unknown) {
  if (typeof state !== "object" || state === null || !("projectDeleted" in state) || typeof state.projectDeleted !== "string") return null;
  const pending = "pendingCleanupCount" in state && typeof state.pendingCleanupCount === "number" ? state.pendingCleanupCount : 0;
  return { name: state.projectDeleted, pending };
}

export default function DashboardPage() {
  const { user } = useAuth();
  const { workspace, workspaceId, projects, role, loading, openProjectDialog } = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const askId = useId();
  const userId = user?.id ?? null;
  const canManage = role === "owner" || role === "admin";
  const activeProjects = projects.filter((project) => project.status === "active");

  const tasks = useWorkspaceTasks(workspaceId);
  const actions = useUnfinishedActions(workspaceId, userId);
  // Which problems are yours to fix depends on your role, so wait for it.
  const problems = useAppProblems(workspaceId, userId, canManage, !loading);
  const decisions = useRecentDecisions(activeProjects.map((project) => project.id));

  if (!workspace) return <PageSkeleton />;

  const deletion = deletionFrom(location.state);
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const taskRows = tasks.data ?? [];
  const attention = buildAttention({
    actions: actions.data ?? [],
    tasks: taskRows,
    problems: problems.data ?? [],
    userId,
    canManage,
    projectName: (projectId) => projectsById.get(projectId)?.name ?? null,
  });
  const displayName: unknown = user?.user_metadata?.display_name;
  const name = typeof displayName === "string" && displayName.trim() ? displayName.trim() : null;
  const focusAsk = () => {
    const field = document.getElementById(askId);
    field?.scrollIntoView({ block: "center", behavior: "smooth" });
    field?.focus({ preventScroll: true });
  };

  return (
    <div className="relative isolate">
      <div aria-hidden="true" className="absolute inset-x-0 top-0 -z-10 h-[30rem] bg-[radial-gradient(56rem_22rem_at_28%_-7rem,var(--wash-strong),transparent_70%)]" />
      <Page width="wide">
        {deletion && (
          <Notice className="mb-8" onDismiss={() => navigate(location.pathname, { replace: true, state: null })} tone="success">
            “{deletion.name}” was deleted. {deletion.pending > 0
              ? <>{deletion.pending === 1 ? "One stored file is" : `${deletion.pending} stored files are`} still waiting to be removed. You can retry in <Link className="rounded-sm font-semibold text-brand hover:underline" to="/settings">Settings</Link>.</>
              : "Its stored files were removed too."}
          </Notice>
        )}

        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="min-w-0">
            <h1 className="text-2xl leading-tight font-semibold tracking-[-0.03em] wrap-anywhere sm:text-[2rem]">{greeting(name)}</h1>
            <p className="mt-1.5 text-15 text-pretty text-muted-foreground">Here's where things stand in {workspace.name}.</p>
          </div>
          {canManage && <Button onClick={openProjectDialog} variant="outline"><Plus aria-hidden="true" />New project</Button>}
        </header>

        <div className="mt-7">
          <HomeAsk canManage={canManage} id={askId} workspace={workspace} />
        </div>

        {canManage && !loading && (
          <SetupChecklist
            className="mt-10"
            hasProjects={projects.length > 0}
            key={workspace.id}
            onAsk={workspace.assistant_disabled ? undefined : focusAsk}
            onCreateProject={openProjectDialog}
            workspace={workspace}
          />
        )}

        <div className="mt-12 grid gap-12 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start lg:gap-x-10 xl:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="space-y-12">
            <AttentionList
              failed={tasks.isError}
              items={attention}
              loading={loading || tasks.isLoading || actions.isLoading || problems.isLoading}
              onRetry={() => void tasks.refetch()}
              retrying={tasks.isFetching}
            />
            {/* Tasks and decisions live in projects, so until there is one these would only repeat that they're empty. */}
            {(loading || activeProjects.length > 0) && (
              <>
                <YourTasks failed={tasks.isError} loading={tasks.isLoading} projectsById={projectsById} tasks={yourNextTasks(taskRows, userId)} />
                <DecisionList decisions={decisions.data ?? []} failed={decisions.isError} loading={loading || decisions.isLoading} projectsById={projectsById} />
              </>
            )}
          </div>
          <div className="space-y-12">
            <ProjectList
              loading={loading}
              onCreate={canManage ? openProjectDialog : undefined}
              projects={activeProjects}
              work={tasks.data ? openWorkByProject(tasks.data) : null}
            />
            <AppList workspaceId={workspace.id} />
          </div>
        </div>
      </Page>
    </div>
  );
}
