import { Link } from "react-router-dom";
import { List, Section } from "@/components/ui/card";
import { SkeletonList } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import { daysFromNow, nearbyDate } from "@/lib/format";
import { ProjectDot } from "@/projects/project-dot";
import type { ProjectSummary } from "@/workspaces/workspace-context";
import type { WorkspaceTask } from "./home-data";

function Due({ deadline }: { deadline: string }) {
  const days = daysFromNow(deadline);
  if (days < 0) return <span className="font-medium text-danger">Was due {nearbyDate(deadline)}</span>;
  return <span className={cn(days === 0 && "font-medium text-foreground")}>Due {nearbyDate(deadline)}</span>;
}

type YourTasksProps = {
  tasks: WorkspaceTask[];
  loading: boolean;
  failed: boolean;
  projectsById: Map<string, ProjectSummary>;
};

/** Your next few open tasks, across every project. */
export function YourTasks({ tasks, loading, failed, projectsById }: YourTasksProps) {
  return (
    <Section action={<Link className="rounded-sm text-13 font-semibold text-brand hover:underline" to="/tasks">See all</Link>} title="Your tasks">
      {loading ? (
        <SkeletonList label="Loading your tasks" rows={3} />
      ) : failed ? (
        <p className="text-13 text-muted-foreground">Your tasks couldn't load.</p>
      ) : tasks.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-muted-foreground sm:px-5">Nothing is assigned to you right now.</p>
      ) : (
        <List>
          {tasks.map((task) => {
            const project = projectsById.get(task.project_id);
            return (
              <li key={task.id}>
                <Link className="block px-4 py-3 transition-colors hover:bg-muted/60 sm:px-5" to={`/projects/${task.project_id}/tasks`}>
                  <p className="text-sm font-medium wrap-anywhere">{task.title}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-13 text-muted-foreground">
                    {project && <span className="inline-flex min-w-0 items-center gap-1.5"><ProjectDot color={project.color} />{project.name}</span>}
                    {project && task.deadline && <span aria-hidden="true">·</span>}
                    {task.deadline && <Due deadline={task.deadline} />}
                  </p>
                </Link>
              </li>
            );
          })}
        </List>
      )}
    </Section>
  );
}
