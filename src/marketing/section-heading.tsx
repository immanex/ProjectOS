import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { chapterColumns } from "./chapter-columns";

type SectionHeadingProps = {
  title: ReactNode;
  children: ReactNode;
  /** Title and text side by side, for sections whose visual runs the full width below. */
  split?: boolean;
  className?: string;
};

export function SectionHeading({ title, children, split = false, className }: SectionHeadingProps) {
  return (
    <div className={cn(split && `${chapterColumns} lg:items-end`, className)}>
      <h2 className="text-[clamp(2.125rem,1.4rem+2.6vw,3.5rem)] leading-[1.04] font-semibold tracking-[-0.042em]">{title}</h2>
      <div className={cn("mt-5 max-w-[34rem] space-y-4 text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg sm:leading-relaxed", split && "lg:mt-0 lg:pb-1.5")}>{children}</div>
    </div>
  );
}
