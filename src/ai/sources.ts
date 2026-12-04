export type SourceReference = {
  id: string;
  type: "message" | "task" | "decision" | "knowledge";
  title: string;
  excerpt: string;
  citation_id: string;
  url: string | null;
  locator: string | null;
};

export type SourceKind = "message" | "task" | "decision" | "notion" | "whatsapp" | "gmail" | "google-calendar" | "document";

export type SourceDescription = {
  kind: SourceKind;
  /** What it is, in words: "Notion page", "WhatsApp chat". */
  label: string;
  title: string;
  /** Where in the source the cited part is, when that helps a person find it. */
  place: string | null;
};

const WHATSAPP_PREFIX = "WhatsApp export · ";
// Locators the retrieval code uses internally. They mean nothing to a reader.
const INTERNAL_LOCATORS = new Set([
  "live Google Calendar event", "live calendar report", "authorized indexed database rows", "imported chat message",
]);

function hostOf(url: string | null) {
  try {
    return url ? new URL(url).hostname : "";
  } catch {
    return "";
  }
}

/** Turns a retrieved source into something a person recognises. */
export function describeSource(source: Pick<SourceReference, "type" | "title" | "url" | "locator">): SourceDescription {
  const place = source.locator && !INTERNAL_LOCATORS.has(source.locator) ? source.locator : null;
  if (source.type === "message") return { kind: "message", label: "Project message", title: source.title, place };
  if (source.type === "task") return { kind: "task", label: "Task", title: source.title, place };
  if (source.type === "decision") return { kind: "decision", label: "Decision", title: source.title, place };
  if (source.title.startsWith(WHATSAPP_PREFIX)) {
    return { kind: "whatsapp", label: "WhatsApp chat", title: source.title.slice(WHATSAPP_PREFIX.length), place };
  }
  if (source.locator === "live Google Calendar event" || source.locator === "live calendar report") {
    return { kind: "google-calendar", label: source.locator === "live calendar report" ? "Google Calendar" : "Google Calendar event", title: source.title, place };
  }
  if (source.locator === "authorized indexed database rows") {
    return { kind: "notion", label: "Notion database", title: source.title.replace(/ · structured report$/u, ""), place };
  }
  if (source.locator?.startsWith("row in ")) return { kind: "notion", label: "Notion entry", title: source.title, place: source.locator.replace(/^row in /u, "in ") };
  if (source.locator === "authorized native task records") {
    const name = source.title.replace(/ · native task report$/u, "");
    return { kind: "task", label: "Task list", title: name === "Workspace" ? "Tasks in this workspace" : `Tasks in ${name}`, place: null };
  }
  // Gmail locators are message IDs, so the conversation's subject is the only useful name.
  if (hostOf(source.url) === "mail.google.com" || source.locator?.startsWith("Email message ")) {
    return { kind: "gmail", label: "Email conversation", title: source.title, place: null };
  }
  if (/(?:^|\.)notion\.(?:so|site|com)$/u.test(hostOf(source.url))) return { kind: "notion", label: "Notion page", title: source.title, place };
  return { kind: "document", label: "Connected document", title: source.title, place };
}

/**
 * Numbers citations in reading order. Retrieval labels such as S2 and S7 skip values, and using the text
 * alone keeps the numbers stable while an answer streams in, before its sources arrive.
 */
export function numberCitations(answer: string): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const [, label] of answer.matchAll(/\[(S\d{1,2})\]/gu)) if (!numbers.has(label)) numbers.set(label, numbers.size + 1);
  return numbers;
}

export type NumberedSource = { number: number; source: SourceReference };

export function orderSources(answer: string, sources: SourceReference[]): NumberedSource[] {
  const numbers = numberCitations(answer);
  let next = numbers.size;
  return sources
    .map((source) => ({ source, number: numbers.get(source.citation_id) ?? ++next }))
    .sort((a, b) => a.number - b.number);
}
