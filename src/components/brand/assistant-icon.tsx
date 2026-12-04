import { cn } from "@/lib/cn";
import { LogoMark } from "./logo";

/** The logomark as a navigation icon: one colour, sized to sit beside Lucide's. */
export function AssistantIcon({ className }: { className?: string }) {
  return <LogoMark className={cn("scale-95", className)} tone="mono" />;
}
