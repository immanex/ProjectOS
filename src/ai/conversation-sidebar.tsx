import { useId, type ReactNode } from "react";
import { SquarePen, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/states";
import { TimeAgo } from "@/components/ui/time-ago";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import type { ConversationSummary } from "./use-conversation-history";

type ConversationSidebarProps = {
  conversations: ConversationSummary[];
  status: "pending" | "error" | "success";
  onRetry: () => void;
  activeId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onDelete: (conversation: ConversationSummary) => void;
  disabled: boolean;
  /** Recent actions, when there are any. */
  children?: ReactNode;
};

/** Past conversations and what came of them, beside the one in view. */
export function ConversationSidebar({ conversations, status, onRetry, activeId, onOpen, onNew, onDelete, disabled, children }: ConversationSidebarProps) {
  const headingId = useId();
  return (
    <>
      <div className="flex h-14 shrink-0 items-center border-b px-3">
        <Button className="w-full" disabled={disabled} onClick={onNew} variant="outline"><SquarePen aria-hidden="true" />New chat</Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-2 pb-8">
        <section aria-labelledby={headingId}>
          <h2 className="px-2.5 pt-2 text-xs font-semibold text-subtle-foreground" id={headingId}>Conversations</h2>
          {status === "pending" && (
            <div className="space-y-4 px-2.5 py-4" role="status">
              <span className="sr-only">Loading conversations</span>
              {["w-full", "w-3/4", "w-5/6"].map((width) => <Skeleton className={cn("h-4", width)} key={width} />)}
            </div>
          )}
          {status === "error" && <p className="px-2.5 py-2 text-13 text-muted-foreground" role="alert">Your conversations didn't load. <Button className="text-13" onClick={onRetry} variant="link">Try again</Button></p>}
          {status === "success" && conversations.length === 0 && <p className="px-2.5 py-2 text-13 text-pretty text-muted-foreground">What you ask is kept here. Only you can see it.</p>}
          {conversations.length > 0 && (
            <ul className="mt-1.5 space-y-0.5">
              {conversations.map((conversation) => {
                const active = conversation.id === activeId;
                return (
                  <li className="group relative" key={conversation.id}>
                    <button
                      aria-current={active || undefined}
                      className={cn("block w-full rounded-lg py-2 pr-9 pl-2.5 text-left transition-colors hover:bg-secondary disabled:pointer-events-none", active && "bg-accent hover:bg-accent")}
                      disabled={disabled}
                      onClick={() => onOpen(conversation.id)}
                      type="button"
                    >
                      <span className={cn("line-clamp-2 text-13 font-medium wrap-anywhere", active && "text-accent-foreground")}>{conversation.title}</span>
                      <TimeAgo className="text-xs text-subtle-foreground" value={conversation.lastAskedAt} />
                    </button>
                    {!disabled && (
                      <Tooltip content="Delete" side="left">
                        <Button
                          aria-label={`Delete “${conversation.title}”`}
                          className="absolute top-1.5 right-1 text-subtle-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:text-danger focus-visible:opacity-100 pointer-coarse:opacity-100"
                          onClick={() => onDelete(conversation)}
                          size="icon-sm"
                          variant="ghost"
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </Tooltip>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        {children}
      </div>
    </>
  );
}
