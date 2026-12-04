import { ArrowRight, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { AIQuestionPanel } from "@/ai/ai-question-panel";
import { useWorkspace } from "@/workspaces/workspace-context";

export default function AssistantPage() {
  const { workspace, projects, loading } = useWorkspace();
  const availableProjects = projects.filter((project) => project.status === "active");

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <section className="mb-1"><p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">ProjectOS AI</p><h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">AI Assistant</h1><p className="mt-2 text-sm leading-6 text-[#8f9eb8]">Ask across your workspace or open a project for a focused answer. Answers cite authorized sources and separate facts, inferences, and recommendations.</p></section>
      {workspace && <AIQuestionPanel
        description="Uses workspace messages, tasks, decisions, and the Notion pages you can access. Project-only pages remain scoped to their project audience."
        disabledReason={workspace.assistant_disabled ? "The assistant is disabled for this workspace" : undefined}
        scope={{ workspace_id: workspace.id }}
        suggestions={["Summarize current priorities", "What decisions have changed recently?", "What does our connected knowledge say about the launch?"]}
        title="Ask across the workspace"
      />}
      <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
        <header className="border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Project assistants</h2><p className="mt-1 text-xs text-[#8190a9]">Choose a project to narrow retrieval to its authorized records.</p></header>
        <div className="p-5">
          {loading && <p className="text-sm text-[#8c9ab2]" role="status">Loading projects…</p>}
          {!loading && availableProjects.length === 0 && <p className="py-8 text-center text-sm text-[#8c9ab2]">No active projects are available to your account.</p>}
          <div className="grid gap-3 md:grid-cols-2">
            {availableProjects.map((project) => <Link className="flex items-center gap-3 rounded-lg border border-[#2c3a53] bg-[#182236] p-4 hover:border-[#7469c9]" key={project.id} to={`/projects/${project.id}/ai`}><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#29264c] text-[#aba2ff]"><Sparkles size={17} /></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold text-white">{project.name}</span><span className="mt-1 block truncate text-xs text-[#8999b2]">{project.visibility === "private" ? "Private project" : "Workspace project"}</span></span><ArrowRight className="shrink-0 text-[#9e91ff]" size={15} /></Link>)}
          </div>
        </div>
      </section>
    </div>
  );
}
