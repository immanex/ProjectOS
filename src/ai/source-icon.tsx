import { CircleCheck, FileText, MessageSquareText, Signpost } from "lucide-react";
import { GmailLogo, GoogleCalendarLogo, NotionLogo, WhatsAppLogo } from "@/components/brand/app-logos";
import { cn } from "@/lib/cn";
import type { SourceKind } from "./sources";

const icons = {
  message: MessageSquareText,
  task: CircleCheck,
  decision: Signpost,
  document: FileText,
  notion: NotionLogo,
  whatsapp: WhatsAppLogo,
  gmail: GmailLogo,
  "google-calendar": GoogleCalendarLogo,
} satisfies Record<SourceKind, unknown>;

/** The connected app's own logo, or a ProjectOS icon for native records. Always shown beside the source's name. */
export function SourceIcon({ kind, className }: { kind: SourceKind; className?: string }) {
  const Icon = icons[kind];
  const native = kind === "message" || kind === "task" || kind === "decision" || kind === "document";
  return <Icon aria-hidden="true" className={cn("size-4 shrink-0", native && "text-brand", className)} />;
}
