import type { ReactNode } from "react";
import { CloudOff, RotateCw } from "lucide-react";
import { LogoMark } from "@/components/brand/logo";
import { cn } from "@/lib/cn";
import { Button } from "./button";
import { Page } from "./page-header";
import { Spinner } from "./spinner";

/** A state that stands in for a whole page gives the page its heading: pass "h1". */
type TitleElement = "p" | "h1" | "h2" | "h3";

type EmptyStateProps = {
  title: string;
  titleAs?: TitleElement;
  children?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
};

/** Says what will appear here and offers the next step. */
export function EmptyState({ title, titleAs: Title = "p", children, action, icon, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center rounded-xl border border-dashed border-border-strong px-6 py-12 text-center", className)}>
      {icon && <div aria-hidden="true" className="mb-4 text-brand [&_svg]:size-6">{icon}</div>}
      <Title className="text-15 font-semibold tracking-[-0.01em]">{title}</Title>
      {children && <div className="mt-1 max-w-[46ch] text-sm text-pretty text-muted-foreground">{children}</div>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

type ErrorStateProps = { title?: string; titleAs?: TitleElement; children?: ReactNode; onRetry?: () => void; retrying?: boolean; className?: string };

/** For content that failed to load. For a failed action, show a Notice next to the control instead. */
export function ErrorState({ title = "This did not load", titleAs: Title = "p", children = "Check your connection, then try again.", onRetry, retrying = false, className }: ErrorStateProps) {
  return (
    <div className={cn("flex flex-col items-center rounded-xl border border-danger-line bg-danger-soft/50 px-6 py-10 text-center", className)} role="alert">
      <CloudOff aria-hidden="true" className="mb-3 size-6 text-danger" />
      <Title className="text-15 font-semibold">{title}</Title>
      <p className="mt-1 max-w-[46ch] text-sm text-pretty text-muted-foreground">{children}</p>
      {onRetry && <Button className="mt-5" loading={retrying} onClick={onRetry} variant="outline">{!retrying && <RotateCw aria-hidden="true" />}Try again</Button>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("animate-skeleton rounded-md bg-secondary", className)} />;
}

/** Placeholder rows with a spoken label. Match the count to what usually loads. */
export function SkeletonList({ rows = 3, label = "Loading", className }: { rows?: number; label?: string; className?: string }) {
  return (
    <div className={cn("divide-y rounded-xl border bg-card shadow-xs", className)} role="status">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <div className="flex items-center gap-3 px-4 py-4 sm:px-5" key={index}>
          <Skeleton className="size-8 rounded-lg" />
          <div className="flex-1 space-y-2">
            <Skeleton className={cn("h-3.5", ["w-2/5", "w-1/2", "w-1/3"][index % 3])} />
            <Skeleton className="h-3 w-1/4" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Stands in for a page while its code downloads. */
export function PageSkeleton() {
  return (
    <Page>
      <div role="status">
        <span className="sr-only">Loading</span>
        <Skeleton className="h-8 w-56" />
        <Skeleton className="mt-3 h-4 w-80 max-w-full" />
      </div>
    </Page>
  );
}

/** A single line of "working on it", for areas too small for skeletons. */
export function LoadingLine({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("flex items-center gap-2 text-13 text-muted-foreground", className)} role="status"><Spinner />{children}</p>;
}

/** Full-page loading, for the moments before we know who or where you are. */
export function PageLoading({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-svh place-items-center bg-background" role="status">
      <div className="flex flex-col items-center gap-4">
        <LogoMark className="h-9 animate-skeleton" />
        <p className="text-sm text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}
