export type NotionKnowledgeResource = {
  id: string;
  connectionId?: string;
  providerResourceId: string;
  kind: "page" | "data_source";
  title: string;
  databaseTitle?: string;
  url: string | null;
  parentDataSourceId?: string | null;
  status: string;
  indexStatus: string;
  lastIndexedAt: string | null;
};

type SearchResponse = {
  items?: NotionKnowledgeResource[];
  dataSources?: Array<{ providerResourceId: string; title: string }>;
  nextCursors?: { pages?: string | null; dataSources?: string | null };
  error?: string;
};

type BrowseResponse = {
  items?: NotionKnowledgeResource[];
  nextCursor?: string | null;
  error?: string;
};

type FunctionInvoker = (body: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;

export type BulkDiscoveryProgress = {
  phase: "searching" | "browsing";
  pageCount: number;
  databaseCount: number;
  databaseTitle?: string;
};

export type BulkDiscoveryResult = {
  pages: NotionKnowledgeResource[];
  databases: number;
  failedDatabases: string[];
  truncated: boolean;
};

export type DatabaseDiscoveryResult = {
  pages: NotionKnowledgeResource[];
  truncated: boolean;
};

const PAGE_LIMIT = 10_000;

function safeResult<T extends { error?: string }>(data: unknown, error: unknown, fallback: string): T {
  if (error || !data || typeof data !== "object" || (data as T).error) {
    throw new Error(typeof (data as T | null)?.error === "string" ? (data as T).error : fallback);
  }
  return data as T;
}

/** Enumerate standalone pages and all rows in accessible Notion databases without matching names. */
export async function discoverAllNotionPages(args: {
  workspaceId: string;
  connectionId: string;
  invoke: FunctionInvoker;
  onProgress?: (progress: BulkDiscoveryProgress) => void;
  pageLimit?: number;
}): Promise<BulkDiscoveryResult> {
  const pageLimit = args.pageLimit ?? PAGE_LIMIT;
  const pages = new Map<string, NotionKnowledgeResource>();
  const databases = new Map<string, string>();
  const failedDatabases: string[] = [];
  const seenPageCursors = new Set<string>();
  const seenDataSourceCursors = new Set<string>();
  let pageCursor: string | null = null;
  let dataSourceCursor: string | null = null;
  let firstSearch = true;
  let truncated = false;
  const savePage = (page: NotionKnowledgeResource) => {
    if (page.kind !== "page" || pages.has(page.providerResourceId)) return true;
    if (pages.size >= pageLimit) return false;
    pages.set(page.providerResourceId, { ...page, connectionId: args.connectionId });
    return true;
  };

  while (firstSearch || pageCursor || dataSourceCursor) {
    const cursors = firstSearch ? undefined : { pages: pageCursor, dataSources: dataSourceCursor };
    const { data, error } = await args.invoke({
      workspaceId: args.workspaceId,
      connectionId: args.connectionId,
      action: "search",
      query: "",
      compact: true,
      ...(cursors ? { cursors } : {}),
    });
    const response = safeResult<SearchResponse>(data, error, "RESOURCE_DISCOVERY_FAILED");
    for (const page of response.items ?? []) {
      if (!savePage(page)) {
        truncated = true;
        break;
      }
    }
    for (const database of response.dataSources ?? []) {
      if (database.providerResourceId) databases.set(database.providerResourceId, database.title);
    }

    const nextPages = response.nextCursors?.pages ?? null;
    const nextSources = response.nextCursors?.dataSources ?? null;
    if (nextPages && seenPageCursors.has(nextPages) || nextSources && seenDataSourceCursors.has(nextSources)) {
      throw new Error("RESOURCE_DISCOVERY_CURSOR_REPEATED");
    }
    if (nextPages) seenPageCursors.add(nextPages);
    if (nextSources) seenDataSourceCursors.add(nextSources);
    pageCursor = nextPages;
    dataSourceCursor = nextSources;
    firstSearch = false;
    args.onProgress?.({ phase: "searching", pageCount: pages.size, databaseCount: databases.size });
    if (truncated) break;
  }

  if (!truncated) {
    for (const [dataSourceId, title] of databases) {
      let cursor: string | null = null;
      const seenCursors = new Set<string>();
      try {
        do {
          const { data, error } = await args.invoke({
            workspaceId: args.workspaceId,
            connectionId: args.connectionId,
            action: "browse",
            dataSourceId,
            ...(cursor ? { cursor } : {}),
          });
          const response = safeResult<BrowseResponse>(data, error, "DATABASE_BROWSE_FAILED");
          for (const page of response.items ?? []) {
            if (!savePage(page)) {
              truncated = true;
              break;
            }
          }
          const nextCursor = response.nextCursor ?? null;
          if (nextCursor && seenCursors.has(nextCursor)) throw new Error("DATABASE_BROWSE_CURSOR_REPEATED");
          if (nextCursor) seenCursors.add(nextCursor);
          cursor = nextCursor;
          args.onProgress?.({ phase: "browsing", pageCount: pages.size, databaseCount: databases.size, databaseTitle: title });
          if (truncated) break;
        } while (cursor);
      } catch {
        failedDatabases.push(title);
      }
      if (truncated) break;
    }
  }

  return { pages: [...pages.values()], databases: databases.size, failedDatabases, truncated };
}

/** Enumerate every accessible row in one selected Notion database. */
export async function discoverNotionDatabasePages(args: {
  workspaceId: string;
  connectionId: string;
  dataSourceId: string;
  databaseTitle: string;
  invoke: FunctionInvoker;
  onProgress?: (progress: BulkDiscoveryProgress) => void;
  pageLimit?: number;
}): Promise<DatabaseDiscoveryResult> {
  const pageLimit = args.pageLimit ?? PAGE_LIMIT;
  const pages = new Map<string, NotionKnowledgeResource>();
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  let truncated = false;

  do {
    const { data, error } = await args.invoke({
      workspaceId: args.workspaceId,
      connectionId: args.connectionId,
      action: "browse",
      dataSourceId: args.dataSourceId,
      ...(cursor ? { cursor } : {}),
    });
    const response = safeResult<BrowseResponse>(data, error, "DATABASE_BROWSE_FAILED");
    for (const page of response.items ?? []) {
      if (page.kind !== "page" || pages.has(page.providerResourceId)) continue;
      if (pages.size >= pageLimit) {
        truncated = true;
        break;
      }
      pages.set(page.providerResourceId, { ...page, connectionId: args.connectionId, databaseTitle: args.databaseTitle });
    }

    const nextCursor = response.nextCursor ?? null;
    if (nextCursor && seenCursors.has(nextCursor)) throw new Error("DATABASE_BROWSE_CURSOR_REPEATED");
    if (nextCursor) seenCursors.add(nextCursor);
    cursor = truncated ? null : nextCursor;
    args.onProgress?.({ phase: "browsing", pageCount: pages.size, databaseCount: 1, databaseTitle: args.databaseTitle });
  } while (cursor);

  return { pages: [...pages.values()], truncated };
}
