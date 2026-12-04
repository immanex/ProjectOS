import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Logo } from "@/components/brand/logo";
import { StrandMark } from "@/components/brand/strand-mark";

/** The form on one side, the brand on the other. Small screens keep only the form. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-2">
      <div className="relative isolate flex flex-col px-5 py-6 sm:px-10 sm:py-8">
        <div aria-hidden="true" className="absolute inset-x-0 top-0 -z-10 h-72 bg-[radial-gradient(36rem_16rem_at_50%_-5rem,var(--wash-strong),transparent_72%)] lg:hidden" />
        <header className="flex"><Link aria-label="ProjectOS home" className="flex rounded-md" to="/"><Logo /></Link></header>
        <main className="mx-auto my-auto w-full max-w-[23.5rem] py-10 sm:py-14">{children}</main>
      </div>
      <aside aria-label="About ProjectOS" className="relative isolate hidden overflow-hidden bg-brand-panel lg:block">
        <StrandMark className="absolute right-[-9%] bottom-[-34%] -z-10 h-[108%] text-primary dark:text-brand" />
        <div className="p-12 xl:p-16">
          <p className="max-w-[8em] text-[clamp(2.25rem,1rem+2.1vw,3.5rem)] leading-[1.04] font-semibold tracking-[-0.045em]">Your business, connected and understood.</p>
        </div>
      </aside>
    </div>
  );
}

type AuthHeadingProps = { title: string; children?: ReactNode };

export function AuthHeading({ title, children }: AuthHeadingProps) {
  return (
    <div className="mb-7">
      <h1 className="text-[1.875rem] leading-tight font-semibold tracking-[-0.035em]">{title}</h1>
      {children && <p className="mt-2 text-15 text-pretty text-muted-foreground">{children}</p>}
    </div>
  );
}
