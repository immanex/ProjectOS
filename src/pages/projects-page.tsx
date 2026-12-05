import { useState } from "react";
import { ChevronRight, FolderKanban, Lock, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { List } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/input";
import { Page, PageHeader } from "@/components/ui/page-header";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, PageSkeleton, SkeletonList } from "@/components/ui/states";
import { Status } from "@/components/ui/status";
import { useWorkspaceTasks } from "@/home/home-data";
import { openWorkByProject } from "@/home/home-model";
import { count } from "@/lib/format";
import { ProjectDot } from "@/projects/project-dot";
import { Due } from "@/projects/task-parts";
import { useWorkspace, type ProjectSummary } from "@/workspaces/workspace-context";

type View = "active" | "archived";

const byName = (a: ProjectSummary, b: ProjectSummary) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/** Every project you can open, with how much is open in each and when it's due. */
export default function ProjectsPage() {
  const { workspace, workspaceId, projects, role, loading, openProjectDialog } = useWorkspace();
  const [view, setView] = useState<View>("active");
  const [search, setSearch] = useState("");
  const tasks = useWorkspaceTasks(workspaceId);

  if (!workspace) return <PageSkeleton />;

  const canManage = role === "owner" || role === "admin";
  const work = tasks.data ? openWorkByProject(tasks.data) : null;
  const active = projects.filter((project) => project.status === "active");
  const archived = projects.filter((project) => project.status === "archived");
  const term = search.trim().toLocaleLowerCase();
  const shown = (view === "active" ? active : archived)
    .filter((project) => !term || project.name.toLocaleLowerCase().includes(term) || (project.description ?? "").toLocaleLowerCase().includes(term))
    .sort(byName);

  return (
    <Page width="wide">
      <PageHeader
        actions={canManage ? <Button onClick={openProjectDialog}><Plus aria-hidden="true" />New project</Button> : undefined}
        description={`Everything ${workspace.name} is working on, and what's open in each.`}
        title="Projects"
      />

      {loading ? (
        <SkeletonList label="Loading projects" rows={4} />
      ) : projects.length === 0 ? (
        <EmptyState
          action={canManage ? <Button onClick={openProjectDialog}><Plus aria-hidden="true" />Create a project</Button> : undefined}
          icon={<FolderKanban />}
          title="No projects yet"
        >
          {canManage
            ? "A project keeps the messages, tasks, decisions and files for one piece of work together."
            : "When an owner or admin adds you to a project, it shows up here."}
        </EmptyState>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <Segmented
              label="Show"
              onChange={setView}
              options={[
                { value: "active", label: <>Active <span className="text-subtle-foreground">{active.length}</span></> },
                { value: "archived", label: <>Archived <span className="text-subtle-foreground">{archived.length}</span></> },
              ]}
              value={view}
            />
            <SearchInput
              aria-label="Search projects"
              containerClassName="w-full sm:w-72"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search projects"
              value={search}
            />
          </div>

          {shown.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border-strong px-4 py-8 text-center text-13 text-pretty text-muted-foreground" role="status">
              {term
                ? `No ${view} projects match “${search.trim()}”.`
                : view === "archived"
                  ? "Nothing is archived. Projects you archive are kept here, ready to read or restore."
                  : "Every project is archived. Switch to Archived to see them."}
            </p>
          ) : (
            <List>
              {shown.map((project) => {
                const counts = work?.get(project.id) ?? { open: 0, overdue: 0 };
                return (
                  <li key={project.id}>
                    <Link
                      className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3.5 transition-colors hover:bg-muted/60 sm:grid-cols-[auto_minmax(0,1fr)_11rem_9rem_auto] sm:px-5"
                      to={`/projects/${project.id}/overview`}
                    >
                      <ProjectDot className="size-2.5" color={project.color} />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 text-sm font-medium">
                          <span className="truncate">{project.name}</span>
                          {project.visibility === "private" && <><Lock aria-hidden="true" className="size-3.5 shrink-0 text-subtle-foreground" /><span className="sr-only">(private)</span></>}
                        </span>
                        {project.description && <span className="block truncate text-13 text-muted-foreground">{project.description}</span>}
                      </span>
                      <ChevronRight aria-hidden="true" className="size-4 text-subtle-foreground transition-transform group-hover:translate-x-0.5 sm:order-last" />
                      <span className="col-start-2 flex flex-wrap items-center gap-x-2 text-13 text-muted-foreground sm:col-start-auto">
                        {work ? (counts.open === 0 ? "No open tasks" : count(counts.open, "open task")) : null}
                        {counts.overdue > 0 && <Status tone="danger">{counts.overdue} overdue</Status>}
                      </span>
                      <span className="col-start-2 text-13 text-muted-foreground sm:col-start-auto">
                        {project.deadline ? <Due deadline={project.deadline} done={project.status === "archived"} /> : <span className="max-sm:hidden">No deadline</span>}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </List>
          )}
        </>
      )}
    </Page>
  );
}
