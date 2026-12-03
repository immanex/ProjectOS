import { ArrowRight, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { useWorkspace } from "@/workspaces/workspace-context";

export default function AssistantPage() {
  const { workspace, projects, loading } = useWorkspace();
  const availableProjects = projects.filter((project) => project.status === "active");

  return (
    <div className="mx-auto max-w-5xl">
      <section className="mb-7"><p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Knowledge hub</p><h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">Project Assistant</h1><p className="mt-2 text-sm leading-6 text-[#8f9eb8]">Choose a project to ask questions about its authorized messages, tasks, and decisions.</p></section>
      <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
        <header className="border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Projects in {workspace?.name}</h2></header>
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
