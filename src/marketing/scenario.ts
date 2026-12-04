import type { SourceReference } from "@/ai/sources";

/* One invented business, followed through the whole page: a café opening a second shop.
   Everything shown must be something ProjectOS can do today. */

export const business = "Harbour Coffee";
export const project = "Riverside opening";

export type Exchange = { question: string; answer: string; sources: SourceReference[] };

const source = (citation: number, type: SourceReference["type"], title: string, excerpt: string, locator: string | null = null): SourceReference => ({
  id: `example-${citation}`, citation_id: `S${citation}`, type, title, excerpt, locator, url: null,
});

const chat = (citation: number, excerpt: string) => source(citation, "knowledge", "WhatsApp export · Fit-out crew", excerpt, "imported chat message");
const notion = (citation: number, title: string, excerpt: string) => source(citation, "knowledge", title, excerpt, "row in Riverside");

const announcementDecision = (citation: number) => source(
  citation, "decision", "Announce after the inspection",
  "We won't publish an opening date until the inspection is signed off. At the first shop we announced early and had to move the date twice.",
);

export const hero: Exchange = {
  question: "Are we still on track to open on Saturday 13 March?",
  answer: [
    "Yes, but with no room for delay. The electrical inspection **moved to Thursday 11 March** [S1][S2], and the counters can't be fitted until it passes [S3]. That leaves Friday for the whole installation.",
    "You also agreed not to announce the date until the inspection is signed off [S4].",
  ].join("\n\n"),
  sources: [
    chat(1, "Kofi: The inspector can't do Tuesday. Thursday the 11th at 10 is the earliest."),
    source(2, "knowledge", "Electrical inspection", "Thursday 11 March, 10:00 to 11:00\nRiverside site", "live Google Calendar event"),
    notion(3, "Opening checklist", "Fit counters. Allow one full day. Can't start until the electrical inspection has passed."),
    announcementDecision(4),
  ],
};

export const exchanges: Exchange[] = [
  {
    question: "What could delay the opening?",
    answer: [
      "Two things, and neither has any slack.",
      [
        "- **The inspection.** If it fails on Thursday, the next slot is Tuesday 16 March [S1]. That's three days after you open.",
        "- **The milk.** Northfield Dairy needs your order by Wednesday to deliver on Saturday [S2], and the task to place it is still open [S3].",
      ].join("\n"),
    ].join("\n\n"),
    sources: [
      chat(1, "Kofi: If anything fails on Thursday, the next slot they have is the 16th."),
      source(2, "knowledge", "Opening order for Riverside", "Northfield Dairy: For a Saturday delivery we'd need your order by the end of Wednesday.", "Email message example"),
      source(3, "task", "Place the opening milk order", "Status: To do\nDue Wednesday 10 March\nAssigned to Priya"),
    ],
  },
  {
    question: "Why haven't we announced the date?",
    answer: [
      "You decided to wait until the electrical inspection is signed off [S1]. Ama's reason was that the first shop announced early and had to move its date twice.",
      "The posters and the website notice are both finished and waiting for the go-ahead [S2].",
    ].join("\n\n"),
    sources: [
      announcementDecision(1),
      notion(2, "Launch plan", "Posters: ready to print once the date is confirmed.\nWebsite notice: written, not published."),
    ],
  },
  {
    question: "What is waiting on the inspection?",
    answer: [
      "Three things can't start until it passes:",
      [
        "| What | Who | Earliest |",
        "| --- | --- | --- |",
        "| Fit the counters [S1] | Kofi | Friday 12 March |",
        "| Install the espresso machine [S1] | Tomas | After the counters |",
        "| Announce the opening [S2] | Ama | Once it's signed off |",
      ].join("\n"),
      "If Thursday slips, all three slip with it.",
    ].join("\n\n"),
    sources: [
      notion(1, "Opening checklist", "Fit counters (Kofi): one full day, after the inspection.\nInstall espresso machine (Tomas): after the counters are in."),
      announcementDecision(2),
    ],
  },
];

export const actionRequest = "Schedule a site meeting with Kofi for Friday at 8";

/** The same question from two people with different access. */
export const accessExample = {
  question: "How much have we spent on the fit-out?",
  allowed: {
    person: "Ama Owusu", role: "Owner", access: "Can open the fit-out budget",
    answer: "£18,400 so far, out of a £22,000 budget [S1]. The counters are the last large payment.",
    sources: [notion(1, "Fit-out budget", "Spent to date: £18,400 of £22,000.\nStill to pay: counters.")],
  },
  refused: {
    person: "Priya Nair", role: "Shift lead", access: "Can't open the fit-out budget",
    answer: "I couldn't find anything about fit-out spending in the information you have access to.",
    sources: [] as SourceReference[],
  },
};
