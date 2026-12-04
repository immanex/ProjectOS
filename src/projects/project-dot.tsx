import { cn } from "@/lib/cn";

/** The colour someone picked for a project. It only helps recognise it, so the name always sits beside it. */
export function ProjectDot({ color, className }: { color: string | null; className?: string }) {
  return <span aria-hidden="true" className={cn("inline-block size-2 shrink-0 rounded-full bg-primary", className)} style={color ? { backgroundColor: color } : undefined} />;
}
