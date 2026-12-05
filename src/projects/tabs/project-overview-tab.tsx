import { useState, type ReactNode } from "react";
import { ArrowUpRight, FileImage, FileText } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { AskBox } from "@/ai/ask-box";
import { NotionLogo, WhatsAppLogo } from "@/components/brand/app-logos";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { List, Section } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { SkeletonList } from "@/components/ui/states";
import { Status } from "@/components/ui/status";
import { TimeAgo } from "@/components/ui/time-ago";
import { apps } from "@/integrations/apps";
import { cn } from "@/lib/cn";
import { count, daysFromNow, fileSize } from "@/lib/format";
import { useProject } from "@/projects/project-context";
import {
  useNames,
  useProjectDecisions,
  useProjectFiles,
  useProjectLinks,
  useProjectTasks,
  useRecentMessages,
  type ProjectLink,
  type ProjectTask,
} from "@/projects/project-data";
import { byUrgency, statusLabels } from "@/projects/task-labels";
import { Due, TaskStatusIcon } from "@/projects/task-parts";
import { useWorkspace } from "@/workspaces/workspace-context";

const suggestions = ["Where does this project stand?", "What's at risk?", "What have we decided, and why?"];

const seeAll = "rounded-sm text-13 font-semibold text-brand hover:underline";
const row = "block px-4 py-3 transition-colors hover:bg-muted/60 sm:px-5";

function LoadFailed({ children, onRetry, retrying }: { children: ReactNode; onRetry: () => void; retrying: boolean }) {
  return (
    <p className="text-13 text-muted-foreground">
      {children} <Button loading={retrying} onClick={onRetry} variant="link">Try again</Button>
    </p>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-pretty text-muted-foreground sm:px-5">{children}</div>;
}

export default function ProjectOverviewTab() {
  const project = useProject();
  const { workspace, role } = useWorkspace();
  const canManage = role === "owner" || role === "admin";
  const active = project.status === "active";
  const tasks = useProjectTasks(project.id);
  const decisions = useProjectDecisions(project.id);
  const messages = useRecentMessages(project.id);
  const files = useProjectFiles(project.id);
  const links = useProjectLinks(project);

  const taskRows = tasks.data ?? [];
  const open = taskRows.filter((task) => task.status !== "completed").sort(byUrgency);
  const latestDecisions = (decisions.data ?? []).slice(0, 3);
  const recentMessages = [...(messages.data ?? [])].reverse();
  // One lookup once everything that names someone has loaded, rather than one per list.
  const ready = !tasks.isPending && !decisions.isPending && !messages.isPending;
  const names = useNames(ready ? [
    ...open.flatMap((task) => (task.assignee_id ? [task.assignee_id] : [])),
    ...latestDecisions.map((decision) => decision.author_id),
    ...recentMessages.map((message) => message.sender_id),
  ] : []);
  const nameOf = (userId: string) => names.data?.get(userId) ?? "Someone";
  const tab = (key: string) => `/projects/${project.id}/${key}`;

  return (
    <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start lg:gap-x-10 xl:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="min-w-0 space-y-12">
        <ProjectAsk assistantOff={Boolean(workspace?.assistant_disabled)} canManage={canManage} />

        <Section
          action={<Link className={seeAll} to={tab("tasks")}>All tasks</Link>}
          description={tasks.data && taskRows.length > 0 ? taskSummary(taskRows) : undefined}
          title="Open tasks"
        >
          {tasks.isPending ? (
            <SkeletonList label="Loading tasks" rows={3} />
          ) : tasks.isError ? (
            <LoadFailed onRetry={() => void tasks.refetch()} retrying={tasks.isFetching}>Tasks couldn't load.</LoadFailed>
          ) : open.length === 0 ? (
            <Empty>
              {taskRows.length > 0 ? "Everything here is done." : "No tasks yet."}{" "}
              {active && <Link className="font-semibold text-brand hover:underline" to={tab("tasks")}>Add a task</Link>}
            </Empty>
          ) : (
            <List>
              {open.slice(0, 5).map((task) => (
                <li key={task.id}>
                  <Link className={cn(row, "flex items-start gap-3")} to={tab("tasks")}>
                    <TaskStatusIcon className="mt-0.5" status={task.status} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium wrap-anywhere">{task.title}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-13 text-muted-foreground">
                        <span>{statusLabels[task.status]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{task.assignee_id ? nameOf(task.assignee_id) : "Unassigned"}</span>
                        {task.deadline && <><span aria-hidden="true">·</span><Due deadline={task.deadline} /></>}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </List>
          )}
        </Section>

        <Section action={<Link className={seeAll} to={tab("decisions")}>All decisions</Link>} title="Latest decisions">
          {decisions.isPending ? (
            <SkeletonList label="Loading decisions" rows={2} />
          ) : decisions.isError ? (
            <LoadFailed onRetry={() => void decisions.refetch()} retrying={decisions.isFetching}>Decisions couldn't load.</LoadFailed>
          ) : latestDecisions.length === 0 ? (
            <Empty>When the team settles something, record it in Decisions with the reason, so nobody has to dig for it later.</Empty>
          ) : (
            <List>
              {latestDecisions.map((decision) => (
                <li key={decision.id}>
                  <Link className={row} to={tab("decisions")}>
                    <p className="text-sm font-medium wrap-anywhere">{decision.title}</p>
                    {decision.rationale && <p className="mt-0.5 line-clamp-2 text-13 text-pretty text-muted-foreground">{decision.rationale}</p>}
                    <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-xs text-subtle-foreground">
                      <span>{nameOf(decision.author_id)}</span><span aria-hidden="true">·</span><TimeAgo value={decision.created_at} />
                    </p>
                  </Link>
                </li>
              ))}
            </List>
          )}
        </Section>

        <Section action={<Link className={seeAll} to={tab("chat")}>Open chat</Link>} title="Latest in chat">
          {messages.isPending ? (
            <SkeletonList label="Loading messages" rows={2} />
          ) : messages.isError ? (
            <LoadFailed onRetry={() => void messages.refetch()} retrying={messages.isFetching}>Messages couldn't load.</LoadFailed>
          ) : recentMessages.length === 0 ? (
            <Empty>No messages yet. The project chat is where the team talks the work through.</Empty>
          ) : (
            <List>
              {recentMessages.map((message) => (
                <li key={message.id}>
                  <Link className={cn(row, "flex items-start gap-3")} to={tab("chat")}>
                    <Avatar name={nameOf(message.sender_id)} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-sm font-medium">{nameOf(message.sender_id)}</span>
                        <TimeAgo className="text-xs text-subtle-foreground" value={message.created_at} />
                      </span>
                      <span className="mt-0.5 line-clamp-2 block text-13 text-pretty whitespace-pre-line text-muted-foreground">{message.body}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </List>
          )}
        </Section>
      </div>

      <div className="min-w-0 space-y-12">
        <Responsibilities loading={tasks.isPending} nameOf={nameOf} open={open} />
        <Links canManage={canManage} failed={links.isError} links={links.data ?? []} loading={links.isPending} />

        <Section action={<Link className={seeAll} to={tab("files")}>All files</Link>} title="Files">
          {files.isPending ? (
            <SkeletonList label="Loading files" rows={2} />
          ) : files.isError ? (
            <LoadFailed onRetry={() => void files.refetch()} retrying={files.isFetching}>Files couldn't load.</LoadFailed>
          ) : (files.data ?? []).length === 0 ? (
            <Empty>No files yet. Plans, quotes and photos shared here can be found again by everyone in the project.</Empty>
          ) : (
            <List>
              {(files.data ?? []).slice(0, 3).map((file) => {
                const Icon = file.verified_mime_type.startsWith("image/") ? FileImage : FileText;
                return (
                  <li key={file.id}>
                    <Link className={cn(row, "flex items-center gap-3 sm:px-4")} to={tab("files")}>
                      <Icon aria-hidden="true" className="size-4.5 shrink-0 text-subtle-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{file.original_name}</span>
                        <span className="block text-xs text-subtle-foreground">{fileSize(file.size_bytes)} · <TimeAgo value={file.created_at} /></span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </List>
          )}
        </Section>
      </div>
    </div>
  );
}

function taskSummary(tasks: ProjectTask[]) {
  const open = tasks.filter((task) => task.status !== "completed");
  const late = open.filter((task) => task.deadline && daysFromNow(task.deadline) < 0).length;
  return [`${open.length} open`, late > 0 ? `${late} overdue` : null, `${tasks.length - open.length} done`].filter(Boolean).join(", ");
}

/** The way into the assistant from a project. The question goes along to the Assistant tab and is asked there. */
function ProjectAsk({ assistantOff, canManage }: { assistantOff: boolean; canManage: boolean }) {
  const project = useProject();
  const navigate = useNavigate();
  const [question, setQuestion] = useState("");
  const ask = (text: string) => navigate(`/projects/${project.id}/ai`, { state: { question: text.trim() } });

  if (assistantOff) {
    return (
      <Notice title="The assistant is turned off for this workspace" tone="neutral">
        {canManage ? <>You can turn it on in <Link className="rounded-sm font-semibold text-brand hover:underline" to="/settings">Settings</Link>.</> : "An owner or admin can turn it on in Settings."}
      </Notice>
    );
  }
  if (project.status !== "active") return null;

  return (
    <div>
      <AskBox label={`Ask about ${project.name}`} onChange={setQuestion} onSubmit={() => ask(question)} placeholder={`Ask anything about ${project.name}`} value={question} />
      <ul aria-label="Suggested questions" className="mt-3 flex flex-wrap gap-2">
        {suggestions.map((suggestion) => (
          <li key={suggestion}>
            <button
              className="rounded-lg border bg-card/80 px-3 py-1.5 text-left text-13 text-muted-foreground shadow-xs transition-colors hover:border-input hover:text-foreground pointer-coarse:py-2.5"
              onClick={() => ask(suggestion)}
              type="button"
            >
              {suggestion}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Who has what open, so it's clear who to ask about each part of the work. */
function Responsibilities({ open, loading, nameOf }: { open: ProjectTask[]; loading: boolean; nameOf: (userId: string) => string }) {
  const people = new Map<string | null, { open: number; late: number }>();
  for (const task of open) {
    const entry = people.get(task.assignee_id) ?? { open: 0, late: 0 };
    entry.open += 1;
    if (task.deadline && daysFromNow(task.deadline) < 0) entry.late += 1;
    people.set(task.assignee_id, entry);
  }
  // Most open work first, and work nobody has taken last.
  const rows = [...people.entries()].sort(([a, x], [b, y]) => (a === null ? 1 : b === null ? -1 : y.open - x.open));

  return (
    <Section title="Who's doing what">
      {loading ? (
        <SkeletonList label="Loading" rows={2} />
      ) : rows.length === 0 ? (
        <Empty>No one has open tasks here.</Empty>
      ) : (
        <List>
          {rows.map(([userId, work]) => (
            <li className="flex items-center gap-3 px-4 py-3" key={userId ?? "nobody"}>
              {userId ? <Avatar name={nameOf(userId)} size="sm" /> : <span aria-hidden="true" className="size-7 shrink-0 rounded-full border border-dashed border-border-strong" />}
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{userId ? nameOf(userId) : "Not assigned"}</span>
              <span className="flex shrink-0 items-center gap-2 text-13 text-muted-foreground">
                {count(work.open, "open task")}
                {work.late > 0 && <Status tone="danger">{work.late} overdue</Status>}
              </span>
            </li>
          ))}
        </List>
      )}
    </Section>
  );
}

const appOf = (id: string) => apps.find((app) => app.id === id);

/** What's linked to the project from connected apps, and whether each is current. */
function Links({ links, loading, failed, canManage }: { links: ProjectLink[]; loading: boolean; failed: boolean; canManage: boolean }) {
  return (
    <Section action={canManage ? <Link className={seeAll} to="/integrations">Manage</Link> : undefined} title="From your apps">
      {loading ? (
        <SkeletonList label="Checking linked apps" rows={2} />
      ) : links.length === 0 ? (
        <Empty>
          {failed ? "Linked apps couldn't be checked." : "Nothing from your apps is linked to this project yet."}
          {!failed && canManage && <> Share Notion pages, email or calendars with it from <Link className="font-semibold text-brand hover:underline" to="/integrations">Integrations</Link>.</>}
        </Empty>
      ) : (
        <List>
          {links.map((link) => <LinkRow key={`${link.kind}-${link.id}`} link={link} />)}
        </List>
      )}
    </Section>
  );
}

function LinkRow({ link }: { link: ProjectLink }) {
  if (link.kind === "task-sync") {
    return (
      <li className="flex items-start gap-3 px-4 py-3">
        <NotionLogo className="mt-0.5 size-5 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium wrap-anywhere">{link.name ?? "Notion database"}</span>
          <span className="block text-13 text-muted-foreground">Tasks stay in step with it</span>
          {link.state === "connected" ? (
            <Status tone="success">{link.syncedAt ? <>Synced <TimeAgo value={link.syncedAt} /></> : "Waiting for the first sync"}</Status>
          ) : link.state === "error" ? (
            <Status tone="danger">Sync stopped</Status>
          ) : (
            <Status tone="neutral">Not syncing</Status>
          )}
        </span>
      </li>
    );
  }
  if (link.kind === "chat") {
    return (
      <li className="flex items-start gap-3 px-4 py-3">
        <WhatsAppLogo className="mt-0.5 size-5 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium wrap-anywhere">{link.title}</span>
          <span className="block text-13 text-muted-foreground">
            WhatsApp chat, {count(link.messages, "message")}{link.importedAt && <>, imported <TimeAgo value={link.importedAt} /></>}
          </span>
        </span>
      </li>
    );
  }
  const app = appOf(link.app);
  const Logo = app?.logo ?? NotionLogo;
  const state = link.indexed === "failed" ? <Status tone="danger">Couldn't be read</Status>
    : link.indexed === "waiting" ? <Status tone="neutral">Not read yet</Status>
      : link.indexed === "live" ? <Status tone="success">Checked live when you ask</Status>
        : <Status tone="success">{link.indexedAt ? <>Last read <TimeAgo value={link.indexedAt} /></> : "Up to date"}</Status>;
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <Logo className="mt-0.5 size-5 shrink-0" />
      <span className="min-w-0 flex-1">
        {link.url ? (
          <a className="group inline-flex max-w-full items-center gap-1 text-sm font-medium hover:underline" href={link.url} rel="noreferrer" target="_blank">
            <span className="wrap-anywhere">{link.name}</span>
            <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-subtle-foreground" />
            <span className="sr-only">(opens {app?.name ?? "the app"})</span>
          </a>
        ) : (
          <span className="block text-sm font-medium wrap-anywhere">{link.name}</span>
        )}
        <span className="block text-13 text-muted-foreground">Shared with this project only</span>
        {state}
      </span>
    </li>
  );
}
