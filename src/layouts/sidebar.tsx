import { ChevronsUpDown, Lock, LogOut, Plus } from "lucide-react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { Logo } from "@/components/brand/logo";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/states";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { ProjectDot } from "@/projects/project-dot";
import { ThemeMenu } from "@/theme/theme-controls";
import type { ProjectSummary, Workspace } from "@/workspaces/workspace-context";
import { workspaceNavigation } from "./navigation";

const item = "flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground pointer-coarse:h-11";
const activeItem = "bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground";

export type SidebarProps = {
  workspaces: Workspace[];
  workspace: Workspace | null;
  onSwitchWorkspace: (id: string) => void;
  projects: ProjectSummary[];
  projectsStatus: "pending" | "error" | "success";
  onRetryProjects: () => void;
  /** Left out for people who can't create projects. */
  onCreateProject?: () => void;
  account: { name: string | null; email: string };
  onSignOut: () => void;
  /** Runs when a link is followed, so the drawer on small screens can close. */
  onNavigate?: () => void;
};

/** A native select under a styled label: the platform's own picker on phones, full keyboard support everywhere. */
function WorkspaceSwitcher({ workspaces, workspace, onSwitchWorkspace }: Pick<SidebarProps, "workspaces" | "workspace" | "onSwitchWorkspace">) {
  const only = workspaces.length < 2;
  return (
    <div className={cn("relative flex h-10 items-center gap-2.5 rounded-lg px-2 pointer-coarse:h-11 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring", !only && "hover:bg-secondary")}>
      <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-md bg-brand-gradient text-xs font-bold text-white">{Array.from(workspace?.name ?? "")[0]?.toUpperCase()}</span>
      <span aria-hidden="true" className="min-w-0 flex-1 truncate text-sm font-semibold">{workspace?.name}</span>
      {!only && <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-subtle-foreground" />}
      <select
        aria-label="Switch workspace"
        className="absolute inset-0 size-full appearance-none rounded-lg bg-popover text-foreground opacity-0 disabled:cursor-default"
        disabled={only}
        onChange={(event) => onSwitchWorkspace(event.target.value)}
        value={workspace?.id ?? ""}
      >
        {workspaces.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </div>
  );
}

function Projects({ projects, projectsStatus, onRetryProjects, onCreateProject, onNavigate }: Pick<SidebarProps, "projects" | "projectsStatus" | "onRetryProjects" | "onCreateProject" | "onNavigate">) {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Projects" className="mt-6">
      <div className="mb-1 flex h-8 items-center justify-between gap-2 pr-0.5">
        <Link
          aria-current={pathname === "/projects" ? "page" : undefined}
          className="rounded-md px-2.5 py-1 text-xs font-semibold text-subtle-foreground hover:bg-secondary hover:text-foreground aria-[current=page]:text-accent-foreground"
          onClick={onNavigate}
          to="/projects"
        >
          Projects
        </Link>
        {onCreateProject && (
          <Tooltip content="Create project" side="right">
            <Button aria-label="Create project" className="pointer-coarse:size-10" onClick={onCreateProject} size="icon-sm" variant="ghost"><Plus aria-hidden="true" /></Button>
          </Tooltip>
        )}
      </div>
      {projectsStatus === "pending" && (
        <div className="space-y-3 px-2.5 py-2" role="status">
          <span className="sr-only">Loading projects</span>
          {["w-3/4", "w-1/2", "w-2/3"].map((width) => <Skeleton className={cn("h-4", width)} key={width} />)}
        </div>
      )}
      {projectsStatus === "error" && <p className="px-2.5 py-1.5 text-13 text-muted-foreground" role="alert">Projects didn't load. <Button className="text-13" onClick={onRetryProjects} variant="link">Try again</Button></p>}
      {projectsStatus === "success" && projects.length === 0 && <p className="px-2.5 py-1.5 text-13 text-pretty text-subtle-foreground">{onCreateProject ? "No projects yet." : "No projects have been shared with you yet."}</p>}
      <ul className="space-y-0.5">
        {projects.map((project) => {
          const active = pathname.startsWith(`/projects/${project.id}/`);
          return (
            <li key={project.id}>
              <Link aria-current={active ? "page" : undefined} className={cn(item, active && activeItem)} onClick={onNavigate} to={`/projects/${project.id}/overview`}>
                <span className="grid size-[1.125rem] shrink-0 place-items-center"><ProjectDot color={project.color} /></span>
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
                {project.visibility === "private" && <><Lock aria-hidden="true" className="size-3.5 shrink-0 text-subtle-foreground" /><span className="sr-only">(private)</span></>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function Sidebar({ account, onSignOut, onNavigate, ...props }: SidebarProps) {
  const displayName = account.name ?? account.email;
  return (
    <>
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 pr-2 pl-5 max-lg:pr-14">
        <Link aria-label="ProjectOS" className="rounded-md" onClick={onNavigate} to="/"><Logo className="text-[1.0625rem]" /></Link>
        <ThemeMenu className="size-9" />
      </div>
      <div className="px-3 pb-3"><WorkspaceSwitcher {...props} /></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
        <nav aria-label="Workspace navigation">
          <ul className="space-y-0.5">
            {workspaceNavigation.map(({ to, label, icon: Icon, end }) => (
              <li key={to}>
                <NavLink className={({ isActive }) => cn(item, isActive && activeItem)} end={end} onClick={onNavigate} to={to}>
                  <span aria-hidden="true" className="grid size-[1.125rem] shrink-0 place-items-center"><Icon className="size-[1.125rem]" /></span>
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <Projects {...props} onNavigate={onNavigate} />
      </div>
      <div className="flex shrink-0 items-center gap-2.5 border-t px-4 py-3">
        <Avatar name={displayName} />
        <div className="min-w-0 flex-1 leading-tight" title={account.email}>
          <p className="truncate text-13 font-semibold">{displayName}</p>
          {account.name && <p className="mt-0.5 truncate text-xs text-subtle-foreground">{account.email}</p>}
        </div>
        <Tooltip content="Sign out">
          <Button aria-label="Sign out" className="-mr-1" onClick={onSignOut} size="icon" variant="ghost"><LogOut aria-hidden="true" /></Button>
        </Tooltip>
      </div>
    </>
  );
}
