import { Link, useLocation, useNavigate } from "react-router-dom";
import { AIQuestionPanel } from "@/ai/ai-question-panel";
import { questionFrom } from "@/ai/handover";
import { NotionTaskActionPanel } from "@/ai/notion-task-action-panel";
import { useProject } from "@/projects/project-context";
import { useWorkspace } from "@/workspaces/workspace-context";

export default function ProjectAiTab() {
  const project = useProject();
  const { workspace, role } = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const canManage = role === "owner" || role === "admin";
  const archived = project.status !== "active";
  const disabledReason = workspace?.assistant_disabled
    ? <>The assistant is turned off for this workspace. {canManage ? <>You can turn it on in <Link className="font-semibold text-brand hover:underline" to="/settings">Settings</Link>.</> : "An owner or admin can turn it on in Settings."}</>
    : archived ? "This project is archived. Restore it to ask about it." : undefined;

  return (
    <div className="space-y-10">
      <AIQuestionPanel
        description="Ask about this project's messages, tasks and decisions, and anything connected that's shared with it. You can also ask for a task or a meeting. Nothing is created until you approve it."
        disabledReason={disabledReason}
        // A question started on the overview arrives in the navigation state, and is asked once.
        initialQuestion={disabledReason ? undefined : questionFrom(location.state)}
        key={project.id}
        onHandover={() => navigate(location.pathname, { replace: true, state: null })}
        scope={{ project_id: project.id }}
        suggestions={["Where does this project stand?", "What's still open, and what's at risk?", "What have we decided, and why?"]}
        title={`Ask about ${project.name}`}
      />
      <NotionTaskActionPanel disabledReason={archived ? "This project is archived, so tasks can't be created for it." : undefined} />
    </div>
  );
}
