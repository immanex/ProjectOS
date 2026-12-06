import type { StatusTone } from "@/components/ui/status";
import { readState, readStates } from "@/knowledge/knowledge-model";
import { count, listOf } from "@/lib/format";

/* What the Integrations page says about accounts, pages and syncing, kept apart from the page so the wording can be
   read and tested alone. */

type State = { tone: StatusTone; label: string };

/** A connected account, or a project's task database. A broken one has to be connected again. */
export function linkState(status: string): State {
  switch (status) {
    case "connected": return { tone: "success", label: "Connected" };
    case "error": return { tone: "danger", label: "Needs reconnecting" };
    default: return { tone: "neutral", label: "Disconnected" };
  }
}

/** A page or conversation, including ones found in an app but not added yet. */
export function itemState(indexStatus: string): State & { busy: boolean } {
  if (indexStatus === "not_indexed") return { tone: "neutral", label: "Not added yet", busy: false };
  if (indexStatus === "revoked") return { tone: "neutral", label: "Removed", busy: false };
  const state = readState(indexStatus);
  return { ...readStates[state], busy: state === "waiting" || state === "reading" };
}

const problems: Record<string, string> = {
  reauthentication_required: "The sign-in has expired.",
  provider_access_revoked: "ProjectOS no longer has access to it.",
  provider_permission_denied: "The connection can't open it any more.",
  resource_access_revoked: "The connection can't open it any more.",
  provider_resource_missing: "It was moved or deleted.",
  resource_revoked: "It was removed from ProjectOS.",
  content_limit_exceeded: "It's too long to read in full.",
  provider_rate_limited: "The app asked ProjectOS to slow down for a while.",
  provider_unavailable: "The app didn't respond.",
  notion_unavailable: "Notion didn't respond.",
  duplicate_sync_marker: "Two rows in Notion carry the same ProjectOS marker.",
  create_marker_not_found: "A task sent to Notion couldn't be found there.",
  notion_write_failed: "A change couldn't be saved in Notion.",
  gmail_store_failed: "The conversation couldn't be saved.",
};

/** A stored error code in plain words. Codes nobody has described get the fallback, never the code itself. */
export function problemText(code: string | null | undefined, fallback: string): string | null {
  if (!code) return null;
  return problems[code.toLowerCase()] ?? fallback;
}

/** What the connected Google account may do with one of its calendars. */
export function calendarAccessText(role: string | undefined): string {
  switch (role) {
    case "owner": return "You own it";
    case "writer": return "You can edit it";
    case "reader": return "You can see its events";
    case "freeBusyReader": return "You can see when it's busy";
    default: return "You can see it";
  }
}

type SyncCounts = { imported?: number; updated?: number; conflicts?: number };
type WritebackCounts = { attempted?: number; written?: number; failed?: number; uncertain?: number; reconciliationRequired?: number };

/** What a sync with Notion did, in a sentence or a few. */
export function syncResultText(result: SyncCounts, writeback?: WritebackCounts): string {
  const imported = result.imported ?? 0;
  const updated = result.updated ?? 0;
  const conflicts = result.conflicts ?? 0;
  const written = writeback?.written ?? 0;
  const failed = writeback?.failed ?? 0;
  const unsure = (writeback?.uncertain ?? 0) + (writeback?.reconciliationRequired ?? 0);

  const sentences = [
    imported > 0 && updated > 0 ? `Brought in ${count(imported, "new task")} and updated ${updated}.`
      : imported > 0 ? `Brought in ${count(imported, "new task")}.`
        : updated > 0 ? `Updated ${count(updated, "task")}.`
          : "Nothing had changed in Notion.",
  ];
  if (conflicts > 0) sentences.push(`${count(conflicts, "task was", "tasks were")} changed in both places, so choose which version to keep.`);
  if (written > 0) sentences.push(`Sent ${count(written, "change")} to Notion.`);
  if (failed > 0) sentences.push(`${count(failed, "change")} couldn't be sent.`);
  if (unsure > 0) sentences.push(`ProjectOS couldn't tell whether ${count(unsure, "new task")} reached Notion, so it won't send ${unsure === 1 ? "it" : "them"} again on its own.`);
  return sentences.join(" ");
}

type SetupPhase = "discovering" | "authorizing" | "indexing" | "complete" | "error";

/** The headline while many pages are added at once. */
export function setupHeadline({ phase, processed, total }: { phase: SetupPhase; processed: number; total: number }): string {
  switch (phase) {
    case "discovering": return "Finding pages…";
    case "authorizing": return "Getting pages ready…";
    case "indexing": return `Reading pages: ${processed} of ${total}`;
    case "complete": return "Finished";
    case "error": return "Finished, but not everything worked";
  }
}

/** After adding many pages at once: "4 pages ready, 1 still being read, and 2 couldn't be read". */
export function setupSummary({ ready, pending, failed, skipped }: { ready: number; pending: number; failed: number; skipped: number }): string {
  const facts = [`${count(ready, "page")} ready`];
  if (pending > 0) facts.push(`${pending} still being read`);
  if (failed > 0) facts.push(`${failed} couldn't be read`);
  if (skipped > 0) facts.push(`${skipped} ProjectOS can't open`);
  return listOf(facts);
}
