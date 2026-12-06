import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/cn";

/** "Open", for something that lives in another app. Spoken as "Open <title> in <app>". */
export function OpenLink({ url, title, app, className }: { url: string; title: string; app: string; className?: string }) {
  return (
    <a
      aria-label={`Open ${title} in ${app}`}
      className={cn("inline-flex shrink-0 items-center gap-1 rounded-sm text-13 font-semibold text-brand hover:underline", className)}
      href={url}
      rel="noreferrer"
      target="_blank"
    >
      Open<ArrowUpRight aria-hidden="true" className="size-3.5" />
    </a>
  );
}
