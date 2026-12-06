import type { ReactNode } from "react";
import { ChevronsUpDown } from "lucide-react";
import { workspaceNavigation } from "@/layouts/navigation";
import { cn } from "@/lib/cn";
import { projectColors } from "@/projects/project-colors";
import { ProjectDot } from "@/projects/project-dot";
import { business, project } from "./scenario";

const [violet, teal, amber] = projectColors.map((color) => color.value);
const projects = [
  { name: project, color: violet },
  { name: "Wholesale", color: teal },
  { name: "Spring menu", color: amber },
];

/** A still of the workspace, built from the same navigation and conversation components as the real one. */
export function ProductWindow({ children, active, className }: { children: ReactNode; active: string; className?: string }) {
  return (
    <div className={cn("flex overflow-hidden rounded-2xl border border-border-strong bg-card text-left shadow-lg", className)}>
      <div className="hidden w-52 shrink-0 flex-col gap-5 border-r bg-sidebar p-3 md:flex">
        <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-13 font-semibold">
          <span className="grid size-5 place-items-center rounded-md bg-brand-gradient text-[0.625rem] font-bold text-white">H</span>
          {business}
          <ChevronsUpDown className="ml-auto size-3.5 text-subtle-foreground" />
        </div>
        <ul className="space-y-0.5">
          {workspaceNavigation.map(({ label, icon: Icon }) => (
            <li className={cn("flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-13 font-medium text-muted-foreground", label === active && "bg-accent text-accent-foreground")} key={label}>
              <span className="grid size-4 place-items-center"><Icon className="size-4" /></span>{label}
            </li>
          ))}
        </ul>
        <div>
          <p className="px-2 pb-1.5 text-xs text-subtle-foreground">Projects</p>
          <ul className="space-y-0.5">
            {projects.map((item) => (
              <li className="flex items-center gap-2.5 px-2 py-1.5 text-13 font-medium text-muted-foreground" key={item.name}>
                <ProjectDot className="mx-1" color={item.color} />{item.name}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
