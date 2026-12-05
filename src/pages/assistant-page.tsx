import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import type { ActionApp } from "@/actions/action-records";
import { AIQuestionPanel } from "@/ai/ai-question-panel";
import { ScopePicker } from "@/ai/scope-picker";
import { PageSkeleton } from "@/components/ui/states";
import { useWorkspace } from "@/workspaces/workspace-context";

/* Home hands a question, or an action to approve or check, over in the navigation state, so neither lands in the
   address bar or survives a reload. */
function questionFrom(state: unknown) {
  if (typeof state !== "object" || state === null || !("question" in state)) return undefined;
  return typeof state.question === "string" && state.question.trim() ? state.question : undefined;
}

function actionFrom(state: unknown): { app: ActionApp; id: string } | undefined {
  if (typeof state !== "object" || state === null || !("action" in state)) return undefined;
  const { action } = state;
  if (typeof action !== "object" || action === null || !("app" in action) || !("id" in action)) return undefined;
  if ((action.app !== "google-calendar" && action.app !== "notion") || typeof action.id !== "string") return undefined;
  return { app: action.app, id: action.id };
}

export default function AssistantPage() {
  const { workspace, projects, role, loading } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const projectParam = searchParams.get("project");
  const activeProjects = projects.filter((project) => project.status === "active");
  const project = projectParam ? activeProjects.find((candidate) => candidate.id === projectParam) ?? null : null;

  // Until projects load, a project in the address can't be told apart from one you can't open.
  if (!workspace || (projectParam && loading)) return <PageSkeleton />;
  if (projectParam && !project) return <Navigate replace state={location.state} to="/assistant" />;

  const canManage = role === "owner" || role === "admin";
  const disabledReason = workspace.assistant_disabled
    ? <>The assistant is turned off for this workspace. {canManage ? <>You can turn it on in <Link className="font-semibold text-brand hover:underline" to="/settings">Settings</Link>.</> : "An owner or admin can turn it on in Settings."}</>
    : undefined;

  return (
    <>
      <h1 className="sr-only">AI Assistant</h1>
      <AIQuestionPanel
        description={project
          ? "Ask about this project's messages, tasks and decisions, and anything connected that's shared with it. You can also ask for a task or a meeting. Nothing is created until you approve it."
          : "Ask about anything in the projects you're part of and the apps you've connected. Every answer shows where it came from, and nothing changes in your apps until you approve it."}
        disabledReason={disabledReason}
        initialAction={actionFrom(location.state)}
        initialQuestion={questionFrom(location.state)}
        key={`${workspace.id}:${project?.id ?? "everything"}`}
        layout="page"
        onHandover={() => navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null })}
        scope={project ? { project_id: project.id } : { workspace_id: workspace.id }}
        scopePicker={(
          <ScopePicker
            onChange={(projectId) => setSearchParams(projectId ? { project: projectId } : {})}
            projects={activeProjects}
            value={project?.id ?? null}
            workspace={workspace}
          />
        )}
        suggestions={project
          ? ["Where does this project stand?", "What's still open, and what's at risk?", "What have we decided, and why?", "Who is working on what?"]
          : ["What needs my attention this week?", "Which tasks are overdue, and who owns them?", "What have we decided recently, and why?", "Summarize what changed across my projects this week"]}
        title={project ? `Ask about ${project.name}` : "What would you like to know?"}
      />
    </>
  );
}
