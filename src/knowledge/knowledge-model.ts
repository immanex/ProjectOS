import type { StatusTone } from "@/components/ui/status";

/* What the Knowledge page makes of sources, access and search results, kept apart from the page so the rules can be
   read and tested alone. */

/** Where a source stands in being read, so answers can use it. */
export type ReadState = "ready" | "waiting" | "reading" | "failed";

/** The stored index states that mean someone chose to make a source available. "not_indexed" and "revoked" don't. */
export const chosenIndexStates = ["queued", "indexing", "indexed", "failed"] as const;

export function readState(indexStatus: string): ReadState {
  switch (indexStatus) {
    case "indexed": return "ready";
    case "indexing": return "reading";
    case "failed": return "failed";
    default: return "waiting";
  }
}

export const readStates: Record<ReadState, { tone: StatusTone; label: string }> = {
  ready: { tone: "success", label: "Ready" },
  waiting: { tone: "neutral", label: "Waiting to be read" },
  reading: { tone: "info", label: "Being read" },
  failed: { tone: "danger", label: "Couldn't be read" },
};

/**
 * Who can find a source, as far as you're allowed to know. Only the people who manage a source can see who it's
 * shared with; everyone else sees it because it was shared with them.
 */
export type Access =
  | { kind: "workspace" }
  | { kind: "projects"; projectIds: string[] }
  | { kind: "only-you" }
  | { kind: "nobody-yet" }
  | { kind: "shared-with-you" };

type Grant = { audience: string; project_id: string | null };

export function sourceAccess({ manages, personalToYou, grants }: { manages: boolean; personalToYou: boolean; grants: Grant[] }): Access {
  if (!manages) return { kind: "shared-with-you" };
  if (grants.some((grant) => grant.audience === "workspace")) return { kind: "workspace" };
  const projectIds = grants.flatMap((grant) => (grant.audience === "project" && grant.project_id ? [grant.project_id] : []));
  if (projectIds.length > 0) return { kind: "projects", projectIds };
  return personalToYou ? { kind: "only-you" } : { kind: "nobody-yet" };
}

export function chatAccess(chat: { audience: string; project_id: string | null; owner_user_id: string }, userId: string | null): Access {
  if (chat.audience === "workspace") return { kind: "workspace" };
  if (chat.audience === "project" && chat.project_id) return { kind: "projects", projectIds: [chat.project_id] };
  return chat.owner_user_id === userId ? { kind: "only-you" } : { kind: "shared-with-you" };
}

/** "Everyone in Harbour Coffee", "Riverside opening", "Only you". */
export function describeAccess(access: Access, workspaceName: string, projectName: (id: string) => string | null): string {
  switch (access.kind) {
    case "workspace": return `Everyone in ${workspaceName}`;
    case "only-you": return "Only you";
    case "nobody-yet": return "Not shared with anyone yet";
    case "shared-with-you": return "Shared with you";
    case "projects": {
      // Projects you can't open are counted but not named.
      const names = access.projectIds.map(projectName);
      const known = names.filter((name): name is string => Boolean(name));
      const others = names.length - known.length;
      if (known.length === 0) return others === 1 ? "People in one project" : `People in ${others} projects`;
      return others > 0 ? `${known.join(", ")} and ${others === 1 ? "1 other project" : `${others} other projects`}` : known.join(", ");
    }
  }
}

/* Search. The database matches whole words, in their different forms; these helpers only mark what was found. */

/** The words someone searched for, without the search syntax: quotes, "or" and words to leave out. */
export function searchTerms(query: string): string[] {
  const words = query
    .replaceAll(/(^|\s)-\S+/gu, " ")
    .split(/[^\p{L}\p{N}']+/u)
    .map((word) => word.replaceAll(/^'+|'+$/gu, ""))
    .filter((word) => word.length > 1 && word.toLowerCase() !== "or");
  return [...new Set(words.map((word) => word.toLowerCase()))];
}

const escape = (value: string) => value.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Words that start with one of the terms, so "fit" also marks "fitting", as the search itself would find it. */
function termPattern(terms: string[]) {
  return terms.length === 0 ? null : new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.map(escape).join("|")})[\\p{L}\\p{N}]*`, "giu");
}

/** About `size` characters of the text, around the first match, cut at word boundaries. */
export function excerptAround(text: string, terms: string[], size = 280): string {
  // Run onto one line, a database's fields and paragraphs that don't end a sentence stay apart ("Status: Done ·
  // Owner: Kofi"), while lines an email wrapped in mid-sentence join up again.
  const flat = text
    .replaceAll(/\s*\n\s*(?=\p{L}[\p{L}\p{N} ]{0,30}:\s)/gu, " · ")
    .replaceAll(/([^\s.!?:;,])\s*\n\s*\n\s*/gu, "$1 · ")
    .replaceAll(/\s+/gu, " ")
    .trim();
  if (flat.length <= size) return flat;
  const at = termPattern(terms)?.exec(flat)?.index ?? 0;
  // Start a third of the way back from the match, at the beginning of a word.
  let from = Math.max(0, at - Math.floor(size / 3));
  if (from > 0) {
    const space = flat.indexOf(" ", from);
    if (space !== -1 && space < at) from = space + 1;
  }
  let to = Math.min(flat.length, from + size);
  if (to < flat.length) {
    const space = flat.lastIndexOf(" ", to);
    if (space > at) to = space;
  }
  return `${from > 0 ? "…" : ""}${flat.slice(from, to)}${to < flat.length ? "…" : ""}`;
}

/** The text in pieces, marking the ones that match a term. */
export function highlight(text: string, terms: string[]): { text: string; match: boolean }[] {
  const pattern = termPattern(terms);
  if (!pattern) return [{ text, match: false }];
  const pieces: { text: string; match: boolean }[] = [];
  let last = 0;
  for (const found of text.matchAll(pattern)) {
    if (found.index > last) pieces.push({ text: text.slice(last, found.index), match: false });
    pieces.push({ text: found[0], match: true });
    last = found.index + found[0].length;
  }
  if (last < text.length) pieces.push({ text: text.slice(last), match: false });
  return pieces;
}
