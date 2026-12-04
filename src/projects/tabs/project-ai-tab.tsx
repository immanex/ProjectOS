import { BookOpenText } from "lucide-react";
import { Link } from "react-router-dom";
import { AIQuestionPanel } from "@/ai/ai-question-panel";
import { NotionTaskActionPanel } from "@/ai/notion-task-action-panel";
import { useProject } from "@/projects/project-context";
import { useWorkspace } from "@/workspaces/workspace-context";

export default function ProjectAiTab() {
  const project = useProject();
  const { workspace } = useWorkspace();
  const disabledReason = workspace?.assistant_disabled
    ? "The assistant is disabled for this workspace"
    : project.status !== "active" ? "Archived project" : undefined;

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(280px,.85fr)]">
      <AIQuestionPanel
        description="Answers use project messages, tasks, decisions, and Notion pages explicitly shared with this project or workspace."
        disabledReason={disabledReason}
        scope={{ project_id: project.id }}
        suggestions={["Summarize this project", "What tasks are still open?", "What decisions were recorded?"]}
        title="Project Assistant"
      />
      <aside className="h-fit rounded-xl border border-[#26344a] bg-[#121a29] p-5">
        <h2 className="text-sm font-bold text-[#eff4ff]">Project context</h2>
        <p className="mt-2 text-xs leading-5 text-[#8c9ab2]">The assistant checks current project membership and each Notion resource audience before retrieval.</p>
        <div className="mt-4 space-y-2">
          <Link className="flex items-center justify-between rounded-lg bg-[#182338] px-3 py-2.5 text-xs font-semibold text-[#c5d0e3] hover:bg-[#202942]" to={`/projects/${project.id}/chat`}>Messages <BookOpenText size={14} className="text-[#a69bfd]" /></Link>
          <Link className="flex items-center justify-between rounded-lg bg-[#182338] px-3 py-2.5 text-xs font-semibold text-[#c5d0e3] hover:bg-[#202942]" to={`/projects/${project.id}/tasks`}>Tasks <BookOpenText size={14} className="text-[#a69bfd]" /></Link>
          <Link className="flex items-center justify-between rounded-lg bg-[#182338] px-3 py-2.5 text-xs font-semibold text-[#c5d0e3] hover:bg-[#202942]" to={`/projects/${project.id}/decisions`}>Decisions <BookOpenText size={14} className="text-[#a69bfd]" /></Link>
        </div>
      </aside>
      <div className="xl:col-span-2"><NotionTaskActionPanel disabledReason={project.status !== "active" ? "Archived project" : undefined} /></div>
    </div>
  );
}
