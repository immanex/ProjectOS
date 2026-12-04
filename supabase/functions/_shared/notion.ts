export const NOTION_API_VERSION = "2026-12-01";
export const NOTION_API_BASE = "https://api.notion.com/v1";

export type NotionPropertyKind = "title" | "rich_text" | "status" | "select" | "date";
export type NotionProperty = { id: string; name: string; type: string };
export type NotionFieldMapping = Partial<Record<"title" | "description" | "status" | "priority" | "deadline" | "sync_marker", string>>;
export type NotionTaskRecord = {
  external_record_id: string;
  title: string;
  description: string | null;
  status: "todo" | "in_progress" | "in_review" | "completed";
  priority: "low" | "medium" | "high";
  deadline: string | null;
  remote_modified_at: string | null;
};

export class NotionApiError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
  }
}

export function assertCompleteNotionListPage(page: {
  has_more?: unknown;
  next_cursor?: unknown;
  request_status?: { type?: unknown };
}) {
  if (page.request_status?.type === "incomplete") {
    throw new NotionApiError("PROVIDER_RESULT_INCOMPLETE", 409);
  }
  if (typeof page.has_more !== "boolean"
      || page.has_more && (typeof page.next_cursor !== "string" || !page.next_cursor)) {
    throw new NotionApiError("PROVIDER_PAGINATION_INCOMPLETE", 502);
  }
}

export async function notionRequest<T>(path: string, accessToken: string, init: RequestInit = {}): Promise<T> {
  const url = new URL(path.replace(/^\//u, ""), `${NOTION_API_BASE}/`);
  if (url.origin !== NOTION_API_BASE.split("/v1")[0]) throw new NotionApiError("INVALID_PROVIDER_URL", 400);
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(20_000),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "Notion-Version": NOTION_API_VERSION,
        ...init.headers,
      },
    });
  } catch {
    throw new NotionApiError("PROVIDER_UNAVAILABLE", 503);
  }
  if (!response.ok) {
    const status = response.status;
    const code = status === 401 ? "PROVIDER_ACCESS_REVOKED" :
      status === 403 ? "PROVIDER_PERMISSION_DENIED" :
      status === 404 ? "PROVIDER_RESOURCE_MISSING" :
        status === 429 ? "PROVIDER_RATE_LIMITED" :
          status >= 500 ? "PROVIDER_UNAVAILABLE" : "PROVIDER_REQUEST_FAILED";
    throw new NotionApiError(code, status);
  }
  try {
    return await response.json() as T;
  } catch {
    throw new NotionApiError("PROVIDER_INVALID_RESPONSE", 502);
  }
}

export function notionPost<T>(path: string, accessToken: string, body: unknown): Promise<T> {
  return notionRequest<T>(path, accessToken, { method: "POST", body: JSON.stringify(body) });
}

export function validateFieldMapping(mapping: unknown, properties: NotionProperty[]) {
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) return false;
  const entries = Object.entries(mapping as Record<string, unknown>);
  if (entries.length < 1 || entries.length > 6) return false;
  const allowedTypes: Record<string, string[]> = {
    title: ["title"],
    description: ["rich_text"],
    status: ["status", "select"],
    priority: ["status", "select"],
    deadline: ["date"],
    sync_marker: ["rich_text"],
  };
  if (typeof (mapping as Record<string, unknown>).title !== "string") return false;
  const ids = new Set<string>();
  for (const [field, propertyId] of entries) {
    if (!Object.hasOwn(allowedTypes, field) || typeof propertyId !== "string" || propertyId.length < 1 || propertyId.length > 200 || ids.has(propertyId)) return false;
    const property = properties.find((candidate) => candidate.id === propertyId);
    if (!property || !allowedTypes[field].includes(property.type)) return false;
    ids.add(propertyId);
  }
  return true;
}

function plainText(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const result = value.map((part) => {
    if (!part || typeof part !== "object") return "";
    const item = part as Record<string, unknown>;
    return typeof item.plain_text === "string" ? item.plain_text :
      item.text && typeof item.text === "object" && typeof (item.text as Record<string, unknown>).content === "string"
        ? (item.text as Record<string, string>).content : "";
  }).join("").trim();
  return result || null;
}

function propertyText(property: unknown): string | null {
  if (!property || typeof property !== "object") return null;
  const item = property as Record<string, unknown>;
  if (item.type === "title") return plainText(item.title);
  if (item.type === "rich_text") return plainText(item.rich_text);
  if (item.type === "select" || item.type === "status") {
    const choice = item[item.type];
    if (choice && typeof choice === "object" && typeof (choice as Record<string, unknown>).name === "string") return (choice as Record<string, string>).name.trim();
  }
  return null;
}

function normalizeStatus(value: string | null): NotionTaskRecord["status"] | null {
  if (!value) return "todo";
  const normalized = value.toLocaleLowerCase().replace(/[_-]+/gu, " ").trim();
  if (["todo", "to do", "backlog", "not started", "planned", "open", "new"].includes(normalized)) return "todo";
  if (["in progress", "doing", "active", "started"].includes(normalized)) return "in_progress";
  if (["in review", "review", "reviewing", "blocked for review"].includes(normalized)) return "in_review";
  if (["complete", "completed", "done", "closed", "finished"].includes(normalized)) return "completed";
  return null;
}

function normalizePriority(value: string | null): NotionTaskRecord["priority"] | null {
  if (!value) return "medium";
  const normalized = value.toLocaleLowerCase().trim();
  if (["low", "lowest", "p3", "p4"].includes(normalized)) return "low";
  if (["medium", "normal", "moderate", "p2"].includes(normalized)) return "medium";
  if (["high", "urgent", "critical", "highest", "p0", "p1"].includes(normalized)) return "high";
  return null;
}

function propertyById(page: Record<string, unknown>, propertyId: string) {
  const properties = page.properties;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return null;
  const values = Object.values(properties as Record<string, unknown>);
  const direct = values.find((value) => value && typeof value === "object" && (value as Record<string, unknown>).id === propertyId);
  return direct ?? (properties as Record<string, unknown>)[propertyId] ?? null;
}

export function mapNotionPage(pageValue: unknown, mapping: NotionFieldMapping): NotionTaskRecord | null {
  if (!pageValue || typeof pageValue !== "object") return null;
  const page = pageValue as Record<string, unknown>;
  if (typeof page.id !== "string" || page.id.length > 200) return null;
  const get = (field: keyof NotionFieldMapping) => {
    const id = mapping[field];
    return id ? propertyById(page, id) : null;
  };
  const title = propertyText(get("title"));
  if (!title || title.length > 150) return null;
  const rawStatus = propertyText(get("status"));
  const rawPriority = propertyText(get("priority"));
  const status = mapping.status ? normalizeStatus(rawStatus) : "todo";
  const priority = mapping.priority ? normalizePriority(rawPriority) : "medium";
  if (!status || !priority) return null;
  const rawDate = get("deadline");
  const dateValue = rawDate && typeof rawDate === "object" && (rawDate as Record<string, unknown>).date && typeof (rawDate as Record<string, unknown>).date === "object"
    ? (rawDate as { date: { start?: unknown } }).date.start : null;
  const deadline = typeof dateValue === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(dateValue) ? dateValue : null;
  const description = propertyText(get("description"));
  return {
    external_record_id: page.id,
    title,
    description: description?.slice(0, 10_000) ?? null,
    status,
    priority,
    deadline,
    remote_modified_at: typeof page.last_edited_time === "string" && !Number.isNaN(Date.parse(page.last_edited_time)) ? page.last_edited_time : null,
  };
}

export function getNotionProperties(value: unknown): NotionProperty[] {
  if (!value || typeof value !== "object") return [];
  const properties = (value as Record<string, unknown>).properties;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return [];
  return Object.entries(properties as Record<string, unknown>).flatMap(([name, raw]) => {
    if (!raw || typeof raw !== "object") return [];
    const property = raw as Record<string, unknown>;
    if (typeof property.id !== "string" || typeof property.type !== "string") return [];
    return [{ id: property.id, name, type: property.type }];
  });
}

export function withMappedPropertyFilters(path: string, mapping: NotionFieldMapping) {
  const propertyIds = [...new Set(Object.values(mapping).filter((id): id is string => typeof id === "string" && id.length > 0))];
  const query = new URLSearchParams();
  for (const propertyId of propertyIds) query.append("filter_properties", propertyId);
  const parameters = query.toString();
  return parameters ? `${path}?${parameters}` : path;
}

function rawPropertyById(schema: unknown, propertyId: string) {
  if (!schema || typeof schema !== "object") return null;
  const properties = (schema as Record<string, unknown>).properties;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return null;
  return Object.values(properties as Record<string, unknown>).find((property) =>
    property && typeof property === "object" && (property as Record<string, unknown>).id === propertyId
  ) ?? null;
}

function optionNames(schema: unknown, propertyId: string): string[] {
  const property = rawPropertyById(schema, propertyId);
  if (!property || typeof property !== "object") return [];
  const item = property as Record<string, unknown>;
  const propertyType = item.type;
  if (propertyType !== "status" && propertyType !== "select") return [];
  const settings = item[propertyType];
  const options = settings && typeof settings === "object" ? (settings as Record<string, unknown>).options : null;
  return Array.isArray(options) ? options.flatMap((option) =>
    option && typeof option === "object" && typeof (option as Record<string, unknown>).name === "string"
      ? [(option as { name: string }).name] : []
  ) : [];
}

function normalizedOption(value: string) {
  return value.toLocaleLowerCase().replace(/[_-]+/gu, " ").replace(/[^a-z0-9 ]/gu, "").replace(/\s+/gu, " ").trim();
}

function chooseOption(options: string[], category: "status" | "priority", value: string) {
  const normalized = normalizedOption(value);
  const group = category === "priority"
    ? normalized === "high" ? ["high", "urgent", "critical", "highest", "p1", "p0"]
      : normalized === "low" ? ["low", "lowest", "p3", "p4"] : ["medium", "normal", "moderate", "p2"]
    : normalized === "todo" ? ["to do", "todo", "backlog", "not started", "planned", "open", "new"]
      : normalized === "in progress" ? ["in progress", "doing", "active", "started"]
        : normalized === "in review" ? ["in review", "review", "reviewing"] : ["complete", "completed", "done", "closed", "finished"];
  return options.find((option) => group.includes(normalizedOption(option))) ?? null;
}

function richTextContent(value: string | null) {
  if (!value) return [];
  const characters = Array.from(value);
  const fragments: { type: "text"; text: { content: string } }[] = [];
  for (let index = 0; index < characters.length; index += 2_000) {
    fragments.push({ type: "text", text: { content: characters.slice(index, index + 2_000).join("") } });
  }
  return fragments;
}

export function buildNotionPageUpdate(
  schema: unknown,
  mapping: NotionFieldMapping,
  payload: Record<string, unknown>,
  operationType: "update" | "delete",
) {
  if (operationType === "delete") return { archived: true };
  const properties: Record<string, unknown> = {};
  const titleId = mapping.title;
  if (!titleId || typeof payload.title !== "string") throw new NotionApiError("MAPPING_REQUIRES_REVIEW", 400);
  properties[titleId] = { title: richTextContent(payload.title) };
  if (mapping.description) {
    properties[mapping.description] = { rich_text: richTextContent(typeof payload.description === "string" ? payload.description : null) };
  }
  for (const field of ["status", "priority"] as const) {
    const propertyId = mapping[field];
    const value = payload[field];
    if (!propertyId || typeof value !== "string") continue;
    const options = optionNames(schema, propertyId);
    const selected = chooseOption(options, field, value);
    if (!selected) throw new NotionApiError("MAPPING_REQUIRES_OPTION_REVIEW", 409);
    const property = rawPropertyById(schema, propertyId) as Record<string, unknown>;
    const type = property.type as "status" | "select";
    properties[propertyId] = { [type]: { name: selected } };
  }
  if (mapping.deadline) {
    const deadline = typeof payload.deadline === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(payload.deadline) ? payload.deadline : null;
    properties[mapping.deadline] = { date: deadline ? { start: deadline } : null };
  }
  return { properties };
}

export function buildNotionPageCreate(
  schema: unknown,
  mapping: NotionFieldMapping,
  payload: Record<string, unknown>,
  dataSourceId: string,
  marker: string,
) {
  if (!mapping.sync_marker || !rawPropertyById(schema, mapping.sync_marker) || !marker || marker.length > 200) {
    throw new NotionApiError("CREATE_MARKER_NOT_CONFIGURED", 400);
  }
  const update = buildNotionPageUpdate(schema, mapping, payload, "update") as { properties: Record<string, unknown> };
  update.properties[mapping.sync_marker] = { rich_text: [{ type: "text", text: { content: marker } }] };
  return { parent: { type: "data_source_id", data_source_id: dataSourceId }, properties: update.properties };
}
