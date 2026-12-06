import { Lock, UsersRound } from "lucide-react";
import type { Access } from "./knowledge-model";

/** Who can find a source, with a lock when it's yours alone or nobody's yet. */
export function AccessLabel({ access, label }: { access: Access; label: string }) {
  const Icon = access.kind === "only-you" || access.kind === "nobody-yet" ? Lock : UsersRound;
  return <span className="inline-flex min-w-0 items-center gap-1.5"><Icon aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">{label}</span></span>;
}
