import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

/** For one self-contained object, such as an app or an approval. For page structure use Section instead. */
export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-xl border bg-card shadow-xs", className)} {...props} />;
}

type SectionProps = Omit<HTMLAttributes<HTMLElement>, "title"> & {
  title: ReactNode;
  description?: ReactNode;
  /** Sits opposite the title. */
  action?: ReactNode;
  headingLevel?: 2 | 3;
};

/** A titled part of a page, separated by space rather than a box. */
export function Section({ title, description, action, children, className, headingLevel = 2, ...props }: SectionProps) {
  const Heading = `h${headingLevel}` as "h2" | "h3";
  return (
    <section className={className} {...props}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <Heading className="text-15 font-semibold tracking-[-0.01em]">{title}</Heading>
          {description && <p className="mt-0.5 max-w-[60ch] text-13 text-pretty text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Rows that share one outline. Use with ListRow, or any element with its own padding. */
export function List({ className, ...props }: HTMLAttributes<HTMLUListElement>) {
  return <ul className={cn("divide-y overflow-hidden rounded-xl border bg-card shadow-xs", className)} {...props} />;
}

export function ListRow({ className, ...props }: HTMLAttributes<HTMLLIElement>) {
  return <li className={cn("px-4 py-3.5 sm:px-5", className)} {...props} />;
}
