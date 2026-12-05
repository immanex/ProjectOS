import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type StatusTone = "success" | "warning" | "danger" | "info" | "brand" | "neutral";

const dots: Record<StatusTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
  brand: "bg-primary",
  neutral: "bg-subtle-foreground",
};

/** A dot and plain words. Preferred over pills: the words carry the meaning, the colour only helps scanning. */
export function Status({ tone, children, className, pulse = false }: { tone: StatusTone; children: ReactNode; className?: string; pulse?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-13 text-muted-foreground", className)}>
      <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", dots[tone], pulse && "animate-skeleton")} />
      {/* One box for the words, so "Synced <time>" reads as a sentence rather than two gapped pieces. */}
      <span>{children}</span>
    </span>
  );
}

const badges: Record<StatusTone, string> = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
  brand: "bg-accent text-accent-foreground",
  neutral: "bg-secondary text-muted-foreground",
};

/** Reserve for the one state on a row that needs to stand out. */
export function Badge({ tone = "neutral", children, className }: { tone?: StatusTone; children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap", badges[tone], className)}>{children}</span>;
}
