import { Link } from "react-router-dom";
import { List, Section } from "@/components/ui/card";
import { SkeletonList } from "@/components/ui/states";
import { TimeAgo } from "@/components/ui/time-ago";
import { ProjectDot } from "@/projects/project-dot";
import type { ProjectSummary } from "@/workspaces/workspace-context";
import type { RecentDecision } from "./home-data";

type DecisionListProps = {
  decisions: RecentDecision[];
  loading: boolean;
  failed: boolean;
  projectsById: Map<string, ProjectSummary>;
};

/** What the team agreed most recently, with the reason, so nobody has to dig through the conversation for it. */
export function DecisionList({ decisions, loading, failed, projectsById }: DecisionListProps) {
  return (
    <Section title="Latest decisions">
      {loading ? (
        <SkeletonList label="Loading decisions" rows={2} />
      ) : failed ? (
        <p className="text-13 text-muted-foreground">Decisions couldn't load.</p>
      ) : decisions.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-muted-foreground sm:px-5">When someone records a decision in a project, it shows up here with the reason behind it.</p>
      ) : (
        <List>
          {decisions.map((decision) => {
            const project = projectsById.get(decision.project_id);
            return (
              <li key={decision.id}>
                <Link className="block px-4 py-3.5 transition-colors hover:bg-muted/60 sm:px-5" to={`/projects/${decision.project_id}/decisions`}>
                  <p className="text-sm font-medium wrap-anywhere">{decision.title}</p>
                  {decision.rationale && <p className="mt-0.5 line-clamp-2 text-13 text-pretty text-muted-foreground">{decision.rationale}</p>}
                  <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-xs text-subtle-foreground">
                    {project && <span className="inline-flex items-center gap-1.5"><ProjectDot color={project.color} />{project.name}</span>}
                    {project && <span aria-hidden="true">·</span>}
                    {decision.author && <><span>{decision.author}</span><span aria-hidden="true">·</span></>}
                    <TimeAgo value={decision.created_at} />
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
