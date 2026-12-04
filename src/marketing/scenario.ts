import type { SourceReference } from "@/ai/sources";

/* One invented business, followed through the whole page: a café opening a second site.
   Everything shown must be something ProjectOS can do today. */

export const business = "Harbour Coffee";
export const project = "Riverside opening";

const source = (citation: number, type: SourceReference["type"], title: string, excerpt: string, locator: string | null = null): SourceReference => ({
  id: `example-${citation}`, citation_id: `S${citation}`, type, title, excerpt, locator, url: null,
});

export const inspectionChat = source(1, "knowledge", "WhatsApp export · Fit-out crew", "Kofi: The inspector can't do Tuesday. Thursday the 11th at 10 is the earliest.", "imported chat message");
export const inspectionEvent = source(2, "knowledge", "Electrical inspection", "Thursday 11 March, 10:00 to 11:00\nRiverside site", "live Google Calendar event");
export const checklistPage = source(3, "knowledge", "Opening checklist", "Fit counters. Allow one full day. Can't start until the electrical inspection has passed.", "row in Riverside");
export const announcementDecision = source(4, "decision", "Announce after the inspection", "We won't publish an opening date until the inspection is signed off.");

export const heroQuestion = "Are we still on track to open on Saturday 13 March?";
export const heroAnswer = [
  "Yes, but with no room for delay. The electrical inspection **moved to Thursday 11 March** [S1][S2], and the counters can't be fitted until it passes [S3]. That leaves Friday for the whole installation.",
  "You also agreed not to announce the date until the inspection is signed off [S4].",
].join("\n\n");
export const heroSources = [inspectionChat, inspectionEvent, checklistPage, announcementDecision];
