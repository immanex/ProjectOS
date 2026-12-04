import { useId, useState, type HTMLAttributes, type ReactNode } from "react";
import { LogoMark } from "@/components/brand/logo";
import { cn } from "@/lib/cn";
import { AssistantMarkdown } from "./assistant-markdown";
import { SourceList } from "./citations";
import { orderSources, type SourceReference } from "./sources";

/* Presentation only. The conversation's data, streaming and permissions live in ai-question-panel.tsx.
   The landing page renders these same components, so the product shown there is the product people get. */

export function UserMessage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex justify-end", className)}>
      <div className="max-w-[88%] rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-15 leading-normal whitespace-pre-wrap text-foreground wrap-anywhere sm:max-w-[75%]">
        <span className="sr-only">You asked: </span>{children}
      </div>
    </div>
  );
}

type AssistantTurnProps = {
  children: ReactNode;
  className?: string;
  working?: boolean;
  /** Attributes for the element around the mark. */
  markProps?: HTMLAttributes<HTMLSpanElement> & { [attribute: `data-${string}`]: string };
};

/** The assistant's side of a turn: the mark in the margin, then whatever it has to say or show. */
export function AssistantTurn({ children, className, working = false, markProps }: AssistantTurnProps) {
  return (
    <div className={cn("flex gap-3 sm:gap-4", className)}>
      <span className="mt-0.5 flex shrink-0 self-start" {...markProps}><LogoMark className={cn("h-[1.375rem]", working && "animate-skeleton")} /></span>
      <div className="min-w-0 flex-1">
        <span className="sr-only">ProjectOS: </span>
        {children}
      </div>
    </div>
  );
}

type AssistantAnswerProps = { text: string; sources: SourceReference[]; className?: string };

export function AssistantAnswer({ text, sources, className }: AssistantAnswerProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const panelId = useId();
  const items = orderSources(text, sources);
  const toggle = (id: string) => setOpenId((current) => (current === id ? null : id));
  return (
    <div className={className}>
      <AssistantMarkdown onOpenSource={toggle} openSourceId={openId} sources={items} text={text} />
      <SourceList items={items} onToggle={toggle} openId={openId} panelId={panelId} />
    </div>
  );
}

/** Shown between asking and the first words arriving. */
export function AssistantWorking({ children = "Looking through what you can access" }: { children?: ReactNode }) {
  return (
    <AssistantTurn working>
      <p className="text-15 text-muted-foreground" role="status">{children}</p>
    </AssistantTurn>
  );
}
