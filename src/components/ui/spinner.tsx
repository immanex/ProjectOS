import { cn } from "@/lib/cn";

/** Decorative. Pair it with visible text, or put the status text in the container. */
export function Spinner({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={cn("size-4 shrink-0 animate-spin", className)} fill="none" viewBox="0 0 24 24">
      <circle cx="12" cy="12" opacity=".22" r="9" stroke="currentColor" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeLinecap="round" strokeWidth="2.5" />
    </svg>
  );
}
