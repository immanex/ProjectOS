import { ChevronRight, Lock, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { List, Section } from "@/components/ui/card";
import { MetaList } from "@/components/ui/meta-list";
import { SkeletonList } from "@/components/ui/states";
import { Status } from "@/components/ui/status";
import { count } from "@/lib/format";
import { ProjectDot } from "@/projects/project-dot";
import type { ProjectSummary } from "@/workspaces/workspace-context";

type ProjectListProps = {
  projects: ProjectSummary[];
  /** Open and overdue tasks per project. Null until tasks load, or if they can't. */
  work: Map<string, { open: number; overdue: number }> | null;
  loading: boolean;
  /** For owners and admins, who can start a project. */
  onCreate?: () => void;
};

/** Your active projects at a glance: how much is open in each, and whether anything is late. */
export function ProjectList({ projects, work, loading, onCreate }: ProjectListProps) {
  return (
    <Section title="Projects">
      {loading ? (
        <SkeletonList label="Loading projects" rows={3} />
      ) : projects.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong px-4 py-4 sm:px-5">
          <p className="text-13 text-pretty text-muted-foreground">
            {onCreate
              ? "A project keeps the messages, tasks, decisions and files for one piece of work together."
              : "You're not in any projects yet. When an owner or admin adds you to one, it shows up here."}
          </p>
          {onCreate && <Button className="mt-3" onClick={onCreate} size="sm" variant="outline"><Plus aria-hidden="true" />Create a project</Button>}
        </div>
      ) : (
        <List>
          {projects.map((project) => {
            const counts = work?.get(project.id) ?? { open: 0, overdue: 0 };
            return (
              <li key={project.id}>
                <Link className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/60" to={`/projects/${project.id}/overview`}>
                  <ProjectDot className="size-2.5" color={project.color} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-sm font-medium">
                      <span className="truncate">{project.name}</span>
                      {project.visibility === "private" && <><Lock aria-hidden="true" className="size-3.5 shrink-0 text-subtle-foreground" /><span className="sr-only">(private)</span></>}
                    </p>
                    {work && (
                      <MetaList className="text-13 text-muted-foreground">
                        <span>{counts.open === 0 ? "No open tasks" : count(counts.open, "open task")}</span>
                        {counts.overdue > 0 && <Status tone="danger">{counts.overdue} overdue</Status>}
                      </MetaList>
                    )}
                  </div>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-subtle-foreground transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            );
          })}
        </List>
      )}
    </Section>
  );
}
