import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { History, MessageSquareText, Scale } from "lucide-react";
import { ActionRow } from "@/actions/action-row";
import { actionState, appNames, type ActionRecord } from "@/actions/action-records";
import { useProjectUpdates, useActionHistory, useWorkspaceHistory } from "@/activity/activity-data";
import { byDay, collapseHistory, describeHistory, type HistoryEntry, type ProjectUpdate } from "@/activity/activity-model";
import { useAuth } from "@/auth/auth-context";
import { AssistantIcon } from "@/components/brand/assistant-icon";
import { Avatar } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button-variants";
import { List } from "@/components/ui/card";
import { MetaList } from "@/components/ui/meta-list";
import { Notice } from "@/components/ui/notice";
import { Page, PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState, SkeletonList } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import { clockTime } from "@/lib/format";
import { ProjectDot } from "@/projects/project-dot";
import { statusLabels } from "@/projects/task-labels";
import { TaskStatusIcon } from "@/projects/task-parts";
import { useWorkspace, type ProjectSummary } from "@/workspaces/workspace-context";

type View = "updates" | "actions" | "history";

export default function ActivityPage() {
  const { user } = useAuth();
  const { workspaceId, role, projects } = useWorkspace();
  const [searchParams] = useSearchParams();
  // The workspace's own history is shown to its owner only, as the database does.
  const views: { key: View; label: string }[] = [
    { key: "updates", label: "Project updates" },
    { key: "actions", label: "Actions in apps" },
    ...(role === "owner" ? [{ key: "history" as const, label: "Workspace history" }] : []),
  ];
  const view = views.find((item) => item.key === searchParams.get("view"))?.key ?? "updates";
  const projectsById = new Map(projects.map((project) => [project.id, project]));

  return (
    <Page>
      <PageHeader className="mb-6" description="What's happened lately in your projects and connected apps." title="Activity" />
      <nav aria-label="Activity" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
        <ul className="flex min-w-max gap-6 border-b">
          {views.map((item) => (
            <li key={item.key}>
              <Link
                aria-current={view === item.key ? "page" : undefined}
                className={cn(
                  "-mb-px flex h-11 items-center border-b-2 text-sm font-medium transition-colors",
                  view === item.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:border-border-strong hover:text-foreground",
                )}
                to={item.key === "updates" ? "/activity" : `/activity?view=${item.key}`}
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="mt-8">
        {view === "updates" && <ProjectUpdates projectsById={projectsById} workspaceId={workspaceId} />}
        {view === "actions" && <ActionsInApps canSeeOthers={role === "owner" || role === "admin"} projectsById={projectsById} userId={user?.id ?? null} workspaceId={workspaceId} />}
        {view === "history" && <WorkspaceHistory projectsById={projectsById} workspaceId={workspaceId} />}
      </div>
    </Page>
  );
}

type Projects = Map<string, ProjectSummary>;

function Lead({ children }: { children: ReactNode }) {
  return <p className="mb-6 max-w-[64ch] text-13 text-pretty text-muted-foreground">{children}</p>;
}

/** One day's worth of a list, under its date. */
function Day({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2.5 text-13 font-semibold text-muted-foreground">{label}</h2>
      <List>{children}</List>
    </section>
  );
}

function Time({ value }: { value: string }) {
  return <time className="shrink-0 pt-0.5 text-13 text-subtle-foreground tabular-nums" dateTime={value}>{clockTime(value)}</time>;
}

function ProjectName({ project }: { project: ProjectSummary | undefined }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <ProjectDot color={project?.color ?? null} />
      <span className="truncate">{project?.name ?? "A project"}</span>
    </span>
  );
}

function ProjectUpdates({ workspaceId, projectsById }: { workspaceId: string | null; projectsById: Projects }) {
  const updatesQuery = useProjectUpdates(workspaceId);
  const updates = updatesQuery.data ?? [];

  return (
    <>
      <Lead>The latest messages, task changes and decisions in the projects you can open.</Lead>
      {updatesQuery.isPending ? (
        <SkeletonList label="Loading project updates" rows={5} />
      ) : updatesQuery.isError ? (
        <ErrorState onRetry={() => void updatesQuery.refetch()} retrying={updatesQuery.isFetching} title="Project updates didn't load" />
      ) : updates.length === 0 ? (
        <EmptyState icon={<History />} title="Nothing has happened yet">
          Messages, task changes and decisions in your projects will show up here as they happen.
        </EmptyState>
      ) : (
        <div className="space-y-8">
          {byDay(updates, (item) => item.at).map((day) => (
            <Day key={day.key} label={day.label}>
              {day.items.map((item) => <UpdateRow item={item} key={`${item.kind}:${item.id}`} project={projectsById.get(item.projectId)} />)}
            </Day>
          ))}
        </div>
      )}
    </>
  );
}

const updatePlace = { message: "chat", task: "tasks", decision: "decisions" } as const;

function UpdateRow({ item, project }: { item: ProjectUpdate; project: ProjectSummary | undefined }) {
  const to = `/projects/${item.projectId}/${updatePlace[item.kind]}`;
  return (
    <li className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground [&_svg]:size-4">
        {item.kind === "message" ? <MessageSquareText /> : item.kind === "decision" ? <Scale /> : <TaskStatusIcon status={item.status} />}
      </span>
      <div className="min-w-0 flex-1">
        <Link className={cn("rounded-sm text-sm wrap-anywhere hover:underline", item.kind === "message" ? "line-clamp-2 text-pretty" : "font-medium")} to={to}>
          {item.kind === "message" ? item.body : item.title}
        </Link>
        <MetaList className="mt-1 text-13 text-muted-foreground">
          <ProjectName project={project} />
          {item.kind === "message" && <span>{item.author ? `Message from ${item.author}` : "Message"}</span>}
          {item.kind === "task" && <><span>Task</span><span>{statusLabels[item.status]}</span></>}
          {item.kind === "decision" && <span>{item.author ? `Decision by ${item.author}` : "Decision"}</span>}
        </MetaList>
      </div>
      <Time value={item.at} />
    </li>
  );
}

type ActionsInAppsProps = { workspaceId: string | null; userId: string | null; canSeeOthers: boolean; projectsById: Projects };

function ActionsInApps({ workspaceId, userId, canSeeOthers, projectsById }: ActionsInAppsProps) {
  const historyQuery = useActionHistory(workspaceId, userId);
  const actions = historyQuery.data?.actions ?? [];
  const missing = historyQuery.data?.missing ?? [];

  return (
    <>
      <Lead>
        {canSeeOthers
          ? "What the assistant has prepared or done in connected apps, including Notion tasks others asked for. Nothing changes in an app until the person who asked approves it."
          : "What the assistant has prepared or done in your connected apps. Nothing changes in an app until you approve it."}
      </Lead>
      {missing.length > 0 && (
        <Notice className="mb-6" tone="warning">
          {missing.map((app) => (app === "notion" ? "Notion tasks" : `${appNames[app]} events`)).join(" and ")} couldn't be loaded just now, so some may be missing.
        </Notice>
      )}
      {historyQuery.isPending ? (
        <SkeletonList label="Loading actions" rows={4} />
      ) : historyQuery.isError ? (
        <ErrorState onRetry={() => void historyQuery.refetch()} retrying={historyQuery.isFetching} title="Actions didn't load" />
      ) : actions.length === 0 ? (
        <EmptyState
          action={<Link className={buttonVariants({ variant: "outline" })} to="/assistant">Open the assistant</Link>}
          icon={<AssistantIcon />}
          title="Nothing has been done in your apps yet"
        >
          Ask the assistant to add a task to Notion or put an event in Google Calendar. Each one shows up here, with where it stands.
        </EmptyState>
      ) : (
        <div className="space-y-8">
          {byDay(actions, (action) => action.createdAt).map((day) => (
            <Day key={day.key} label={day.label}>
              {day.items.map((action) => (
                <li className="px-4 py-3.5 sm:px-5" key={`${action.app}:${action.id}`}>
                  <ActionLine action={action} asker={historyQuery.data?.names[action.requestedBy ?? ""] ?? null} project={action.projectId ? projectsById.get(action.projectId) : undefined} userId={userId} />
                </li>
              ))}
            </Day>
          ))}
        </div>
      )}
    </>
  );
}

function ActionLine({ action, project, asker, userId }: { action: ActionRecord; project: ProjectSummary | undefined; asker: string | null; userId: string | null }) {
  const yours = action.requestedBy === null || action.requestedBy === userId;
  const state = actionState(action);
  // Only the person who asked can approve an action, or check what came of it.
  const next = yours && state === "waiting" ? "Review" : yours && state === "unclear" ? "Check" : null;
  return (
    <ActionRow
      action={action}
      control={next ? (
        <Link
          aria-label={`${next} ${action.title}`}
          className={buttonVariants({ size: "sm", variant: next === "Review" ? "primary" : "outline", className: "shrink-0" })}
          state={{ action: { app: action.app, id: action.id } }}
          to={action.projectId ? `/assistant?project=${action.projectId}` : "/assistant"}
        >
          {next}
        </Link>
      ) : undefined}
      meta={(
        <>
          {project && <ProjectName project={project} />}
          {!yours && <span>Asked by {asker ?? "someone else"}</span>}
        </>
      )}
    />
  );
}

function WorkspaceHistory({ workspaceId, projectsById }: { workspaceId: string | null; projectsById: Projects }) {
  const historyQuery = useWorkspaceHistory(workspaceId, true);
  const names = historyQuery.data?.names ?? {};
  const entries = collapseHistory(historyQuery.data?.entries ?? []);
  const lookup = {
    person: (id: string) => names[id] ?? null,
    project: (id: string) => projectsById.get(id)?.name ?? null,
  };

  return (
    <>
      <Lead>Changes to the workspace, the people in it, its projects and its connected apps. Only the owner can see this list.</Lead>
      {historyQuery.isPending ? (
        <SkeletonList label="Loading workspace history" rows={5} />
      ) : historyQuery.isError ? (
        <ErrorState onRetry={() => void historyQuery.refetch()} retrying={historyQuery.isFetching} title="Workspace history didn't load" />
      ) : entries.length === 0 ? (
        <EmptyState icon={<History />} title="Nothing has been recorded yet">
          Invitations, role changes, new projects and connected apps will be listed here.
        </EmptyState>
      ) : (
        <div className="space-y-8">
          {byDay(entries, (entry) => entry.createdAt).map((day) => (
            <Day key={day.key} label={day.label}>
              {day.items.map((entry) => <HistoryLine entry={entry} key={entry.id} line={describeHistory(entry, lookup)} />)}
            </Day>
          ))}
        </div>
      )}
    </>
  );
}

function HistoryLine({ entry, line }: { entry: HistoryEntry; line: { actor: string; text: string } }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3 sm:px-5">
      <Avatar className="mt-px" name={line.actor} size="sm" />
      <p className="min-w-0 flex-1 pt-1 text-sm text-pretty wrap-anywhere">
        <span className="font-medium">{line.actor}</span> {line.text}
      </p>
      <Time value={entry.createdAt} />
    </li>
  );
}
