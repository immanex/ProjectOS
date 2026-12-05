import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { LogoMark } from "@/components/brand/logo";
import { cn } from "@/lib/cn";

type SuggestionsProps = { suggestions: string[]; onAsk: (question: string) => void; disabled?: boolean; className?: string };

/** Questions to start from. Each is asked exactly as written. */
export function Suggestions({ suggestions, onAsk, disabled, className }: SuggestionsProps) {
  if (suggestions.length === 0) return null;
  return (
    <ul aria-label="Suggested questions" className={cn("divide-y border-y", className)}>
      {suggestions.map((suggestion) => (
        <li key={suggestion}>
          <button
            className="group flex min-h-12 w-full items-center justify-between gap-4 py-2.5 text-left text-15 text-foreground transition-colors hover:text-brand disabled:opacity-50"
            disabled={disabled}
            onClick={() => onAsk(suggestion)}
            type="button"
          >
            {suggestion}
            <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 text-subtle-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-brand" />
          </button>
        </li>
      ))}
    </ul>
  );
}

type ConversationWelcomeProps = SuggestionsProps & { title: string; description?: ReactNode; children?: ReactNode };

/** What an empty conversation shows: what can be asked, and a few ways to begin. */
export function ConversationWelcome({ title, description, children, className, ...suggestions }: ConversationWelcomeProps) {
  return (
    <div className={cn("my-auto py-10", className)}>
      <LogoMark className="h-9" />
      <h2 className="mt-5 text-2xl font-semibold tracking-[-0.03em] sm:text-[1.75rem]">{title}</h2>
      {description && <p className="mt-2 max-w-[56ch] text-15 text-pretty text-muted-foreground">{description}</p>}
      {children}
      <Suggestions className="mt-8" {...suggestions} />
    </div>
  );
}
