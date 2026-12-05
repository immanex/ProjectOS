import { ChevronDown, Lock } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProjectDot } from "@/projects/project-dot";
import type { ProjectSummary, Workspace } from "@/workspaces/workspace-context";

const EVERYTHING = "everything";

const WorkspaceTile = ({ workspace }: { workspace: Workspace }) => (
  <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-[5px] bg-brand-gradient text-[0.6875rem] font-bold text-white">
    {Array.from(workspace.name)[0]?.toUpperCase()}
  </span>
);

type ScopePickerProps = {
  workspace: Workspace;
  projects: ProjectSummary[];
  /** The project being asked about, or null for everything you can access. */
  value: string | null;
  onChange: (projectId: string | null) => void;
  disabled?: boolean;
};

/** What the assistant looks at: everything you can access, or one project. */
export function ScopePicker({ workspace, projects, value, onChange, disabled = false }: ScopePickerProps) {
  const project = projects.find((candidate) => candidate.id === value) ?? null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          className="flex h-9 max-w-full min-w-0 items-center gap-2 rounded-lg px-2.5 text-sm font-semibold transition-colors hover:bg-secondary disabled:opacity-50 data-[state=open]:bg-secondary pointer-coarse:h-11"
          type="button"
        >
          <span className="sr-only">Asking about: </span>
          {project ? <ProjectDot className="size-2.5" color={project.color} /> : <WorkspaceTile workspace={workspace} />}
          <span className="truncate">{project ? project.name : "Everything you can access"}</span>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-subtle-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-76">
        <DropdownMenuLabel>Ask about</DropdownMenuLabel>
        <DropdownMenuRadioGroup onValueChange={(next) => onChange(next === EVERYTHING ? null : next)} value={value ?? EVERYTHING}>
          <DropdownMenuRadioItem className="items-start" value={EVERYTHING}>
            <span className="mt-0.5"><WorkspaceTile workspace={workspace} /></span>
            <span className="min-w-0">
              <span className="block">Everything you can access</span>
              <span className="block text-xs font-normal text-muted-foreground">Your projects in {workspace.name}, and your connected apps</span>
            </span>
          </DropdownMenuRadioItem>
          {projects.length > 0 && <DropdownMenuSeparator />}
          {projects.map((candidate) => (
            <DropdownMenuRadioItem key={candidate.id} value={candidate.id}>
              <span className="grid size-5 shrink-0 place-items-center"><ProjectDot className="size-2.5" color={candidate.color} /></span>
              <span className="min-w-0 truncate">{candidate.name}</span>
              {candidate.visibility === "private" && <><Lock aria-hidden="true" className="size-3.5!" /><span className="sr-only">(private)</span></>}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
