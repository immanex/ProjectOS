import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, BookOpen, Check, ChevronDown, LoaderCircle, Plug, RefreshCw, Unplug } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { getSupabaseClient } from "@/lib/supabase";
import { discoverAllNotionPages, discoverNotionDatabasePages, type BulkDiscoveryProgress, type NotionKnowledgeResource } from "@/lib/notion-bulk-discovery";
import { useAuth } from "@/auth/auth-context";
import { useWorkspace } from "@/workspaces/workspace-context";
import { WhatsAppImportPanel } from "./whatsapp-import-panel";
import { GoogleCalendarPanel } from "./google-calendar-panel";
import { GoogleGmailPanel } from "./google-gmail-panel";

type Connection = {
  id: string;
  provider: string;
  account_name: string | null;
  status: string;
  connected_at: string | null;
  last_sync_at: string | null;
  safe_error_code: string | null;
  owner_user_id: string | null;
  connection_scope: "personal" | "shared";
};
type KnowledgeResource = NotionKnowledgeResource;
type KnowledgeResourceRecord = {
  id: string;
  connection_id: string;
  provider_resource_id: string;
  container_resource_id: string | null;
  display_name: string;
  resource_kind: string;
  status: string;
  index_status: string;
  last_indexed_at: string | null;
  safe_index_error_code: string | null;
  canonical_url: string | null;
};
type KnowledgeGrant = { resource_id: string; audience: "workspace" | "project"; project_id: string | null; created_at: string };
type KnowledgeContainer = { connection_id: string; provider_resource_id: string; container_resource_id: string | null; display_name: string };
type NotionProperty = { id: string; name: string; type: string };
type NotionSource = { id: string; name: string; databaseId: string; databaseName: string; properties: NotionProperty[] };
type ProjectMapping = {
  id: string;
  project_id: string;
  connection_id: string;
  external_source_id: string;
  field_mapping: Record<string, string>;
  status: string;
  last_successful_sync_at: string | null;
  safe_error_code: string | null;
};
type ConflictTask = {
  id: string;
  project_id: string;
  project_integration_id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  deadline: string | null;
  remote_conflict_snapshot: { title?: string; description?: string | null; status?: string; priority?: string; deadline?: string | null } | null;
};
type BulkKnowledgeProgress = {
  phase: "discovering" | "authorizing" | "indexing" | "complete" | "error";
  discovered: number;
  databases: number;
  processed: number;
  total: number;
  ready: number;
  pending: number;
  failed: number;
  skipped: number;
  failedDatabases: string[];
  truncated: boolean;
  currentTitle?: string;
  message?: string;
};
type CreateReviewItem = { operationId: string; title: string };
type FieldName = "title" | "description" | "status" | "priority" | "deadline" | "sync_marker";

const mappingFields: { key: FieldName; label: string; types: string[]; required?: boolean }[] = [
  { key: "title", label: "Task title", types: ["title"], required: true },
  { key: "description", label: "Description", types: ["rich_text"] },
  { key: "status", label: "Status", types: ["status", "select"] },
  { key: "priority", label: "Priority", types: ["status", "select"] },
  { key: "deadline", label: "Deadline", types: ["date"] },
  { key: "sync_marker", label: "Write-back marker (needed to create local tasks in Notion)", types: ["rich_text"] },
];

async function getFunctionErrorCode(error: unknown, data: unknown) {
  const responseData = data && typeof data === "object" ? data as { error?: unknown } : null;
  if (typeof responseData?.error === "string") return responseData.error;

  const context = error && typeof error === "object"
    ? (error as { context?: unknown }).context
    : null;
  if (context instanceof Response) {
    try {
      const responseBody = await context.clone().json() as { error?: unknown };
      if (typeof responseBody.error === "string") return responseBody.error;
    } catch {
      // Keep a safe generic code when the function response is not JSON.
    }
  }

  return undefined;
}

function mappingSaveErrorMessage(code: string) {
  switch (code) {
    case "INVALID_PROPERTY_MAPPING":
      return "The Notion source schema changed, so one or more selected properties are no longer valid. Reload the properties and review the mapping.";
    case "PROVIDER_RESOURCE_MISSING":
      return "The Notion data source is unavailable. Check that it still exists and is shared with this connection.";
    case "PROVIDER_PERMISSION_DENIED":
      return "This Notion connection no longer has access to the data source. Update its sharing permissions and try again.";
    case "PROVIDER_ACCESS_REVOKED":
      return "Notion authorization expired or was revoked. Reconnect Notion, then reload the source properties.";
    case "PROVIDER_RATE_LIMITED":
      return "Notion is temporarily rate limiting requests. Wait briefly, then reload the source properties and retry.";
    case "PROVIDER_UNAVAILABLE":
      return "Notion is temporarily unavailable. Wait a moment, then retry.";
    case "MAPPING_NOT_AUTHORIZED":
      return "Your workspace permissions or connection changed. Refresh the page and confirm you can manage integrations.";
    case "WRITE_RATE_LIMITED":
      return "Too many changes were made in a short time. Wait a minute, then try saving again.";
    default:
      return "The mapping could not be saved. Check the connection and try again.";
  }
}

function syncErrorMessage(code: string) {
  switch (code) {
    case "MAPPING_REQUIRES_REVIEW":
      return "The Notion source properties changed. Reload the source properties, review the mapping, then save it again.";
    case "UNSUPPORTED_OR_INVALID_TASK_VALUES":
      return "At least one Notion row has a blank or overlong title, or a status/priority value Project OS cannot map. Review those rows and retry.";
    case "PAGINATION_INCOMPLETE":
      return "Notion returned an incomplete page list. No records were marked missing; retry the sync.";
    case "PROVIDER_ACCESS_REVOKED":
      return "Notion authorization expired or was revoked. Reconnect Notion, then retry the sync.";
    case "PROVIDER_PERMISSION_DENIED":
      return "The Notion connection no longer has access to this data source. Update its sharing permissions and retry.";
    case "PROVIDER_RESOURCE_MISSING":
      return "The Notion data source or one of its pages is no longer available. Confirm it is shared with the connection and retry.";
    case "PROVIDER_RATE_LIMITED":
      return "Notion is temporarily rate limiting requests. Wait briefly, then retry the sync.";
    case "PROVIDER_UNAVAILABLE":
      return "Notion is temporarily unavailable. Wait a moment, then retry the sync.";
    default:
      return "The sync could not complete. No records were marked missing unless a complete query was received.";
  }
}

const panelClass = "overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]";
const buttonClass = "inline-flex items-center justify-center gap-2 rounded-lg bg-[#7868f9] px-3.5 py-2.5 text-xs font-bold text-white transition hover:bg-[#897afb] disabled:cursor-not-allowed disabled:opacity-50";
const selectClass = "mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc] outline-none focus:border-[#8b77ff]";

export default function IntegrationsPage() {
  const { workspace, workspaceId, role, projects } = useWorkspace();
  const { user } = useAuth();
  const canManage = role === "owner" || role === "admin";
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [notice, setNotice] = useState(() => (location.state as { notionConnected?: boolean } | null)?.notionConnected
    ? "Notion connected. Choose pages under Connect knowledge to make their content available to AI. Task synchronization is optional."
    : "");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [selectedConnectionId, setSelectedConnectionId] = useState("");
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const [fieldMapping, setFieldMapping] = useState<Partial<Record<FieldName, string>>>({});
  const [syncMessage, setSyncMessage] = useState<Record<string, string>>({});
  const [createReviewItems, setCreateReviewItems] = useState<Record<string, CreateReviewItem[]>>({});
  const [knowledgeConnectionId, setKnowledgeConnectionId] = useState("");
  const [knowledgeSearch, setKnowledgeSearch] = useState("");
  const [searchedKnowledge, setSearchedKnowledge] = useState("");
  const [knowledgeItems, setKnowledgeItems] = useState<KnowledgeResource[]>([]);
  const [searchCursors, setSearchCursors] = useState<{ pages?: string | null; dataSources?: string | null }>({});
  const [browsingDataSource, setBrowsingDataSource] = useState<{ id: string; title: string } | null>(null);
  const [browseCursor, setBrowseCursor] = useState<string | null>(null);
  const [selectedKnowledgeResource, setSelectedKnowledgeResource] = useState<KnowledgeResource | null>(null);
  const [knowledgeAudience, setKnowledgeAudience] = useState<"" | "private" | "workspace" | "project">("");
  const [knowledgeProjectId, setKnowledgeProjectId] = useState("");
  const [bulkKnowledgeAudience, setBulkKnowledgeAudience] = useState<"" | "private" | "workspace" | "project">("");
  const [bulkKnowledgeProjectId, setBulkKnowledgeProjectId] = useState("");
  const [bulkKnowledgeProgress, setBulkKnowledgeProgress] = useState<BulkKnowledgeProgress | null>(null);
  const [bulkKnowledgeRunning, setBulkKnowledgeRunning] = useState(false);
  const selectedKnowledgeResourceId = selectedKnowledgeResource?.id;

  useEffect(() => {
    const routeState = location.state as { notionConnected?: boolean } | null;
    if (routeState?.notionConnected) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, location.state, navigate]);

  useEffect(() => {
    if (selectedKnowledgeResourceId) {
      document.getElementById("knowledge-selection")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [selectedKnowledgeResourceId]);

  const activeProjects = useMemo(() => projects.filter((project) => project.status === "active"), [projects]);
  const effectiveProjectId = selectedProjectId || activeProjects[0]?.id || "";

  const connectionsQuery = useQuery({
    queryKey: ["integration-connections", workspaceId],
    enabled: Boolean(workspaceId && role),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("integration_connections")
        .select("id, provider, account_name, status, connected_at, last_sync_at, safe_error_code, owner_user_id, connection_scope")
        .eq("workspace_id", workspaceId!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as Connection[];
    },
  });

  const mappingsQuery = useQuery({
    queryKey: ["project-integrations", workspaceId],
    enabled: Boolean(workspaceId && canManage),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("project_integrations")
        .select("id, project_id, connection_id, external_source_id, field_mapping, status, last_successful_sync_at, safe_error_code")
        .eq("workspace_id", workspaceId!)
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return data as ProjectMapping[];
    },
  });

  const conflictsQuery = useQuery({
    queryKey: ["notion-conflicts", workspaceId],
    enabled: Boolean(workspaceId && canManage),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("tasks")
        .select("id, project_id, project_integration_id, title, description, status, priority, deadline, remote_conflict_snapshot")
        .eq("workspace_id", workspaceId!)
        .eq("is_external", true)
        .eq("sync_status", "conflict")
        .is("deleted_at", null)
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return data as ConflictTask[];
    },
  });

  const connectedNotion = (connectionsQuery.data ?? []).filter((connection) => connection.provider === "notion" && connection.status === "connected");
  const isConnectionManager = (connection: Connection) => connection.connection_scope === "personal"
    ? connection.owner_user_id === user?.id
    : role === "owner" || role === "admin";
  const knowledgeConnections = connectedNotion.filter(isConnectionManager);
  const canConnect = Boolean(workspaceId && role);
  const activeKnowledgeConnectionId = knowledgeConnections.some((item) => item.id === knowledgeConnectionId)
    ? knowledgeConnectionId
    : knowledgeConnections[0]?.id ?? "";
  const activeKnowledgeConnection = knowledgeConnections.find((item) => item.id === activeKnowledgeConnectionId);
  const effectiveBulkKnowledgeAudience = bulkKnowledgeAudience
    || (activeKnowledgeConnection?.connection_scope === "personal" ? "private" : "");
  const sourcesQuery = useQuery({
    queryKey: ["notion-data-sources", workspaceId, effectiveProjectId, selectedConnectionId],
    enabled: Boolean(canManage && workspaceId && effectiveProjectId && selectedConnectionId),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().functions.invoke("notion-data-sources", {
        body: { workspaceId, projectId: effectiveProjectId, connectionId: selectedConnectionId },
      });
      if (error || !data || data.error) throw new Error("DATA_SOURCES_UNAVAILABLE");
      return data.sources as NotionSource[];
    },
  });

  const knowledgeResourcesQuery = useQuery({
    queryKey: ["knowledge-resources", workspaceId],
    enabled: Boolean(workspaceId && role),
    queryFn: async () => {
      const client = getSupabaseClient();
      const resources: KnowledgeResourceRecord[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await client.from("integration_resources")
          .select("id, connection_id, provider_resource_id, container_resource_id, display_name, resource_kind, status, index_status, last_indexed_at, safe_index_error_code, canonical_url")
          .eq("workspace_id", workspaceId!)
          .eq("resource_kind", "notion_page")
          .order("updated_at", { ascending: false })
          .range(offset, offset + 499);
        if (error) throw error;
        resources.push(...(data ?? []) as KnowledgeResourceRecord[]);
        if (!data || data.length < 500) break;
      }
      return resources;
    },
  });

  const knowledgeContainersQuery = useQuery({
    queryKey: ["knowledge-containers", workspaceId],
    enabled: Boolean(workspaceId && role),
    queryFn: async () => {
      const client = getSupabaseClient();
      const resources: KnowledgeContainer[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await client.from("integration_resources")
          .select("connection_id, provider_resource_id, container_resource_id, display_name")
          .eq("workspace_id", workspaceId!)
          .eq("resource_kind", "notion_data_source")
          .order("updated_at", { ascending: false })
          .range(offset, offset + 499);
        if (error) throw error;
        resources.push(...(data ?? []) as KnowledgeContainer[]);
        if (!data || data.length < 500) break;
      }
      return resources;
    },
  });

  const managedResourceIds = (knowledgeResourcesQuery.data ?? []).map((item) => item.id);
  const knowledgeGrantsQuery = useQuery({
    queryKey: ["knowledge-resource-grants", managedResourceIds.join(",")],
    enabled: managedResourceIds.length > 0,
    queryFn: async () => {
      const client = getSupabaseClient();
      const grants: KnowledgeGrant[] = [];
      for (let offset = 0; offset < managedResourceIds.length; offset += 100) {
        const { data, error } = await client.from("integration_resource_grants")
          .select("resource_id, audience, project_id, created_at")
          .in("resource_id", managedResourceIds.slice(offset, offset + 100));
        if (error) throw error;
        grants.push(...(data ?? []) as KnowledgeGrant[]);
      }
      return grants;
    },
  });
  const selectedResourceGrants = selectedKnowledgeResource
    ? (knowledgeGrantsQuery.data ?? []).filter((grant) => grant.resource_id === selectedKnowledgeResource.id)
    : [];

  function knowledgeDatabaseTitle(resource: { connection_id: string; container_resource_id: string | null }) {
    if (!resource.container_resource_id) return undefined;
    const sources = knowledgeContainersQuery.data ?? [];
    const parent = sources.find((source) => source.connection_id === resource.connection_id
      && source.provider_resource_id === resource.container_resource_id)
      ?? sources.find((source) => source.connection_id === resource.connection_id
        && source.container_resource_id === resource.container_resource_id);
    const displayName = parent?.display_name.replaceAll("\u00c2\u00b7", "\u00b7");
    return displayName?.split(/\s+(?:\/|\u00b7)\s+/u)[0]?.trim() || displayName;
  }

  function selectKnowledgeResource(resource: KnowledgeResource) {
    const grants = (knowledgeGrantsQuery.data ?? []).filter((grant) => grant.resource_id === resource.id);
    const firstGrant = grants[0];
    setKnowledgeConnectionId(resource.connectionId ?? activeKnowledgeConnectionId);
    setSelectedKnowledgeResource(resource);
    setKnowledgeAudience(firstGrant?.audience ?? "");
    setKnowledgeProjectId(firstGrant?.project_id ?? "");
  }

  const connectMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await getSupabaseClient().functions.invoke("notion-oauth-start", { body: { workspaceId } });
      if (error || !data?.authorizationUrl) throw new Error("NOTION_CONNECT_FAILED");
      return data.authorizationUrl as string;
    },
    onSuccess: (authorizationUrl) => window.location.assign(authorizationUrl),
  });

  const scopeMutation = useMutation({
    mutationFn: async ({ connectionId, scope }: { connectionId: string; scope: "personal" | "shared" }) => {
      const { error } = await getSupabaseClient().rpc("set_integration_connection_scope", {
        p_connection_id: connectionId,
        p_scope: scope,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setNotice("Connection access changed. Resource shares were cleared and need fresh approval.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["integration-connections", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-resources", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-resource-grants"] }),
      ]);
    },
  });

  const searchKnowledgeMutation = useMutation({
    mutationFn: async ({ query, cursors, append }: { query: string; cursors?: { pages?: string | null; dataSources?: string | null }; append?: boolean }) => {
      if (!workspaceId || !activeKnowledgeConnectionId) throw new Error("CONNECTION_REQUIRED");
      const { data, error } = await getSupabaseClient().functions.invoke("notion-knowledge-resources", {
        body: { workspaceId, connectionId: activeKnowledgeConnectionId, action: "search", query, cursors },
      });
      if (error || !data || data.error) throw new Error(String(data?.error ?? "RESOURCE_SEARCH_FAILED"));
      return { data: data as { items: KnowledgeResource[]; nextCursors: { pages: string | null; dataSources: string | null } }, append: Boolean(append), query };
    },
    onSuccess: async ({ data, append, query }) => {
      setSearchedKnowledge(query);
      setSearchCursors(data.nextCursors);
      setKnowledgeItems((current) => {
        const next = append ? [...current, ...data.items] : data.items;
        return [...new Map(next.map((item) => [`${item.kind}:${item.providerResourceId}`, item])).values()];
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["knowledge-containers", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-resources", workspaceId] }),
      ]);
    },
  });

  const browseKnowledgeMutation = useMutation({
    mutationFn: async ({ dataSourceId, cursor, append }: { dataSourceId: string; cursor?: string | null; append?: boolean }) => {
      if (!workspaceId || !activeKnowledgeConnectionId) throw new Error("CONNECTION_REQUIRED");
      const { data, error } = await getSupabaseClient().functions.invoke("notion-knowledge-resources", {
        body: { workspaceId, connectionId: activeKnowledgeConnectionId, action: "browse", dataSourceId, ...(cursor ? { cursor } : {}) },
      });
      if (error || !data || data.error) throw new Error(String(data?.error ?? "DATABASE_BROWSE_FAILED"));
      return { data: data as { items: KnowledgeResource[]; nextCursor: string | null }, append: Boolean(append) };
    },
    onSuccess: ({ data, append }) => {
      setBrowseCursor(data.nextCursor);
      setKnowledgeItems((current) => {
        const base = append ? current : current.filter((item) => item.kind === "data_source");
        return [...new Map([...base, ...data.items].map((item) => [`${item.kind}:${item.providerResourceId}`, item])).values()];
      });
    },
  });

  const indexKnowledgeMutation = useMutation({
    mutationFn: async () => {
      if (!workspaceId || !selectedKnowledgeResource || selectedKnowledgeResource.kind !== "page") throw new Error("PAGE_REQUIRED");
      const connectionId = selectedKnowledgeResource.connectionId ?? activeKnowledgeConnectionId;
      const connection = knowledgeConnections.find((item) => item.id === connectionId);
      if (!connection) throw new Error("CONNECTION_REQUIRED");
      if (selectedKnowledgeResource.status !== "available") {
        const { error } = await getSupabaseClient().rpc("restore_integration_resource", { p_resource_id: selectedKnowledgeResource.id });
        if (error) throw new Error("RESOURCE_REAUTHORIZATION_FAILED");
      }
      if (selectedResourceGrants.length === 0 && (knowledgeAudience === "workspace" || knowledgeAudience === "project")) {
        const projectId = knowledgeAudience === "project" ? knowledgeProjectId : null;
        if (knowledgeAudience === "project" && !projectId) throw new Error("PROJECT_REQUIRED");
        const { error } = await getSupabaseClient().rpc("grant_integration_resource_access", {
          p_resource_id: selectedKnowledgeResource.id,
          p_audience: knowledgeAudience,
          p_project_id: projectId,
        });
        if (error) throw new Error("RESOURCE_SHARE_FAILED");
      }
      const { data, error } = await getSupabaseClient().functions.invoke("notion-knowledge-ingest", {
        body: { workspaceId, resourceId: selectedKnowledgeResource.id },
      });
      if (error || !data || data.error) throw new Error(String(data?.error ?? "KNOWLEDGE_INDEX_FAILED"));
      return { resource: selectedKnowledgeResource, data: data as { status: string; chunks?: number } };
    },
    onSuccess: async ({ resource, data }) => {
      setNotice(data.status === "indexed" ? `Indexed “${resource.title}” for Knowledge and AI search.` : `Indexing started for “${resource.title}”.`);
      setSelectedKnowledgeResource((current) => current?.id === resource.id
        ? { ...current, status: "available", indexStatus: data.status === "indexed" ? "indexed" : "indexing" }
        : current);
      setKnowledgeItems((current) => current.map((item) => item.id === resource.id ? { ...item, status: "available", indexStatus: data.status === "indexed" ? "indexed" : "indexing" } : item));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["knowledge-resources", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-resource-grants"] }),
      ]);
    },
  });

  async function setUpAllNotionKnowledge() {
    const connectionId = resource.connectionId ?? activeKnowledgeConnectionId;
    const connection = knowledgeConnections.find((item) => item.id === connectionId);
    const audience = effectiveBulkKnowledgeAudience;
    if (!workspaceId || !connection || !audience || audience === "project" && !bulkKnowledgeProjectId) return;
    if (audience === "private" && connection.connection_scope !== "personal") return;

    let progress: BulkKnowledgeProgress = {
      phase: "discovering", discovered: 0, databases: 0, processed: 0, total: 0,
      ready: 0, pending: 0, failed: 0, skipped: 0, failedDatabases: [], truncated: false,
    };
    const updateProgress = (updates: Partial<BulkKnowledgeProgress>) => {
      progress = { ...progress, ...updates };
      setBulkKnowledgeProgress(progress);
    };
    setBulkKnowledgeRunning(true);
    setNotice("");
    setBulkKnowledgeProgress(progress);

    try {
      const client = getSupabaseClient();
      const discovered = await discoverAllNotionPages({
        workspaceId,
        connectionId,
        invoke: (body) => client.functions.invoke("notion-knowledge-resources", { body }),
        onProgress: (state: BulkDiscoveryProgress) => updateProgress({
          phase: "discovering", discovered: state.pageCount, databases: state.databaseCount,
        }),
      });
      const availablePages = discovered.pages.filter((page) => page.status === "available");
      const blockedByGrant = new Set<string>();
      let grantRequestFailed = false;
      updateProgress({
        phase: "authorizing", discovered: discovered.pages.length, databases: discovered.databases,
        total: availablePages.length, failedDatabases: discovered.failedDatabases, truncated: discovered.truncated,
        skipped: discovered.pages.length - availablePages.length,
      });

      if (audience === "workspace" || audience === "project") {
        for (let offset = 0; offset < availablePages.length; offset += 200) {
          const batch = availablePages.slice(offset, offset + 200);
          const { error } = await client.rpc("grant_integration_resources_access", {
            p_connection_id: connectionId,
            p_resource_ids: batch.map((page) => page.id),
            p_audience: audience,
            p_project_id: audience === "project" ? bulkKnowledgeProjectId : null,
          });
          if (error) {
            grantRequestFailed = true;
            for (const page of batch) blockedByGrant.add(page.id);
          }
        }
      }

      const processablePages = availablePages.filter((page) => !blockedByGrant.has(page.id));
      updateProgress({
        phase: "indexing", failed: blockedByGrant.size, processed: blockedByGrant.size,
        total: availablePages.length,
      });

      for (const page of processablePages) {
        updateProgress({ currentTitle: page.title });
        if (page.indexStatus === "indexing" || page.indexStatus === "queued") {
          updateProgress({ processed: progress.processed + 1, pending: progress.pending + 1 });
          continue;
        }

        const { data, error } = await client.functions.invoke("notion-knowledge-ingest", {
          body: { workspaceId, resourceId: page.id },
        });
        const result = data && typeof data === "object" ? data as { status?: string; error?: string } : null;
        if (error || result?.error) {
          updateProgress({ processed: progress.processed + 1, failed: progress.failed + 1 });
          continue;
        }
        updateProgress({
          processed: progress.processed + 1,
          ready: progress.ready + (result?.status === "indexed" ? 1 : 0),
          pending: progress.pending + (result?.status === "indexed" ? 0 : 1),
        });
      }

      const completed = progress.processed >= progress.total
        && progress.failed === 0 && discovered.failedDatabases.length === 0 && !discovered.truncated;
      updateProgress({
        phase: completed ? "complete" : "error",
        ...(grantRequestFailed ? { message: "Some page access grants failed. Check that you can share this connection's pages and that migration 20261204000400 is applied." } : {}),
      });
      const suffix = discovered.truncated ? " The page limit was reached, so this is not a complete index." : " Run setup again after adding or sharing new Notion pages.";
      setNotice(`Notion setup finished: ${progress.ready} ready for AI, ${progress.pending} already indexing, ${progress.failed} failed, ${progress.skipped} unavailable.${suffix}`);
    } catch {
      updateProgress({ phase: "error", message: "Discovery stopped before indexing. Check the Notion connection and retry." });
    } finally {
      setBulkKnowledgeRunning(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["knowledge-resources", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-containers", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-resource-grants"] }),
      ]);
    }
  }

  async function setUpNotionDatabase(resource: NotionKnowledgeResource) {
    const connectionId = activeKnowledgeConnectionId;
    const connection = knowledgeConnections.find((item) => item.id === connectionId);
    const audience = effectiveBulkKnowledgeAudience;
    const databaseTitle = resource.databaseTitle || resource.title;
    if (!workspaceId || !connection || resource.kind !== "data_source" || !audience
        || audience === "project" && !bulkKnowledgeProjectId
        || audience === "private" && connection.connection_scope !== "personal") return;

    let progress: BulkKnowledgeProgress = {
      phase: "discovering", discovered: 0, databases: 1, processed: 0, total: 0,
      ready: 0, pending: 0, failed: 0, skipped: 0, failedDatabases: [], truncated: false,
      currentTitle: databaseTitle,
    };
    const updateProgress = (updates: Partial<BulkKnowledgeProgress>) => {
      progress = { ...progress, ...updates };
      setBulkKnowledgeProgress(progress);
    };
    setBulkKnowledgeRunning(true);
    setNotice("");
    setBulkKnowledgeProgress(progress);

    try {
      const client = getSupabaseClient();
      const discovered = await discoverNotionDatabasePages({
        workspaceId,
        connectionId,
        dataSourceId: resource.providerResourceId,
        databaseTitle,
        invoke: (body) => client.functions.invoke("notion-knowledge-resources", { body }),
        onProgress: (state: BulkDiscoveryProgress) => updateProgress({
          phase: "discovering", discovered: state.pageCount, currentTitle: state.databaseTitle,
        }),
      });
      if (discovered.truncated) throw new Error("DATABASE_DISCOVERY_LIMIT_REACHED");
      const pages = discovered.pages;
      const availablePages = pages.filter((page) => page.status === "available");
      const blockedByGrant = new Set<string>();
      let grantRequestFailed = false;
      updateProgress({
        phase: "authorizing", discovered: pages.length, total: availablePages.length,
        skipped: pages.length - availablePages.length, truncated: discovered.truncated,
      });

      if (availablePages.length === 0) {
        updateProgress({ phase: "complete", currentTitle: undefined });
        setNotice(`No accessible rows were found in “${databaseTitle}”. Check that the database is shared with this Notion connection.`);
        return;
      }

      if (audience === "workspace" || audience === "project") {
        for (let offset = 0; offset < availablePages.length; offset += 200) {
          const batch = availablePages.slice(offset, offset + 200);
          const { error } = await client.rpc("grant_integration_resources_access", {
            p_connection_id: connectionId,
            p_resource_ids: batch.map((page) => page.id),
            p_audience: audience,
            p_project_id: audience === "project" ? bulkKnowledgeProjectId : null,
          });
          if (error) {
            grantRequestFailed = true;
            for (const page of batch) blockedByGrant.add(page.id);
          }
        }
      }

      const processablePages = availablePages.filter((page) => !blockedByGrant.has(page.id));
      updateProgress({ phase: "indexing", failed: blockedByGrant.size, processed: blockedByGrant.size });
      for (const page of processablePages) {
        updateProgress({ currentTitle: page.title });
        if (page.indexStatus === "indexing" || page.indexStatus === "queued") {
          updateProgress({ processed: progress.processed + 1, pending: progress.pending + 1 });
          continue;
        }

        const { data, error } = await client.functions.invoke("notion-knowledge-ingest", {
          body: { workspaceId, resourceId: page.id },
        });
        const result = data && typeof data === "object" ? data as { status?: string; error?: string } : null;
        if (error || result?.error) {
          updateProgress({ processed: progress.processed + 1, failed: progress.failed + 1 });
          continue;
        }
        updateProgress({
          processed: progress.processed + 1,
          ready: progress.ready + (result?.status === "indexed" ? 1 : 0),
          pending: progress.pending + (result?.status === "indexed" ? 0 : 1),
        });
      }

      const completed = progress.processed >= progress.total && progress.failed === 0;
      const message = grantRequestFailed ? "Some rows could not be shared. Check that you own this connection or manage the shared connection." : undefined;
      updateProgress({ phase: completed ? "complete" : "error", currentTitle: undefined, ...(message ? { message } : {}) });
      const suffix = " Re-run this setup after adding new rows to refresh the database index.";
      setNotice(`“${databaseTitle}” setup finished: ${progress.ready} rows ready for AI, ${progress.pending} indexing, ${progress.failed} failed, ${progress.skipped} unavailable.${suffix}`);
    } catch {
      updateProgress({ phase: "error", message: "Database setup stopped. Check that Notion can share this database with the connection, then retry." });
      setNotice(`“${databaseTitle}” could not be set up. Check the Notion connection and retry.`);
    } finally {
      setBulkKnowledgeRunning(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["knowledge-resources", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-containers", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-resource-grants"] }),
      ]);
    }
  }

  const revokeKnowledgeAccessMutation = useMutation({
    mutationFn: async ({ resourceId, projectId, audience }: {
      resourceId: string;
      projectId: string | null;
      audience: KnowledgeGrant["audience"] | null;
    }) => {
      const { error } = await getSupabaseClient().rpc("revoke_integration_resource_access", {
        p_resource_id: resourceId,
        p_project_id: projectId,
        p_audience: audience,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setNotice("Shared access was revoked. Indexed content with no remaining audience was deleted.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["knowledge-resources", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-resource-grants"] }),
      ]);
    },
  });

  const removeKnowledgeResourceMutation = useMutation({
    mutationFn: async (resourceId: string) => {
      const { error } = await getSupabaseClient().rpc("revoke_integration_resource", {
        p_resource_id: resourceId,
        p_status: "revoked",
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setNotice("The source was revoked and its indexed content was deleted.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["knowledge-resources", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-resource-grants"] }),
      ]);
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: async (connectionId: string) => {
      const { data, error } = await getSupabaseClient().functions.invoke("notion-disconnect", { body: { workspaceId, connectionId } });
      if (error || !data || data.error) throw new Error("NOTION_DISCONNECT_FAILED");
      return data as { remoteRevoked: boolean };
    },
    onSuccess: async (data) => {
      setNotice(data.remoteRevoked
        ? "Notion was disconnected and remote authorization was revoked. Imported tasks are preserved and hidden until you reconnect."
        : "Notion was disconnected locally. Remote authorization could not be confirmed; imported tasks are preserved and hidden until you reconnect.");
      setSelectedConnectionId("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["integration-connections", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["project-integrations", workspaceId] }),
      ]);
    },
  });

  const saveMappingMutation = useMutation({
    mutationFn: async () => {
      if (!workspaceId || !effectiveProjectId || !selectedConnectionId || !selectedSourceId || !fieldMapping.title) throw new Error("INVALID_MAPPING");
      const { data, error } = await getSupabaseClient().functions.invoke("notion-map-source", {
        body: { workspaceId, projectId: effectiveProjectId, connectionId: selectedConnectionId, dataSourceId: selectedSourceId, fieldMapping },
      });
      if (error || !data || data.error || !data.projectIntegrationId) {
        const code = await getFunctionErrorCode(error, data);
        throw new Error(code ?? "MAPPING_SAVE_FAILED");
      }
      return data.projectIntegrationId as string;
    },
    onSuccess: async () => {
      setNotice("Project task mapping saved. You can run a manual synchronization below.");
      await queryClient.invalidateQueries({ queryKey: ["project-integrations", workspaceId] });
    },
  });

  const syncMutation = useMutation({
    mutationFn: async ({ projectIntegrationId, projectId }: { projectIntegrationId: string; projectId: string }) => {
      const { data, error } = await getSupabaseClient().functions.invoke("notion-sync", {
        body: { workspaceId, projectId, projectIntegrationId },
      });
      if (error || !data || data.error) {
        const code = await getFunctionErrorCode(error, data);
        throw new Error(code ?? "SYNC_FAILED");
      }
      return { projectIntegrationId, data };
    },
    onSuccess: async ({ projectIntegrationId, data }) => {
      const writeback = data.writeback as { attempted?: number; written?: number; failed?: number; uncertain?: number; reconciliationRequired?: number; reviewItems?: CreateReviewItem[] } | undefined;
      setSyncMessage((current) => ({
        ...current,
        [projectIntegrationId]: `Imported ${data.imported ?? 0}, updated ${data.updated ?? 0}, conflicts ${data.conflicts ?? 0}. Write-back: ${writeback?.written ?? 0}/${writeback?.attempted ?? 0}; ${writeback?.failed ?? 0} failed, ${writeback?.uncertain ?? 0} uncertain, ${writeback?.reconciliationRequired ?? 0} need marker review. Uncertain page creation is not retried automatically.`,
      }));
      setCreateReviewItems((current) => ({ ...current, [projectIntegrationId]: writeback?.reviewItems ?? [] }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["project-integrations", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["project-tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["my-tasks"] }),
      ]);
    },
    onError: (error, variables) => {
      setCreateReviewItems((current) => ({ ...current, [variables.projectIntegrationId]: [] }));
      setSyncMessage((current) => ({
        ...current,
        [variables.projectIntegrationId]: syncErrorMessage(error.message),
      }));
    },
  });

  const retryCreateMutation = useMutation({
    mutationFn: async ({ operationId, projectIntegrationId, projectId }: { operationId: string; projectIntegrationId: string; projectId: string }) => {
      const { data, error } = await getSupabaseClient().functions.invoke("notion-retry-create", {
        body: { workspaceId, projectId, projectIntegrationId, operationId, confirmNoMatchingPage: true },
      });
      if (error || !data || data.error) throw new Error(data?.error ? String(data.error) : "CREATE_REVIEW_FAILED");
      return { projectIntegrationId, projectId, message: String(data.message ?? "Create operation queued for review.") };
    },
    onSuccess: ({ projectIntegrationId, projectId, message }) => {
      setSyncMessage((current) => ({ ...current, [projectIntegrationId]: message }));
      syncMutation.mutate({ projectIntegrationId, projectId });
    },
    onError: (error, variables) => setSyncMessage((current) => ({
      ...current,
      [variables.projectIntegrationId]: `Create review could not continue: ${error.message.replaceAll("_", " ").toLocaleLowerCase()}. Check the Notion marker property.`,
    })),
  });

  const resolveConflictMutation = useMutation({
    mutationFn: async ({ task, resolution }: { task: ConflictTask; resolution: "keep_local" | "take_notion" }) => {
      const { data, error } = await getSupabaseClient().functions.invoke("notion-resolve-conflict", {
        body: { workspaceId, projectId: task.project_id, taskId: task.id, resolution },
      });
      if (error || !data || data.error) throw new Error(data?.error ? String(data.error) : "CONFLICT_RESOLUTION_FAILED");
      return { task, resolution };
    },
    onSuccess: async ({ task, resolution }) => {
      setNotice(resolution === "keep_local" ? "Local task values were kept and queued for Notion write-back." : "The current Notion values were applied to the local task.");
      setSyncMessage((current) => ({ ...current, [task.project_integration_id]: "Conflict resolved." }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["notion-conflicts", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["project-integrations", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["project-tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["my-tasks"] }),
      ]);
    },
    onError: (error, variables) => setSyncMessage((current) => ({
      ...current,
      [variables.task.project_integration_id]: `Conflict resolution failed: ${error.message.replaceAll("_", " ").toLocaleLowerCase()}. Refresh the Notion page and try again.`,
    })),
  });

  const sources = sourcesQuery.data ?? [];
  const selectedSourceValue = sources.find((source) => source.id === selectedSourceId);
  const propertyChoices = useMemo(() => {
    const choices = new Map<FieldName, NotionProperty[]>();
    for (const field of mappingFields) {
      choices.set(field.key, (selectedSourceValue?.properties ?? []).filter((property) => field.types.includes(property.type)));
    }
    return choices;
  }, [selectedSourceValue]);
  const projectName = (projectId: string) => projects.find((project) => project.id === projectId)?.name ?? "Project";

  function chooseSource(value: string) {
    saveMappingMutation.reset();
    setSelectedSourceId(value);
    setFieldMapping({});
    setNotice("");
  }

  async function reloadSourceProperties() {
    saveMappingMutation.reset();
    const result = await sourcesQuery.refetch();
    if (result.isError || !result.data) {
      setNotice("Notion properties could not be reloaded. Check the connection and try again.");
      return;
    }

    const refreshedSource = result.data.find((source) => source.id === selectedSourceId);
    if (!refreshedSource) {
      setSelectedSourceId("");
      setFieldMapping({});
      setNotice("The selected Notion data source is no longer available. Choose a data source again.");
      return;
    }

    const refreshedMapping: Partial<Record<FieldName, string>> = {};
    const usedPropertyIds = new Set<string>();
    for (const field of mappingFields) {
      const propertyId = fieldMapping[field.key];
      const property = refreshedSource.properties.find((item) => item.id === propertyId);
      if (propertyId && property && field.types.includes(property.type) && !usedPropertyIds.has(propertyId)) {
        refreshedMapping[field.key] = propertyId;
        usedPropertyIds.add(propertyId);
      }
    }
    setFieldMapping(refreshedMapping);
    setNotice("Notion properties reloaded. Review the selected properties and save the mapping again.");
  }

  const saveMappingErrorCode = saveMappingMutation.error instanceof Error
    ? saveMappingMutation.error.message
    : "MAPPING_SAVE_FAILED";
  const saveMappingErrorText = mappingSaveErrorMessage(saveMappingErrorCode);
  const knowledgeResources = knowledgeResourcesQuery.data ?? [];
  const readyKnowledgeCount = knowledgeResources.filter((resource) => resource.index_status === "indexed").length;
  const needsIndexKnowledgeCount = knowledgeResources.filter((resource) => resource.index_status !== "indexed").length;
  const knowledgeResourceGroups = new Map<string, typeof knowledgeResources>();
  for (const resource of knowledgeResources) {
    const groupName = knowledgeDatabaseTitle(resource) ?? "Pages outside Notion databases";
    const group = knowledgeResourceGroups.get(groupName) ?? [];
    group.push(resource);
    knowledgeResourceGroups.set(groupName, group);
  }

  function renderKnowledgeResource(resource: (typeof knowledgeResources)[number]) {
    const grants = (knowledgeGrantsQuery.data ?? []).filter((grant) => grant.resource_id === resource.id);
    const connection = connectionsQuery.data?.find((item) => item.id === resource.connection_id);
    const canManageResource = connection ? isConnectionManager(connection) : false;
    const resourceIsIndexing = resource.index_status === "indexing" || resource.index_status === "queued";
    const setupResource: KnowledgeResource = {
      id: resource.id,
      connectionId: resource.connection_id,
      providerResourceId: resource.provider_resource_id,
      kind: "page",
      title: resource.display_name,
      databaseTitle: knowledgeDatabaseTitle(resource),
      url: resource.canonical_url,
      status: resource.status,
      indexStatus: resource.index_status,
      lastIndexedAt: resource.last_indexed_at,
    };
    return <article className="flex flex-wrap items-center justify-between gap-4 py-4" key={resource.id}>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-white">{resource.display_name}</p>
        <p className="mt-1 text-xs text-[#8190a9]">{resource.index_status === "indexed" ? "Ready for AI" : resourceIsIndexing ? "Indexing page…" : "Not indexed — AI cannot search this page yet"}{resource.last_indexed_at ? ` · Updated ${new Date(resource.last_indexed_at).toLocaleString()}` : ""}{resource.safe_index_error_code ? ` · ${resource.safe_index_error_code.replaceAll("_", " ")}` : ""}</p>
        <p className="mt-1 text-xs text-[#9aaac5]">{canManageResource ? grants.length ? grants.map((grant) => grant.audience === "workspace" ? "Workspace" : projectName(grant.project_id!)).join(" · ") : "Private to connection owner" : "Authorized for your account"}</p>
        {resource.canonical_url && <a className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#b9adff] hover:underline" href={resource.canonical_url} rel="noreferrer" target="_blank">Open in Notion <ArrowUpRight size={12} /></a>}
        {canManageResource && grants.length > 0 && <div className="mt-2 flex flex-wrap gap-2">
          {grants.map((grant) => <button className="rounded-lg border border-[#4b3644] px-2.5 py-1.5 text-[10px] font-semibold text-[#f1c1cc] hover:bg-[#321e2a] disabled:opacity-50" disabled={revokeKnowledgeAccessMutation.isPending} key={`${grant.audience}:${grant.project_id ?? "workspace"}`} onClick={() => revokeKnowledgeAccessMutation.mutate({ resourceId: resource.id, projectId: grant.project_id, audience: grant.audience })} type="button">Revoke {grant.audience === "workspace" ? "workspace access" : `${projectName(grant.project_id!)} access`}</button>)}
        </div>}
      </div>
      {canManageResource && <div className="flex flex-wrap gap-2">
        <button className={buttonClass} disabled={resourceIsIndexing || !knowledgeConnections.some((item) => item.id === resource.connection_id)} onClick={() => selectKnowledgeResource(setupResource)} type="button">{resourceIsIndexing ? "Indexing…" : resource.index_status === "indexed" ? "Refresh AI index" : grants.length ? "Finish indexing" : "Set up for AI"}</button>
        <button className="rounded-lg border border-[#4b3644] px-3 py-2 text-xs font-semibold text-[#f1c1cc] hover:bg-[#321e2a] disabled:opacity-50" disabled={revokeKnowledgeAccessMutation.isPending || grants.length === 0} onClick={() => revokeKnowledgeAccessMutation.mutate({ resourceId: resource.id, projectId: null, audience: null })} type="button">Revoke all shares</button>
        <button className="rounded-lg border border-[#4b3644] px-3 py-2 text-xs font-semibold text-[#f1c1cc] hover:bg-[#321e2a] disabled:opacity-50" disabled={removeKnowledgeResourceMutation.isPending || resource.status !== "available"} onClick={() => removeKnowledgeResourceMutation.mutate(resource.id)} type="button">Remove source</button>
      </div>}
    </article>;
  }

  return (
    <div className="mx-auto max-w-5xl">
      <section className="mb-7">
        <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Connected workspace</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">Integrations</h1>
        <p className="mt-2 text-sm leading-6 text-[#8f9eb8]">Connect Notion, Google Calendar, and Gmail, or import an authorized WhatsApp chat. Choose who can use each source in {workspace?.name ?? "this workspace"}.</p>
      </section>
      {notice && <p className="mb-5 rounded-lg border border-[#294f48] bg-[#142b2a] px-4 py-3 text-sm text-[#a6e4d1]" role="status">{notice}</p>}


      <section className={`${panelClass} mb-6`}>
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#27344a] px-5 py-4">
          <div className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-lg bg-[#29264c] text-[#aba2ff]"><Plug size={17} /></span><div><h2 className="text-sm font-bold text-[#eff4ff]">Connections</h2><p className="mt-1 text-xs text-[#8190a9]">Personal connections stay private until you choose an audience for a resource.</p></div></div>
          {canConnect && <button className={buttonClass} disabled={connectMutation.isPending || !workspaceId} onClick={() => { setNotice(""); connectMutation.mutate(); }} type="button"><ArrowUpRight size={15} />{connectMutation.isPending ? "Starting…" : "Connect Notion"}</button>}
        </header>
        <div className="p-5">

          {connectionsQuery.isLoading && <p className="text-sm text-[#8c9ab2]" role="status">Loading connections…</p>}
          {connectionsQuery.isError && <p className="text-sm text-[#ffb9c6]" role="alert">Connections couldn't load. <button className="font-bold underline" onClick={() => void connectionsQuery.refetch()} type="button">Retry</button></p>}
          {connectMutation.isError && <p className="mt-3 text-sm text-[#ffb9c6]" role="alert">Notion authorization could not start. Check the integration configuration and try again.</p>}
          {disconnectMutation.isError && <p className="mt-3 text-sm text-[#ffb9c6]" role="alert">The Notion connection could not be removed.</p>}
          {!connectionsQuery.isLoading && !connectionsQuery.isError && (connectionsQuery.data?.length ?? 0) === 0 && <div className="rounded-lg border border-dashed border-[#34435d] py-10 text-center"><Plug className="mx-auto text-[#8e80e9]" size={23} /><p className="mt-3 text-sm font-semibold text-white">No integrations connected</p><p className="mt-1 text-xs text-[#8c9ab2]">Connect a Notion workspace to browse pages and databases.</p></div>}
          {connectionsQuery.data?.map((connection) => (
            <article className="flex flex-wrap items-center justify-between gap-4 border-b border-[#263246] py-4 last:border-0" key={connection.id}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold capitalize text-white">{connection.provider}</p>{connection.account_name && <p className="truncate text-sm text-[#b9c5d8]">{connection.account_name}</p>}<span className={`rounded-full px-2.5 py-1 text-[10px] font-bold capitalize ${connection.status === "connected" ? "bg-[#183c37] text-[#8bd8c7]" : connection.status === "error" ? "bg-[#482834] text-[#ffb9c6]" : "bg-[#303846] text-[#abb5c6]"}`}>{connection.status}</span><span className="rounded-full bg-[#202a42] px-2.5 py-1 text-[10px] font-bold capitalize text-[#bcc8df]">{connection.connection_scope}</span></div>
                <p className="mt-1 text-xs text-[#8190a9]">{connection.connection_scope === "personal" ? connection.owner_user_id === user?.id ? "Connected by you" : "Personal connection" : "Shared with this workspace"}{connection.last_sync_at ? ` · Last sync ${new Date(connection.last_sync_at).toLocaleString()}` : ""}{connection.safe_error_code ? ` · ${connection.safe_error_code.replaceAll("_", " ")}` : ""}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">{connection.owner_user_id === user?.id && <select aria-label="Connection scope" className="rounded-lg border border-[#35445c] bg-[#0d1523] px-2.5 py-2 text-xs text-[#d6def0]" disabled={scopeMutation.isPending} value={connection.connection_scope} onChange={(event) => scopeMutation.mutate({ connectionId: connection.id, scope: event.target.value as "personal" | "shared" })}><option value="personal">Personal connection</option>{(role === "owner" || role === "admin") && <option value="shared">Shared connection</option>}</select>}{connection.provider === "notion" && connection.status !== "disconnected" && isConnectionManager(connection) && <button className="inline-flex items-center gap-2 rounded-lg border border-[#4b3644] px-3 py-2 text-xs font-semibold text-[#f1c1cc] hover:bg-[#321e2a] disabled:opacity-50" disabled={disconnectMutation.isPending} onClick={() => disconnectMutation.mutate(connection.id)} type="button"><Unplug size={14} />Disconnect</button>}</div>
            </article>
          ))}
        </div>
      </section>

      <GoogleCalendarPanel />
      <GoogleGmailPanel />
      <WhatsAppImportPanel />

      <section className={`${panelClass} mb-6`} id="knowledge-setup">
        <header className="border-b border-[#27344a] px-5 py-4"><div className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-lg bg-[#183c37] text-[#8bd8c7]"><BookOpen size={17} /></span><div><h2 className="text-sm font-bold text-[#eff4ff]">Make Notion pages searchable by AI</h2><p className="mt-1 text-xs text-[#8190a9]">Find a page → choose its audience → save and index it. Connecting Notion alone does not make its pages searchable.</p></div></div></header>
        <div className="space-y-5 p-5">
          {knowledgeConnections.length > 0 ? <>
            <label className="block max-w-xl text-xs font-semibold text-[#b7c5d8]">Notion connection<select aria-label="Knowledge Notion connection" className={selectClass} disabled={bulkKnowledgeRunning} value={activeKnowledgeConnectionId} onChange={(event) => { const nextConnection = knowledgeConnections.find((item) => item.id === event.target.value); setKnowledgeConnectionId(event.target.value); setBulkKnowledgeAudience(nextConnection?.connection_scope === "personal" ? "private" : ""); setBulkKnowledgeProjectId(""); setBulkKnowledgeProgress(null); setKnowledgeItems([]); setSelectedKnowledgeResource(null); setBrowsingDataSource(null); }}><option value="">Choose a connection</option>{knowledgeConnections.map((connection) => <option key={connection.id} value={connection.id}>{connection.account_name || "Notion workspace"} · {connection.connection_scope}</option>)}</select></label>
            <div className="rounded-xl border border-[#35445c] bg-[#0f1726] p-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="max-w-2xl">
                  <h3 className="text-sm font-bold text-white">Set up all accessible Notion pages</h3>
                  <p className="mt-1 text-xs leading-5 text-[#9aaac5]">ProjectOS will find every page this connection can read, including pages in databases, then index readable page content and blocks. This is read-only: it does not enable task sync or changes in Notion. Keep this page open while setup runs.</p>
                </div>
                <button className={buttonClass} disabled={bulkKnowledgeRunning || !activeKnowledgeConnectionId || !effectiveBulkKnowledgeAudience || effectiveBulkKnowledgeAudience === "project" && !bulkKnowledgeProjectId} onClick={() => void setUpAllNotionKnowledge()} type="button"><BookOpen size={15} />{bulkKnowledgeRunning ? "Setting up pages…" : "Set up all pages for AI"}</button>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-semibold text-[#b7c5d8]">Who can ask about these pages?<select aria-label="Bulk knowledge audience" className={selectClass} disabled={bulkKnowledgeRunning} value={effectiveBulkKnowledgeAudience} onChange={(event) => setBulkKnowledgeAudience(event.target.value as typeof bulkKnowledgeAudience)}><option value="">Choose an audience</option>{activeKnowledgeConnection?.connection_scope === "personal" && <option value="private">Only me</option>}<option value="workspace">Everyone in {workspace?.name ?? "this workspace"}</option><option value="project">A project</option></select></label>
                {effectiveBulkKnowledgeAudience === "project" && <label className="text-xs font-semibold text-[#b7c5d8]">Project<select aria-label="Bulk knowledge project" className={selectClass} disabled={bulkKnowledgeRunning} value={bulkKnowledgeProjectId} onChange={(event) => setBulkKnowledgeProjectId(event.target.value)}><option value="">Choose a project</option>{projects.filter((project) => project.status === "active").map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>}
              </div>
              <p className="mt-3 text-[11px] leading-5 text-[#8190a9]">This applies to pages shared with the selected Notion connection. Existing audience grants are preserved. Pages added or shared later need another setup run; this is not a Notion-wide write permission.</p>
              {effectiveBulkKnowledgeAudience === "private" && <p className="mt-2 text-xs text-[#e6dba5]">“Only me” keeps newly set-up pages private. Any workspace or project shares already granted stay in place until you revoke them below.</p>}
              {(effectiveBulkKnowledgeAudience === "workspace" || effectiveBulkKnowledgeAudience === "project") && <p className="mt-2 text-xs text-[#e6dba5]">{effectiveBulkKnowledgeAudience === "workspace" ? "All current workspace members" : "Members of the selected project"} will be able to ask about each page. You can still revoke access page by page below.</p>}
              {bulkKnowledgeProgress && <div aria-live="polite" className="mt-4 rounded-lg border border-[#2b3950] bg-[#121a29] p-3" role="status">
                <p className="text-xs font-semibold text-[#dce4f5]">{bulkKnowledgeProgress.phase === "discovering" ? "Finding accessible pages…" : bulkKnowledgeProgress.phase === "authorizing" ? "Applying page access…" : bulkKnowledgeProgress.phase === "indexing" ? `Indexing pages: ${bulkKnowledgeProgress.processed} of ${bulkKnowledgeProgress.total}` : bulkKnowledgeProgress.phase === "complete" ? "Bulk setup complete" : "Bulk setup needs attention"}</p>
                <p className="mt-1 text-xs text-[#9aaac5]">{bulkKnowledgeProgress.discovered} pages found across {bulkKnowledgeProgress.databases} databases · {bulkKnowledgeProgress.ready} ready · {bulkKnowledgeProgress.pending} already indexing · {bulkKnowledgeProgress.failed} failed</p>
                {bulkKnowledgeProgress.currentTitle && bulkKnowledgeProgress.phase === "indexing" && <p className="mt-1 truncate text-xs text-[#8190a9]">Current page: {bulkKnowledgeProgress.currentTitle}</p>}
                {bulkKnowledgeProgress.message && <p className="mt-2 text-xs text-[#ffb9c6]">{bulkKnowledgeProgress.message}</p>}
                {bulkKnowledgeProgress.failedDatabases.length > 0 && <p className="mt-2 text-xs text-[#e6dba5]">Could not list every row in: {bulkKnowledgeProgress.failedDatabases.slice(0, 5).join(", ")}{bulkKnowledgeProgress.failedDatabases.length > 5 ? ` and ${bulkKnowledgeProgress.failedDatabases.length - 5} more` : ""}.</p>}
                {bulkKnowledgeProgress.truncated && <p className="mt-2 text-xs text-[#e6dba5]">The 10,000-page safety limit was reached. Remaining pages were not included in this run.</p>}
              </div>}
            </div>
            <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); setSelectedKnowledgeResource(null); setBrowsingDataSource(null); setKnowledgeItems([]); setSearchCursors({}); searchKnowledgeMutation.mutate({ query: knowledgeSearch.trim() }); }}><label className="sr-only" htmlFor="knowledge-search">Find Notion pages and databases by name</label><input className="min-w-0 flex-1 rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-sm text-[#e6edfc] placeholder:text-[#6f7d94] disabled:opacity-60" disabled={bulkKnowledgeRunning} id="knowledge-search" maxLength={200} onChange={(event) => setKnowledgeSearch(event.target.value)} placeholder="Find a Notion page or database by name" value={knowledgeSearch} /><button className={buttonClass} disabled={bulkKnowledgeRunning || !activeKnowledgeConnectionId || searchKnowledgeMutation.isPending} type="submit">{searchKnowledgeMutation.isPending ? <LoaderCircle className="animate-spin" size={15} /> : <BookOpen size={15} />}{searchKnowledgeMutation.isPending ? "Searching…" : "Find resources"}</button></form>
            <p className="text-xs leading-5 text-[#8190a9]">Use <strong className="text-[#c1cce0">Set up database for AI</strong> to index every accessible row and readable field using the audience selected above. This is read-only; it does not enable Notion write-back. Selecting a page alone indexes only that page. Re-run database setup after rows change. After indexing, use <button className="font-semibold text-[#c1b7ff] underline" onClick={() => navigate("/knowledge")} type="button">Knowledge</button> to search, or <button className="font-semibold text-[#c1b7ff] underline" onClick={() => navigate("/assistant")} type="button">AI Assistant</button> to ask a question.</p>
            {searchedKnowledge !== "" && <p className="text-xs text-[#8190a9]">Showing Notion name matches for “{searchedKnowledge}”. Notion search returns matches, not a full workspace inventory.</p>}
            {(searchKnowledgeMutation.isError || browseKnowledgeMutation.isError) && <p className="text-sm text-[#ffb9c6]" role="alert">Resource discovery failed. Confirm the page or database is shared with this connection and retry.</p>}
            {knowledgeItems.length > 0 && <div className="divide-y divide-[#263246] rounded-lg border border-[#2c3a53] px-4">{knowledgeItems.map((item) => <article className="flex flex-wrap items-center justify-between gap-3 py-3" key={`${item.kind}:${item.providerResourceId}`}><div className="min-w-0"><p className="truncate text-sm font-semibold text-white">{item.title}</p><p className="mt-1 text-xs capitalize text-[#8190a9]">{item.kind === "data_source" ? `Database · ${item.databaseTitle ?? "Notion database"}` : `Page · ${item.indexStatus.replaceAll("_", " ")}`}</p></div>{item.kind === "data_source" ? <div className="flex flex-wrap gap-2"><button className={buttonClass} disabled={bulkKnowledgeRunning || !effectiveBulkKnowledgeAudience || effectiveBulkKnowledgeAudience === "project" && !bulkKnowledgeProjectId} onClick={() => void setUpNotionDatabase(item)} type="button">{bulkKnowledgeRunning ? "Setting up…" : "Set up database for AI"}</button><button className="rounded-lg border border-[#35445c] px-3 py-2 text-xs font-semibold text-[#d6def0] hover:bg-[#202c41] disabled:opacity-50" disabled={browseKnowledgeMutation.isPending || bulkKnowledgeRunning} onClick={() => { setBrowsingDataSource({ id: item.providerResourceId, title: item.title }); setSelectedKnowledgeResource(null); setBrowseCursor(null); browseKnowledgeMutation.mutate({ dataSourceId: item.providerResourceId }); }} type="button">Browse pages</button></div> : <button className="rounded-lg border border-[#35445c] px-3 py-2 text-xs font-semibold text-[#d6def0] hover:bg-[#202c41]" onClick={() => selectKnowledgeResource(item)} type="button">Select page</button>}</article>)}</div>}
            {(searchCursors.pages || searchCursors.dataSources) && !browsingDataSource && <button className="text-xs font-bold text-[#b9adff] underline disabled:opacity-50" disabled={searchKnowledgeMutation.isPending} onClick={() => searchKnowledgeMutation.mutate({ query: searchedKnowledge, cursors: searchCursors, append: true })} type="button">Load more matching resources</button>}
            {browsingDataSource && <div className="rounded-lg border border-[#34435d] bg-[#0f1726] p-4"><div className="mb-2 flex items-center justify-between gap-3"><p className="text-xs font-bold text-[#dce4f5]">Pages in {browsingDataSource.title}</p><button className="text-xs text-[#b9adff] underline" onClick={() => setBrowsingDataSource(null)} type="button">Back to search results</button></div>{browseCursor && <button className="text-xs font-bold text-[#b9adff] underline disabled:opacity-50" disabled={browseKnowledgeMutation.isPending} onClick={() => browseKnowledgeMutation.mutate({ dataSourceId: browsingDataSource.id, cursor: browseCursor, append: true })} type="button">Load more database pages</button>}</div>}
            {selectedKnowledgeResource && <div className="scroll-mt-6 rounded-xl border border-[#544b8b] bg-[#1e1d39] p-4" id="knowledge-selection"><p className="text-sm font-bold text-white">Make “{selectedKnowledgeResource.title}” available to AI</p><p className="mt-1 text-xs leading-5 text-[#b8b4d7]">The AI searches indexed page content and cites the Notion source. This does not enable Notion write-back or task synchronization.</p>{selectedKnowledgeResource.databaseTitle && <p className="mt-2 text-xs text-[#d5d0ee]">In Notion database: {selectedKnowledgeResource.databaseTitle}</p>}{selectedResourceGrants.length > 0 ? <div className="mt-3 rounded-lg border border-[#403d66] bg-[#242344] px-3 py-2.5"><p className="text-xs font-semibold text-[#dedaff]">Current AI access</p><p className="mt-1 text-xs text-[#b8b4d7]">{selectedResourceGrants.map((grant) => grant.audience === "workspace" ? "Everyone in this workspace" : projectName(grant.project_id!)).join(" · ")}</p><p className="mt-1 text-[11px] text-[#aaa6c6]">Re-indexing keeps these access settings.</p></div> : <><label className="mt-3 block max-w-md text-xs font-semibold text-[#d5d0ee]">Who can use this page?<select aria-label="Knowledge audience" className={selectClass} value={knowledgeAudience} onChange={(event) => setKnowledgeAudience(event.target.value as typeof knowledgeAudience)}><option value="">Choose an audience</option>{knowledgeConnections.find((connection) => connection.id === (selectedKnowledgeResource.connectionId ?? activeKnowledgeConnectionId))?.connection_scope === "personal" && <option value="private">Only me</option>}<option value="workspace">Everyone in {workspace?.name ?? "this workspace"}</option><option value="project">A project</option></select></label>{knowledgeAudience === "project" && <label className="mt-3 block max-w-md text-xs font-semibold text-[#d5cfff]">Project<select aria-label="Knowledge project" className={selectClass} value={knowledgeProjectId} onChange={(event) => setKnowledgeProjectId(event.target.value)}><option value="">Choose a project</option>{projects.filter((project) => project.status === "active").map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>}{knowledgeAudience === "workspace" && <p className="mt-3 text-xs leading-5 text-[#e6dba5]">All current workspace members can ask the AI about this page. You can revoke access below.</p>}</>}{indexKnowledgeMutation.isError && <p className="mt-3 text-xs text-[#ffb9c6]" role="alert">The page could not be shared or indexed. Confirm access and try again.</p>}<div className="mt-4 flex flex-wrap gap-2"><button className={buttonClass} disabled={!knowledgeAudience || knowledgeAudience === "project" && !knowledgeProjectId || indexKnowledgeMutation.isPending} onClick={() => indexKnowledgeMutation.mutate()} type="button">{indexKnowledgeMutation.isPending ? <LoaderCircle className="animate-spin" size={15} /> : <BookOpen size={15} />}{indexKnowledgeMutation.isPending ? "Indexing…" : selectedKnowledgeResource.indexStatus === "indexed" ? "Update index and save access" : "Save access and index page"}</button><button className="rounded-lg border border-[#35445c] px-3 py-2 text-xs font-semibold text-[#c5d0e3]" onClick={() => setSelectedKnowledgeResource(null)} type="button">Cancel</button></div></div>}
          </> : <div className="rounded-lg border border-dashed border-[#34435d] p-5 text-sm text-[#8c9ab2]">Connect a personal Notion account to browse its pages. Shared connections are managed by workspace admins.</div>}
        </div>
      </section>

      <section className={`${panelClass} mb-6`}>
        <header className="border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Notion pages by database</h2><p className="mt-1 text-xs text-[#8190a9]">Expand a database to see its pages. Only pages marked “Ready for AI” appear in AI answers; indexing a page lets you choose its audience.</p></header>
        <div className="divide-y divide-[#263246] px-5">
          {!knowledgeResourcesQuery.isLoading && !knowledgeResourcesQuery.isError && knowledgeResources.length > 0 && <p className="py-3 text-xs font-semibold text-[#b8c5dc]">{readyKnowledgeCount} ready for AI · {needsIndexKnowledgeCount} need setup</p>}
          {knowledgeResourcesQuery.isLoading && <p className="py-4 text-sm text-[#8c9ab2]" role="status">Loading knowledge sources…</p>}
          {knowledgeResourcesQuery.isError && <p className="py-4 text-sm text-[#ffb9c6]" role="alert">Knowledge status could not load.</p>}
          {[...knowledgeResourceGroups.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([groupName, resources]) => {
            const groupReadyCount = resources.filter((resource) => resource.index_status === "indexed").length;
            const groupSetupCount = resources.filter((resource) => resource.index_status !== "indexed" && resource.index_status !== "indexing" && resource.index_status !== "queued").length;
            const groupIndexingCount = resources.length - groupReadyCount - groupSetupCount;
            const groupConnectionIds = new Set(resources.map((resource) => resource.connection_id));
            const groupContainerIds = new Set(resources.map((resource) => resource.container_resource_id).filter((id): id is string => Boolean(id)));
            const groupConnectionId = groupConnectionIds.size === 1 ? [...groupConnectionIds][0] : null;
            const groupContainerId = groupContainerIds.size === 1 ? [...groupContainerIds][0] : null;
            const groupSource = groupConnectionId && groupContainerId
              ? (knowledgeContainersQuery.data ?? []).find((source) =>
                source.connection_id === groupConnectionId && source.provider_resource_id === groupContainerId)
              : undefined;
            const groupSetupResource: KnowledgeResource | null = groupSource
              && groupConnectionId === activeKnowledgeConnectionId
              && knowledgeConnections.some((connection) => connection.id === groupConnectionId)
              ? {
                id: groupSource.provider_resource_id,
                connectionId: groupConnectionId,
                providerResourceId: groupSource.provider_resource_id,
                kind: "data_source",
                title: groupName,
                databaseTitle: groupName,
                url: null,
                status: "available",
                indexStatus: groupReadyCount === resources.length ? "indexed" : "not_indexed",
                lastIndexedAt: null,
              }
              : null;
            return <details className="border-b border-[#263246] last:border-0" key={groupName}>
              <summary className="group flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 py-4 [&::-webkit-details-marker]:hidden">
                <div className="flex min-w-0 items-center gap-3"><ChevronDown className="shrink-0 text-[#a99fff] transition group-open:rotate-180" size={16} /><div className="min-w-0"><p className="truncate text-sm font-semibold text-white">{groupName}</p><p className="mt-1 text-xs text-[#8190a9]">{resources.length} {resources.length === 1 ? "page" : "pages"}</p></div></div>
                <p className="text-xs text-[#9aaac5]">{groupReadyCount} ready{groupSetupCount ? ` · ${groupSetupCount} need setup` : ""}{groupIndexingCount ? ` · ${groupIndexingCount} indexing` : ""}</p>
              </summary>
              {groupSetupResource && <div className="flex justify-end pb-3"><button className={buttonClass} disabled={bulkKnowledgeRunning || !effectiveBulkKnowledgeAudience || effectiveBulkKnowledgeAudience === "project" && !bulkKnowledgeProjectId} onClick={() => void setUpNotionDatabase(groupSetupResource)} type="button">{bulkKnowledgeRunning ? "Setting up…" : "Set up database for AI"}</button></div>}
              <div className="divide-y divide-[#263246] pl-4 sm:pl-7">{resources.map(renderKnowledgeResource)}</div>
            </details>;
          })}
          {!knowledgeResourcesQuery.isLoading && (knowledgeResourcesQuery.data?.length ?? 0) === 0 && <p className="py-8 text-center text-sm text-[#8c9ab2]">Search or browse Notion to discover pages. They will be grouped here by database.</p>}
          {(revokeKnowledgeAccessMutation.isError || removeKnowledgeResourceMutation.isError) && <p className="py-3 text-sm text-[#ffb9c6]" role="alert">Access could not be changed. Refresh and try again.</p>}
        </div>
      </section>

      {canManage && <details className={`${panelClass} mb-6`}>
        <summary className="cursor-pointer px-5 py-4 text-sm font-bold text-[#eff4ff]">Advanced task synchronization (optional)</summary>
        <div className="border-t border-[#27344a] p-5">
        <p className="mb-4 text-xs leading-5 text-[#8190a9]">Task mapping is optional and separate from Knowledge sharing. It synchronizes selected Notion database rows with project tasks.</p>
      {canManage && <section className={`${panelClass} mb-6`}>
        <header className="border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Map a project task source</h2><p className="mt-1 text-xs leading-5 text-[#8190a9]">Choose properties by Notion property identity. Unsupported values will stop a sync before local records change.</p></header>
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <label className="block text-xs font-semibold text-[#b7c5d8]">Project<select aria-label="Project" className={selectClass} disabled={sourcesQuery.isFetching} value={effectiveProjectId} onChange={(event) => { saveMappingMutation.reset(); setSelectedProjectId(event.target.value); setSelectedSourceId(""); setFieldMapping({}); }}><option value="">Choose a project</option>{activeProjects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
          <label className="block text-xs font-semibold text-[#b7c5d8]">Notion connection<select aria-label="Notion connection" className={selectClass} disabled={sourcesQuery.isFetching} value={selectedConnectionId} onChange={(event) => { saveMappingMutation.reset(); setSelectedConnectionId(event.target.value); setSelectedSourceId(""); setFieldMapping({}); }}><option value="">Choose a connection</option>{connectedNotion.map((connection) => <option key={connection.id} value={connection.id}>{connection.account_name || "Notion workspace"}</option>)}</select></label>
          <label className="block text-xs font-semibold text-[#b7c5d8] sm:col-span-2">Data source<select aria-label="Notion data source" className={selectClass} disabled={!selectedConnectionId || !effectiveProjectId || sourcesQuery.isLoading || sourcesQuery.isFetching} value={selectedSourceId} onChange={(event) => chooseSource(event.target.value)}><option value="">{sourcesQuery.isLoading ? "Loading data sources…" : "Choose a data source"}</option>{sources.map((source) => <option key={source.id} value={source.id}>{source.databaseName} · {source.name}</option>)}</select></label>
          {selectedSourceValue && <div className="sm:col-span-2 -mt-2 flex justify-end"><button className="inline-flex items-center gap-2 rounded-lg border border-[#35445c] px-3 py-2 text-xs font-semibold text-[#d6def0] hover:bg-[#202c41] disabled:opacity-50" disabled={sourcesQuery.isFetching} onClick={() => void reloadSourceProperties()} type="button">{sourcesQuery.isFetching ? <LoaderCircle className="animate-spin" size={14} /> : <RefreshCw size={14} />}{sourcesQuery.isFetching ? "Reloading properties…" : "Reload source properties"}</button></div>}
          {sourcesQuery.isError && <p className="sm:col-span-2 text-xs text-[#ffb9c6]" role="alert">Data sources couldn't load. Confirm the Notion connection can access a database, then <button className="font-bold underline disabled:opacity-50" disabled={sourcesQuery.isFetching} onClick={() => void sourcesQuery.refetch()} type="button">retry</button>.</p>}
          {sources.length === 0 && sourcesQuery.isSuccess && <p className="sm:col-span-2 text-xs text-[#8190a9]">No accessible Notion data sources were found for this integration.</p>}
          {selectedSourceValue && <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
            {mappingFields.map((field) => {
              const current = fieldMapping[field.key] ?? "";
              const choices = propertyChoices.get(field.key) ?? [];
              const usedElsewhere = Object.entries(fieldMapping).filter(([key, value]) => key !== field.key && value).map(([, value]) => value);
              return <label className="block text-xs font-semibold text-[#b7c5d8]" key={field.key}>{field.label}{field.required && <span className="ml-1 text-[#ffb9c6]">Required</span>}<span className="relative block"><select aria-label={`Notion property for ${field.label}`} className={selectClass} disabled={sourcesQuery.isFetching} value={current} onChange={(event) => setFieldMapping((currentMapping) => ({ ...currentMapping, [field.key]: event.target.value || undefined }))}><option value="">{field.required ? "Choose a title property" : "Not mapped"}</option>{choices.map((property) => <option disabled={usedElsewhere.includes(property.id)} key={property.id} value={property.id}>{property.name} ({property.type})</option>)}</select><ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-5 text-[#8491a8]" size={14} /></span></label>;
            })}
          </div>}
          {saveMappingMutation.isError && <p className="sm:col-span-2 text-xs text-[#ffb9c6]" role="alert">{saveMappingErrorText}</p>}
          <div className="sm:col-span-2"><button className={buttonClass} disabled={!selectedSourceValue || !fieldMapping.title || saveMappingMutation.isPending || sourcesQuery.isFetching} onClick={() => saveMappingMutation.mutate()} type="button"><Check size={15} />{saveMappingMutation.isPending ? "Saving mapping…" : "Save project mapping"}</button></div>
        </div>
      </section>}

      {canManage && <section className={panelClass}>
        <header className="border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Project task mappings</h2><p className="mt-1 text-xs text-[#8190a9]">Manual sync imports only after every result page is received. Missing pages stay local and are labeled for review.</p></header>
        <div className="p-5">
          {mappingsQuery.isLoading && <p className="text-sm text-[#8c9ab2]" role="status">Loading project mappings…</p>}
          {mappingsQuery.isError && <p className="text-sm text-[#ffb9c6]" role="alert">Project mappings couldn't load. <button className="underline" onClick={() => void mappingsQuery.refetch()} type="button">Retry</button></p>}
          {!mappingsQuery.isLoading && !mappingsQuery.isError && (mappingsQuery.data?.length ?? 0) === 0 && <p className="rounded-lg border border-dashed border-[#34435d] px-4 py-8 text-center text-sm text-[#8c9ab2]">No project task sources are mapped yet.</p>}
          {mappingsQuery.data?.map((mapping) => {
            const disabled = mapping.status !== "connected" || syncMutation.isPending;
            return <article className="border-b border-[#263246] py-4 last:border-0" key={mapping.id}>
              <div className="flex flex-wrap items-start justify-between gap-4"><div><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold text-white">{projectName(mapping.project_id)}</p><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold capitalize ${mapping.status === "connected" ? "bg-[#183c37] text-[#8bd8c7]" : mapping.status === "error" ? "bg-[#482834] text-[#ffb9c6]" : "bg-[#303846] text-[#abb5c6]"}`}>{mapping.status}</span></div><p className="mt-1 text-xs text-[#8190a9]">{mapping.last_successful_sync_at ? `Last successful sync ${new Date(mapping.last_successful_sync_at).toLocaleString()}` : "Not synchronized yet"}{mapping.safe_error_code ? ` · ${mapping.safe_error_code.replaceAll("_", " ")}` : ""}</p></div><button className="inline-flex items-center gap-2 rounded-lg border border-[#35445c] px-3 py-2 text-xs font-semibold text-[#d6def0] hover:bg-[#202c41] disabled:opacity-50" disabled={disabled} onClick={() => { setSyncMessage((current) => ({ ...current, [mapping.id]: "Syncing Notion pages…" })); syncMutation.mutate({ projectIntegrationId: mapping.id, projectId: mapping.project_id }); }} type="button">{syncMutation.isPending && syncMutation.variables?.projectIntegrationId === mapping.id ? <LoaderCircle className="animate-spin" size={14} /> : <RefreshCw size={14} />}Sync now</button></div>
              {syncMessage[mapping.id] && <p className="mt-3 rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2 text-xs text-[#adbad0]" role="status">{syncMessage[mapping.id]}</p>}
              {createReviewItems[mapping.id]?.map((item) => <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#65552d] bg-[#282315] px-3 py-3" key={item.operationId}><p className="text-xs text-[#e8d69e]">Creation outcome needs review: {item.title}. Check Notion for the ProjectOS marker before retrying.</p><button className="rounded-lg border border-[#79672f] px-3 py-2 text-xs font-bold text-[#f0deaa] hover:bg-[#3a321d] disabled:opacity-50" disabled={retryCreateMutation.isPending || syncMutation.isPending} onClick={() => retryCreateMutation.mutate({ operationId: item.operationId, projectIntegrationId: mapping.id, projectId: mapping.project_id })} type="button">{retryCreateMutation.isPending ? "Checking marker…" : "Review marker and retry"}</button></div>)}
            </article>;
          })}
        </div>
      </section>}

      {canManage && (conflictsQuery.data?.length ?? 0) > 0 && <section className={`${panelClass} mt-6`}>
        <header className="border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Tasks with sync conflicts</h2><p className="mt-1 text-xs text-[#8190a9]">Review the current local and Notion values. Resolution refreshes the Notion page before saving your choice.</p></header>
        <div className="divide-y divide-[#263246] px-5">
          {conflictsQuery.data?.map((task) => {
            const remote = task.remote_conflict_snapshot;
            const pending = resolveConflictMutation.isPending && resolveConflictMutation.variables?.task.id === task.id;
            return <article className="py-4" key={task.id}>
              <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm font-semibold text-white">{task.title}</p><p className="mt-1 text-xs text-[#8190a9]">{projectName(task.project_id)} · Local {task.status.replaceAll("_", " ")} / {task.priority}</p></div><div className="flex gap-2"><button className="rounded-lg border border-[#35445c] px-3 py-2 text-xs font-semibold text-[#d6def0] hover:bg-[#202c41] disabled:opacity-50" disabled={pending} onClick={() => resolveConflictMutation.mutate({ task, resolution: "keep_local" })} type="button">Keep local</button><button className={buttonClass} disabled={pending} onClick={() => resolveConflictMutation.mutate({ task, resolution: "take_notion" })} type="button">{pending ? <LoaderCircle className="animate-spin" size={14} /> : null}Take Notion</button></div></div>
              {remote && <p className="mt-2 text-xs leading-5 text-[#aebbd2]">Notion now: {remote.title ?? "Untitled"} · {(remote.status ?? "unknown").replaceAll("_", " ")} / {remote.priority ?? "unknown"}{remote.deadline ? ` · due ${remote.deadline}` : ""}</p>}
              {syncMessage[task.project_integration_id]?.startsWith("Conflict resolution failed") && <p className="mt-2 text-xs text-[#ffb9c6]" role="alert">{syncMessage[task.project_integration_id]}</p>}
            </article>;
          })}
        </div>
      </section>}
        </div>
      </details>}
    </div>
  );
}
