import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/cn";
import { Logo } from "./logo";

type CenteredPageProps = {
  title: string;
  children?: ReactNode;
  /** Above the title: an app logo or a spinner. */
  visual?: ReactNode;
  actions?: ReactNode;
  /** Announce the content as it changes, for pages that finish something on their own. */
  live?: "status" | "alert";
  className?: string;
};

/** One short message on an otherwise empty page: callbacks, invitations, setup. */
export function CenteredPage({ title, children, visual, actions, live, className }: CenteredPageProps) {
  return (
    <main className="relative isolate flex min-h-svh flex-col items-center px-5 py-8">
      <div aria-hidden="true" className="absolute inset-x-0 top-0 -z-10 h-[28rem] bg-[radial-gradient(60rem_26rem_at_50%_-8rem,var(--wash-strong),transparent_70%)]" />
      <Link aria-label="ProjectOS home" className="rounded-md" to="/"><Logo /></Link>
      <section className={cn("my-auto w-full max-w-md py-12 text-center", className)} role={live}>
        {visual && <div className="mb-6 flex justify-center">{visual}</div>}
        <h1 className="text-2xl font-semibold tracking-[-0.025em]">{title}</h1>
        {children && <div className="mt-2.5 text-15 text-pretty text-muted-foreground">{children}</div>}
        {actions && <div className="mt-7 flex flex-wrap justify-center gap-2">{actions}</div>}
      </section>
    </main>
  );
}
