import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

type PageHeaderProps = {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Above the title, for a link back to the parent. */
  back?: ReactNode;
  className?: string;
};

export function PageHeader({ title, description, actions, back, className }: PageHeaderProps) {
  return (
    <header className={cn("mb-8", className)}>
      {back && <div className="mb-3">{back}</div>}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.025em] wrap-anywhere sm:text-[1.75rem]">{title}</h1>
          {description && <p className="mt-1.5 text-sm text-pretty text-muted-foreground sm:text-15">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

/** Standard page gutter and measure inside the app shell. */
export function Page({ children, className, width = "default" }: { children: ReactNode; className?: string; width?: "default" | "narrow" | "wide" }) {
  return (
    <div className={cn("mx-auto w-full px-4 pt-6 pb-16 sm:px-8 sm:pt-10", { default: "max-w-5xl", narrow: "max-w-3xl", wide: "max-w-6xl" }[width], className)}>
      {children}
    </div>
  );
}
