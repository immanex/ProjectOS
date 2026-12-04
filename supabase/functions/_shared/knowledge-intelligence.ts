export type StructuredFilterKind =
  | "all" | "status" | "unfinished" | "person" | "deadline_before" | "deadline_after";

export type StructuredKnowledgePlan = {
  needed: boolean;
  countOnly: boolean;
  report: boolean;
  taskQuestion: boolean;
  filterKind: StructuredFilterKind;
  filterValues: string[];
  priorityValues: string[];
  filterDate: string | null;
};

export type AuthorizedKnowledgeDatabase = {
  connection_id: string;
  data_source_id: string;
  display_name: string;
  source_resource_id: string;
  canonical_url: string | null;
  authorized_rows: number;
  indexed_rows: number;
  structured_rows: number;
};

export type StructuredKnowledgeRow = {
  document_id: string;
  resource_id: string;
  title: string;
  canonical_url: string | null;
  indexed_at: string;
  structured_properties: Array<{ id: string; name: string; type: string; value: string }>;
  total_count: number;
  dataset_updated_at: string;
};

export type KnowledgeGroup = { field_value: string; row_count: number };

export function databaseIndexIsComplete(database: AuthorizedKnowledgeDatabase) {
  const authorized = Number(database.authorized_rows);
  const indexed = Number(database.indexed_rows);
  const structured = Number(database.structured_rows);
  return Number.isSafeInteger(authorized) && authorized >= 0
    && Number.isSafeInteger(indexed) && indexed >= 0 && indexed <= authorized
    && Number.isSafeInteger(structured) && structured >= 0 && structured <= indexed
    && authorized === indexed && indexed === structured;
}

function normalized(value: string) {
  return value.toLocaleLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function databaseTitle(value: string) {
  return value.split(/\s+[·/]\s+/u, 1)[0].trim();
}

export function needsKnowledgeChunkSearch(plan: StructuredKnowledgePlan, hasStructuredRows: boolean) {
  return !hasStructuredRows || !(plan.countOnly || plan.taskQuestion && plan.filterKind !== "all");
}

export function planStructuredKnowledgeQuestion(question: string): StructuredKnowledgePlan {
  const taskQuestion = /\b(tasks?|to[- ]?dos?|backlog|action items?|work items?)\b/iu.test(question);
  const countOnly = /\b(how many|number of|count of|count the|total number)\b/iu.test(question);
  const report = /\b(report|summari[sz]e|overview|progress|focus|prioriti[sz]e|what should|status breakdown)\b/iu.test(question);
  const needed = taskQuestion || countOnly || report
    || /\b(database|table|rows?|statuses|priorities|deadlines|due dates|assignees|responsibilities)\b/iu.test(question);

  const priorityMatch = question.match(/\b(high|medium|low)\s*[- ]?priority\b|\bpriority\s+(?:is\s+)?(high|medium|low)\b/iu);
  const priorityValues = priorityMatch ? [(priorityMatch[1] || priorityMatch[2]).toLocaleLowerCase()] : [];
  let filterKind: StructuredFilterKind = "all";
  let filterValues: string[] = [];
  let filterDate: string | null = null;
  if (/\bnot\s+(?:yet\s+)?started\b|\bunstarted\b/iu.test(question)) {
    filterKind = "status";
    filterValues = ["not started"];
  } else if (/\bin progress\b/iu.test(question)) {
    filterKind = "status";
    filterValues = ["in progress"];
  } else if (/\b(in review|under review)\b/iu.test(question)) {
    filterKind = "status";
    filterValues = ["in review"];
  } else if (/\b(done|completed|finished)\b/iu.test(question) && !/\bnot\s+(?:yet\s+)?(?:done|completed|finished)\b/iu.test(question)) {
    filterKind = "status";
    filterValues = ["done", "completed", "complete"];
  } else if (/\b(open|unfinished|incomplete|outstanding|remaining|pending|not done|not completed)\b/iu.test(question)) {
    filterKind = "unfinished";
  }
  const dateMatch = question.match(/\b(?:due|deadline|delivery)\s+(before|after)\s+(\d{4}-\d{2}-\d{2})\b/iu);
  if (dateMatch && Number.isFinite(Date.parse(`${dateMatch[2]}T00:00:00Z`))
      && new Date(`${dateMatch[2]}T00:00:00Z`).toISOString().slice(0, 10) === dateMatch[2]) {
    filterKind = dateMatch[1].toLocaleLowerCase() === "before" ? "deadline_before" : "deadline_after";
    filterDate = dateMatch[2];
  }
  return { needed, countOnly, report, taskQuestion, filterKind, filterValues, priorityValues, filterDate };
}

/** Select only names surfaced by the permission-filtered database catalog. */
export function selectAuthorizedKnowledgeDatabases(
  plan: StructuredKnowledgePlan,
  catalog: AuthorizedKnowledgeDatabase[],
  currentQuestion: string,
  earlierUserQuestions: string[] = [],
) {
  if (!plan.needed || catalog.length === 0) return [];
  const questions = [currentQuestion, ...earlierUserQuestions.slice(-3).reverse()];
  for (const question of questions) {
    const normalizedQuestion = ` ${normalized(question)} `;
    const explicit = catalog.filter((database) => {
      const title = normalized(databaseTitle(database.display_name));
      return title.length >= 4 && normalizedQuestion.includes(` ${title} `);
    });
    if (explicit.length > 0) return explicit;
  }
  const terms = new Set(normalized(currentQuestion).split(" ").filter((word) => word.length >= 4));
  const scored = catalog.map((database) => {
    const title = normalized(databaseTitle(database.display_name));
    const titleWords = title.split(" ").filter((word) => word.length >= 4 && !["project", "notion", "database"].includes(word));
    const overlap = titleWords.filter((word) => terms.has(word)).length;
    const taskLike = /\b(task|tasks|todo|to do|backlog|action items|work items)\b/iu.test(title);
    return { database, score: overlap * 3 + (plan.taskQuestion && taskLike ? 2 : 0) };
  });
  const best = Math.max(0, ...scored.map((item) => item.score));
  if (best > 0) return scored.filter((item) => item.score === best).map((item) => item.database);
  return plan.taskQuestion && catalog.length === 1 ? catalog : [];
}

function safeFieldText(value: string) {
  return value.replace(/\s+/gu, " ").trim().slice(0, 160);
}

export function structuredRowsForContext(rows: StructuredKnowledgeRow[], maxChars = 16_000) {
  let used = 0;
  const lines: string[] = [];
  for (const row of rows) {
    const fields = row.structured_properties.slice(0, 18)
      .map((field) => `${safeFieldText(field.name)}: ${safeFieldText(field.value)}`)
      .join("; ");
    const line = `${safeFieldText(row.title)}${fields ? ` — ${fields}` : ""}${row.canonical_url ? ` (${row.canonical_url})` : ""}`;
    if (used + line.length > maxChars) break;
    lines.push(line);
    used += line.length + 1;
  }
  return { lines, complete: lines.length === rows.length };
}

export function formatKnowledgeGroups(groups: KnowledgeGroup[]) {
  return groups.map((group) => `${safeFieldText(group.field_value)}: ${group.row_count}`).join("; ");
}
