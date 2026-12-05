import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/** The children, with fragments opened up, so facts passed together as a group still count one by one. */
function facts(children: ReactNode): ReactNode[] {
  return Children.toArray(children).flatMap((child) =>
    isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment ? facts(child.props.children) : [child]);
}

/**
 * Short facts about one thing, divided by dots: "Riverside · Due Friday · High priority". Empty ones are left out.
 * Each fact brings its own dot, and the row starts one dot's width to the left of the box, which clips it, so however
 * the facts wrap, no line starts or ends with a dot. Built from spans, so it can sit inside a link or a paragraph.
 */
export function MetaList({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("block overflow-hidden", className)}>
      <span className="-ml-4 flex flex-wrap items-center gap-y-0.5">
        {facts(children).map((fact, index) => (
          // The dot is drawn, not written, so it isn't read aloud.
          <span className="flex min-w-0 items-center before:w-4 before:shrink-0 before:text-center before:content-['·'_/_'']" key={index}>
            {fact}
          </span>
        ))}
      </span>
    </span>
  );
}
