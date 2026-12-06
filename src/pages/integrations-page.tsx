import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Database, FileText, Lock, MoreHorizontal, Plus, RefreshCw, ShieldCheck, Trash2, UsersRound } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router-dom";
import { getSupabaseClient } from "@/lib/supabase";
import { discoverAllNotionPages, discoverNotionDatabasePages, type BulkDiscoveryProgress, type NotionKnowledgeResource } from "@/lib/notion-bulk-discovery";
import { useAuth } from "@/auth/auth-context";
import { NotionLogo } from "@/components/brand/app-logos";
import { Button } from "@/components/ui/button";
import { Card, List, Section } from "@/components/ui/card";
import { confirmAction } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { SearchInput, Select } from "@/components/ui/input";
import { MetaList } from "@/components/ui/meta-list";
import { Notice, type NoticeTone } from "@/components/ui/notice";
import { OpenLink } from "@/components/ui/open-link";
import { Page, PageHeader } from "@/components/ui/page-header";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState, ErrorState, SkeletonList } from "@/components/ui/states";
import { Status, type StatusTone } from "@/components/ui/status";
import { TimeAgo } from "@/components/ui/time-ago";
import { AppGallery } from "@/integrations/app-gallery";
import { AppHeader, AppTile, ItemRow } from "@/integrations/app-view";
import { apps, isAppId, type AppId } from "@/integrations/apps";
import { itemState, linkState, problemText, setupHeadline, setupSummary, syncResultText } from "@/integrations/integrations-model";
import { AccessLabel } from "@/knowledge/access-label";
import { describeAccess, sourceAccess } from "@/knowledge/knowledge-model";
import { cn } from "@/lib/cn";
import { count, fullDate, listOf } from "@/lib/format";
import { priorityLabels, statusLabels } from "@/projects/task-labels";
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
  { key: "sync_marker", label: "ProjectOS marker", types: ["rich_text"] },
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
      return "The database's columns changed in Notion, so some of your choices no longer fit. Load the columns again and check them.";
    case "PROVIDER_RESOURCE_MISSING":
      return "That database isn't available. Check it still exists and is shared with ProjectOS in Notion.";
    case "PROVIDER_PERMISSION_DENIED":
      return "The Notion connection can't open that database any more. Share it with ProjectOS in Notion, then try again.";
    case "PROVIDER_ACCESS_REVOKED":
      return "ProjectOS no longer has access to Notion. Connect Notion again, then load the columns again.";
    case "PROVIDER_RATE_LIMITED":
      return "Notion asked ProjectOS to slow down. Wait a minute, then try again.";
    case "PROVIDER_UNAVAILABLE":
      return "Notion isn't responding. Wait a moment, then try again.";
    case "MAPPING_NOT_AUTHORIZED":
      return "Your access has changed. Refresh the page and check you can still manage apps in this workspace.";
    case "WRITE_RATE_LIMITED":
      return "Too many changes were made in a short time. Wait a minute, then try saving again.";
    default:
      return "Couldn't save. Check the Notion connection, then try again.";
  }
}

function syncErrorMessage(code: string) {
  switch (code) {
    case "MAPPING_REQUIRES_REVIEW":
      return "The Notion database's columns changed. Load them again, check your choices, then save.";
    case "UNSUPPORTED_OR_INVALID_TASK_VALUES":
      return "Some rows in Notion have no title, a title that's too long, or a status or priority ProjectOS doesn't recognize. Fix those rows, then sync again.";
    case "PAGINATION_INCOMPLETE":
      return "Notion sent back only part of the list, so nothing was marked as missing. Sync again.";
    case "PROVIDER_ACCESS_REVOKED":
      return "ProjectOS no longer has access to Notion. Connect Notion again, then sync.";
    case "PROVIDER_PERMISSION_DENIED":
      return "The Notion connection can't open this database any more. Share it with ProjectOS in Notion, then sync again.";
    case "PROVIDER_RESOURCE_MISSING":
      return "The database, or one of its pages, isn't available any more. Check it's still shared with ProjectOS in Notion, then sync again.";
    case "PROVIDER_RATE_LIMITED":
      return "Notion asked ProjectOS to slow down. Wait a minute, then sync again.";
    case "PROVIDER_UNAVAILABLE":
      return "Notion isn't responding. Wait a moment, then sync again.";
    default:
      return "The sync didn't finish. Nothing is marked as missing unless Notion's full list arrived, so try again.";
  }
}

/** The apps that send people back here once they've approved the connection, and what to do next. */
const arrivals = {
  notionConnected: { app: "notion", text: "Notion is connected. Choose the pages the assistant can read below." },
  googleGmailConnected: { app: "gmail", text: "Gmail is connected. Find the conversations you want the assistant to read below." },
  googleCalendarConnected: { app: "google-calendar", text: "Google Calendar is connected. Find your calendars below, then choose who can see each one." },
} as const;

function arrivalFrom(state: unknown) {
  if (!state || typeof state !== "object") return null;
  const key = (Object.keys(arrivals) as (keyof typeof arrivals)[]).find((name) => (state as Record<string, unknown>)[name] === true);
  return key ? arrivals[key] : null;
}

const conflictFailure = "Couldn't keep the version you chose.";
const noDatabase = "Pages not in a database";

export default function IntegrationsPage() {
  const { workspace, workspaceId, role, projects } = useWorkspace();
  const { user } = useAuth();
  const canManage = role === "owner" || role === "admin";
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const [searchParams] = useSearchParams();
  const arrival = arrivalFrom(location.state);
  const [notice, setNoticeState] = useState<{ text: string; tone: NoticeTone }>(() => ({ text: arrival?.text ?? "", tone: "success" }));
  const setNotice = (text: string, tone: NoticeTone = "success") => setNoticeState({ text, tone });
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

  // The overview of every app, or one app's own page.
  const requestedApp = searchParams.get("app");
  const view: AppId | "overview" = isAppId(requestedApp) ? requestedApp : arrival?.app ?? "overview";
  // Where adding many pages was started, so its progress shows beside the button that started it.
  const [setupFrom, setSetupFrom] = useState<string | null>(null);
  // A message about one app doesn't belong on another's page.
  const [noticeView, setNoticeView] = useState(view);
  if (noticeView !== view) {
    setNoticeView(view);
    setNoticeState({ text: "", tone: "success" });
  }

  useEffect(() => {
    // Open the app that was just connected, and forget the arrival so going back or reloading doesn't repeat it.
    const app = arrivalFrom(location.state)?.app;
    if (app) navigate(`${location.pathname}?app=${app}`, { replace: true, state: null });
  }, [location.pathname, location.state, navigate]);

  useEffect(() => {
    // Moving between apps happens within the page, so start each at its top, or at the part a link asked for.
    if (navigationType === "POP") return;
    const target = location.hash ? document.getElementById(location.hash.slice(1)) : null;
    if (target) target.scrollIntoView({ block: "start" });
    else window.scrollTo({ top: 0 });
  }, [view, location.hash, canManage, navigationType]);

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
    return displayName?.split(/\s+(?:\/|·)\s+/u)[0]?.trim() || displayName;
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
      setNotice("Who manages the account has changed. Nothing from it is shared any more, so share what people need again.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["integration-connections", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-resources", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-resource-grants"] }),
        // Gmail and Google Calendar keep their own lists, and changing who manages an account stops its sharing.
        queryClient.invalidateQueries({ queryKey: ["gmail-grants", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["google-calendar-connections", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["google-calendar-grants", workspaceId] }),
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
      setNotice(data.status === "indexed" ? `“${resource.title}” is ready. The assistant can use it in its answers.` : `ProjectOS is reading “${resource.title}”. It'll be ready in a moment.`);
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
    // "Add all pages" works on the Notion workspace chosen above, not on one page.
    const connectionId = activeKnowledgeConnectionId;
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
        ...(grantRequestFailed ? { message: "Some pages couldn't be shared. Check that you can manage this Notion workspace, then try again." } : {}),
      });
      const suffix = discovered.truncated ? " It stopped at the page limit, so some pages weren't added." : " To add pages you share with ProjectOS later, run this again.";
      setNotice(`Added your Notion pages: ${setupSummary(progress)}.${suffix}`, completed ? "success" : "warning");
    } catch {
      updateProgress({ phase: "error", message: "Finding pages stopped early. Check the Notion connection, then try again." });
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
        setNotice(`“${databaseTitle}” has no pages ProjectOS can open. In Notion, check the database is shared with ProjectOS.`, "warning");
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
      const message = grantRequestFailed ? "Some pages couldn't be shared. Check that you can manage this Notion workspace, then try again." : undefined;
      updateProgress({ phase: completed ? "complete" : "error", currentTitle: undefined, ...(message ? { message } : {}) });
      const suffix = " To add rows created later, run this again.";
      setNotice(`Added the pages in “${databaseTitle}”: ${setupSummary(progress)}.${suffix}`, completed ? "success" : "warning");
    } catch {
      updateProgress({ phase: "error", message: "Adding the database stopped early. In Notion, check it's shared with ProjectOS, then try again." });
      setNotice(`The pages in “${databaseTitle}” couldn't be added. Check the Notion connection, then try again.`, "danger");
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
      setNotice("Stopped sharing. If nobody can use the page now, ProjectOS has deleted what it read from it.");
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
      setNotice("Removed the page, and deleted what ProjectOS read from it.");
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
        ? "Notion is disconnected, and ProjectOS no longer has access to it. Tasks brought in from Notion are kept, hidden until you connect it again."
        : "Notion is disconnected here, but Notion didn't confirm it removed access, so you can also remove ProjectOS in Notion's settings. Tasks brought in from Notion are kept, hidden until you connect it again.", data.remoteRevoked ? "success" : "warning");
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
      setNotice("Saved. Choose Sync now to bring in the database's tasks.");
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
        [projectIntegrationId]: syncResultText(data, writeback),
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
    onError: (_error, variables) => setSyncMessage((current) => ({
      ...current,
      [variables.projectIntegrationId]: "Couldn't send the task again. Check the database still has its ProjectOS marker column, then try again.",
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
      setNotice(resolution === "keep_local" ? `Kept the ProjectOS version of “${task.title}”. It'll be sent to Notion.` : `Kept the Notion version of “${task.title}”, and updated it in ProjectOS.`);
      setSyncMessage((current) => ({ ...current, [task.project_integration_id]: "Kept the version you chose." }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["notion-conflicts", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["project-integrations", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["project-tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["my-tasks"] }),
      ]);
    },
    onError: (_error, variables) => setSyncMessage((current) => ({
      ...current,
      [variables.task.project_integration_id]: `${conflictFailure} Refresh the page, then try again.`,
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
      setNotice("Couldn't load the database's columns again. Check the Notion connection, then try again.", "danger");
      return;
    }

    const refreshedSource = result.data.find((source) => source.id === selectedSourceId);
    if (!refreshedSource) {
      setSelectedSourceId("");
      setFieldMapping({});
      setNotice("That Notion database isn't available any more. Choose another one.", "warning");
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
    setNotice("Loaded the columns again. Check your choices, then save.", "info");
  }

  const saveMappingErrorCode = saveMappingMutation.error instanceof Error
    ? saveMappingMutation.error.message
    : "MAPPING_SAVE_FAILED";
  const saveMappingErrorText = mappingSaveErrorMessage(saveMappingErrorCode);
  const knowledgeResources = knowledgeResourcesQuery.data ?? [];
  const knowledgeResourceGroups = new Map<string, typeof knowledgeResources>();
  for (const resource of knowledgeResources) {
    const groupName = knowledgeDatabaseTitle(resource) ?? noDatabase;
    const group = knowledgeResourceGroups.get(groupName) ?? [];
    group.push(resource);
    knowledgeResourceGroups.set(groupName, group);
  }

  const workspaceName = workspace?.name ?? "this workspace";
  const accessName = (id: string) => projects.find((project) => project.id === id)?.name ?? null;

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
    const state = itemState(resource.index_status);
    const access = sourceAccess({ manages: canManageResource, personalToYou: connection?.connection_scope === "personal" && connection.owner_user_id === user?.id, grants });
    const next = resourceIsIndexing ? "Being read…"
      : resource.index_status === "indexed" ? "Read again"
        : resource.index_status === "failed" ? "Try again"
          : grants.length > 0 ? "Finish adding" : "Add";
    return (
      <ItemRow
        actions={(
          <>
            {resource.canonical_url && <OpenLink app="Notion" className="mr-2" title={resource.display_name} url={resource.canonical_url} />}
            {canManageResource && (
              <Button disabled={resourceIsIndexing || !knowledgeConnections.some((item) => item.id === resource.connection_id)} onClick={() => selectKnowledgeResource(setupResource)} size="sm" variant="outline">
                {next}
              </Button>
            )}
            {canManageResource && (grants.length > 0 || resource.status === "available") && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button aria-label={`More for ${resource.display_name}`} size="icon-sm" variant="ghost"><MoreHorizontal aria-hidden="true" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {grants.map((grant) => (
                    <DropdownMenuItem
                      disabled={revokeKnowledgeAccessMutation.isPending}
                      key={`${grant.audience}:${grant.project_id ?? "workspace"}`}
                      onSelect={() => revokeKnowledgeAccessMutation.mutate({ resourceId: resource.id, projectId: grant.project_id, audience: grant.audience })}
                    >
                      {grant.audience === "workspace" ? `Stop sharing with everyone in ${workspaceName}` : `Stop sharing with ${projectName(grant.project_id!)}`}
                    </DropdownMenuItem>
                  ))}
                  {grants.length > 1 && (
                    <DropdownMenuItem disabled={revokeKnowledgeAccessMutation.isPending} onSelect={() => revokeKnowledgeAccessMutation.mutate({ resourceId: resource.id, projectId: null, audience: null })}>
                      Stop sharing with everyone
                    </DropdownMenuItem>
                  )}
                  {grants.length > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuItem disabled={removeKnowledgeResourceMutation.isPending || resource.status !== "available"} onSelect={() => void removePage(resource)} tone="danger">
                    <Trash2 aria-hidden="true" />Remove from ProjectOS
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        )}
        className="sm:pl-14"
        key={resource.id}
        meta={(
          <>
            <Status pulse={state.busy} tone={state.tone}>{state.label}</Status>
            <AccessLabel access={access} label={describeAccess(access, workspaceName, accessName)} />
            {resource.index_status === "indexed" && resource.last_indexed_at && <span>Read <TimeAgo value={resource.last_indexed_at} /></span>}
          </>
        )}
        note={resource.index_status === "failed" ? <span className="text-danger">{problemText(resource.safe_index_error_code, "Something went wrong while reading it.")}</span> : undefined}
        tile={<AppTile icon={<FileText />} size="sm" />}
        title={resource.display_name}
      />
    );
  }

  /* What the page shows. Everything above this line is how it talks to the database and to the apps. */

  const accountName = (connection: Connection) => connection.account_name || `${apps.find((app) => app.provider === connection.provider)?.name ?? "This"} account`;
  const notionAccounts = (connectionsQuery.data ?? []).filter((connection) => connection.provider === "notion" && connection.status !== "disconnected");
  const conflicts = canManage ? conflictsQuery.data ?? [] : [];
  const manageable = (resource: KnowledgeResourceRecord) => {
    const connection = connectionsQuery.data?.find((item) => item.id === resource.connection_id);
    return connection ? isConnectionManager(connection) : false;
  };
  const failedPages = knowledgeResources.filter((resource) => resource.status === "available" && resource.index_status === "failed" && manageable(resource)).length;
  const notionNotes = [
    ...(conflicts.length > 0 ? [`${count(conflicts.length, "task")} to resolve`] : []),
    ...(failedPages > 0 ? [`${count(failedPages, "page")} couldn't be read`] : []),
  ];

  // Removed pages stay in the database so they can be added back, but they aren't shown.
  const pageGroups = [...knowledgeResourceGroups.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([groupName, resources]) => {
    const groupReadyCount = resources.filter((resource) => resource.index_status === "indexed").length;
    const groupConnectionIds = new Set(resources.map((resource) => resource.connection_id));
    const groupContainerIds = new Set(resources.map((resource) => resource.container_resource_id).filter((id): id is string => Boolean(id)));
    const groupConnectionId = groupConnectionIds.size === 1 ? [...groupConnectionIds][0] : null;
    const groupContainerId = groupContainerIds.size === 1 ? [...groupContainerIds][0] : null;
    const groupSource = groupConnectionId && groupContainerId
      ? (knowledgeContainersQuery.data ?? []).find((source) =>
        source.connection_id === groupConnectionId && source.provider_resource_id === groupContainerId)
      : undefined;
    const setupResource: KnowledgeResource | null = groupSource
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
    return { name: groupName, pages: resources.filter((resource) => resource.status === "available"), setupResource };
  }).filter((group) => group.pages.length > 0);
  const shownPages = pageGroups.flatMap((group) => group.pages);
  const pagesTally = tally(shownPages);

  const canAddInBulk = Boolean(effectiveBulkKnowledgeAudience) && !(effectiveBulkKnowledgeAudience === "project" && !bulkKnowledgeProjectId);
  const audienceHint = {
    "": "Choose who can ask about the pages before you add them.",
    private: "Only you will be able to ask about the pages you add. Pages you've already shared stay shared until you stop sharing them.",
    workspace: `Everyone in ${workspaceName} will be able to ask the assistant about them. You can stop sharing any page later.`,
    project: "Everyone in the project will be able to ask the assistant about them. You can stop sharing any page later.",
  }[effectiveBulkKnowledgeAudience];

  async function changeScope(connection: Connection, scope: Connection["connection_scope"]) {
    if (scope === connection.connection_scope) return;
    const confirmed = await confirmAction({
      title: scope === "shared" ? "Let workspace admins manage this account?" : "Manage this account yourself?",
      description: `Everything shared from ${accountName(connection)} stops being shared, so you'll need to share what people need again.`,
      confirmLabel: "Change",
    });
    if (confirmed) scopeMutation.mutate({ connectionId: connection.id, scope });
  }

  async function disconnectNotion(connection: Connection) {
    const confirmed = await confirmAction({
      title: "Disconnect Notion?",
      description: `ProjectOS stops reading pages from ${accountName(connection)} and syncing tasks with it. Tasks brought in from Notion are kept, hidden until you connect it again.`,
      confirmLabel: "Disconnect",
      tone: "danger",
    });
    if (confirmed) disconnectMutation.mutate(connection.id);
  }

  async function removePage(resource: KnowledgeResourceRecord) {
    const confirmed = await confirmAction({
      title: "Remove this page from ProjectOS?",
      description: "ProjectOS deletes what it read from the page, and nobody can ask about it any more. The page in Notion isn't changed.",
      confirmLabel: "Remove",
      tone: "danger",
    });
    if (confirmed) removeKnowledgeResourceMutation.mutate(resource.id);
  }

  function connectNotion() {
    setNotice("");
    connectMutation.mutate();
  }

  /** Who looks after an account: shown to the person who connected it, who can hand it to the workspace's admins. */
  function managedBy(connection: Connection) {
    if (connection.owner_user_id !== user?.id) return null;
    return (
      <span className="flex items-center gap-2 text-13 text-muted-foreground">
        <span aria-hidden="true">Managed by</span>
        <Select
          aria-label={`Who manages ${accountName(connection)}`}
          containerClassName="w-auto"
          controlSize="sm"
          disabled={scopeMutation.isPending}
          onChange={(event) => void changeScope(connection, event.target.value as Connection["connection_scope"])}
          value={connection.connection_scope}
        >
          <option value="personal">Only me</option>
          {(canManage || connection.connection_scope === "shared") && <option value="shared">Workspace admins</option>}
        </Select>
      </span>
    );
  }

  // For the Gmail and Google Calendar pages, which list their own accounts.
  const accountControls = (connectionId: string) => {
    const connection = connectionsQuery.data?.find((item) => item.id === connectionId);
    return connection ? managedBy(connection) : null;
  };

  const notices = (
    <>
      {notice.text && <Notice className="mb-8" onDismiss={() => setNotice("")} tone={notice.tone}>{notice.text}</Notice>}
      {scopeMutation.isError && <Notice className="mb-8" tone="danger">Couldn't change who manages the account. Try again.</Notice>}
    </>
  );

  const brokenAccounts = (provider: string, app: string) => (connectionsQuery.data ?? [])
    .filter((connection) => connection.provider === provider && connection.status === "error")
    .map((connection) => (
      <Notice className="mb-8" key={connection.id} title={`${accountName(connection)} stopped working`} tone="danger">
        {problemText(connection.safe_error_code, "ProjectOS can't reach it any more.")} Connect {app} again below to keep using it.
      </Notice>
    ));

  const progressFor = (from: string, className?: string) => bulkKnowledgeProgress && setupFrom === from
    ? <SetupProgress className={className} progress={bulkKnowledgeProgress} running={bulkKnowledgeRunning} />
    : null;
  const selectedAccess = sourceAccess({ manages: true, personalToYou: false, grants: selectedResourceGrants });

  return (
    <Page>
      {view === "overview" && (
        <>
          <PageHeader description="Connect the apps your team already uses, then choose what the assistant can read from each one." title="Integrations" />
          {notices}
          <AppGallery notes={{ notion: notionNotes }} workspaceId={workspaceId} />
          <section aria-labelledby="sharing-heading" className="mt-14 border-t pt-8">
            <h2 className="text-15 font-semibold tracking-[-0.01em]" id="sharing-heading">How sharing works</h2>
            <ul className="mt-5 grid gap-x-8 gap-y-6 sm:grid-cols-3">
              {[
                { icon: Lock, title: "Connecting shares nothing", text: "Connecting an app doesn't share anything by itself. You choose each page, conversation, calendar or chat." },
                { icon: UsersRound, title: "You choose who can ask", text: "Keep something to yourself, or share it with a project or the whole workspace. You can stop sharing at any time." },
                { icon: ShieldCheck, title: "Changes only when you ask", text: "ProjectOS reads what you share. It changes something in an app only when you approve an action or start a sync." },
              ].map(({ icon: Icon, title, text }) => (
                <li key={title}>
                  <Icon aria-hidden="true" className="size-5 text-brand" />
                  <h3 className="mt-3 text-sm font-semibold">{title}</h3>
                  <p className="mt-1 text-13 text-pretty text-muted-foreground">{text}</p>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      <div hidden={view !== "notion"}>
        <AppHeader app="notion" />
        {notices}
        <div className="space-y-12">
          {conflicts.length > 0 && (
            <Section
              description="These tasks changed in Notion and in ProjectOS since the last sync. Choose which version to keep. ProjectOS checks Notion again before it saves your choice."
              id="sync-conflicts"
              title="Tasks changed in both places"
            >
              <List>
                {conflicts.map((task) => {
                  const remote = task.remote_conflict_snapshot;
                  const pending = resolveConflictMutation.isPending && resolveConflictMutation.variables?.task.id === task.id;
                  const choosing = (resolution: "keep_local" | "take_notion") => pending && resolveConflictMutation.variables?.resolution === resolution;
                  const local = { title: task.title, status: taskStatus(task.status), priority: taskPriority(task.priority), due: task.deadline ? fullDate(task.deadline) : "No deadline" };
                  const notion = remote ? { title: remote.title ?? "Untitled", status: taskStatus(remote.status), priority: taskPriority(remote.priority), due: remote.deadline ? fullDate(remote.deadline) : "No deadline" } : null;
                  const failure = syncMessage[task.project_integration_id];
                  return (
                    <li className="px-4 py-4 sm:px-5" key={task.id}>
                      <p className="text-sm font-medium wrap-anywhere">{task.title}</p>
                      <p className="mt-0.5 text-13 text-muted-foreground">{projectName(task.project_id)}</p>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <Version
                          action={<Button disabled={pending} loading={choosing("keep_local")} onClick={() => resolveConflictMutation.mutate({ task, resolution: "keep_local" })} size="sm" variant="outline">Keep ProjectOS version</Button>}
                          facts={local}
                          heading="In ProjectOS"
                          other={notion}
                        />
                        <Version
                          action={<Button disabled={pending} loading={choosing("take_notion")} onClick={() => resolveConflictMutation.mutate({ task, resolution: "take_notion" })} size="sm" variant="outline">Keep Notion version</Button>}
                          facts={notion}
                          heading="In Notion now"
                          other={local}
                        />
                      </div>
                      {failure?.startsWith(conflictFailure) && <Notice className="mt-3" tone="danger">{failure}</Notice>}
                    </li>
                  );
                })}
              </List>
            </Section>
          )}

          <Section
            action={notionAccounts.length > 0 && canConnect ? <Button disabled={!workspaceId} loading={connectMutation.isPending} onClick={connectNotion} size="sm" variant="outline"><Plus aria-hidden="true" />Connect another workspace</Button> : undefined}
            description="Pages stay private until someone who manages the account chooses to share them."
            title="Accounts"
          >
            {connectionsQuery.isLoading ? (
              <SkeletonList label="Loading accounts" rows={1} />
            ) : connectionsQuery.isError ? (
              <ErrorState onRetry={() => void connectionsQuery.refetch()} retrying={connectionsQuery.isFetching} title="Your accounts didn't load" />
            ) : notionAccounts.length === 0 ? (
              <EmptyState
                action={canConnect && <Button disabled={!workspaceId} loading={connectMutation.isPending} onClick={connectNotion}>Connect Notion</Button>}
                icon={<NotionLogo />}
                title="Connect your Notion workspace"
              >
                Notion asks which pages to let ProjectOS open. Nothing is shared with your team until you choose it here.
              </EmptyState>
            ) : (
              <List>
                {notionAccounts.map((connection) => {
                  const state = linkState(connection.status);
                  return (
                    <ItemRow
                      actions={(
                        <>
                          {connection.status === "error" && canConnect && <Button loading={connectMutation.isPending} onClick={connectNotion} size="sm">Reconnect</Button>}
                          {managedBy(connection)}
                          {isConnectionManager(connection) && (
                            <Button
                              disabled={disconnectMutation.isPending}
                              loading={disconnectMutation.isPending && disconnectMutation.variables === connection.id}
                              onClick={() => void disconnectNotion(connection)}
                              size="sm"
                              variant="ghost"
                            >
                              Disconnect
                            </Button>
                          )}
                        </>
                      )}
                      key={connection.id}
                      meta={(
                        <>
                          <Status tone={state.tone}>{state.label}</Status>
                          {connection.owner_user_id === user?.id ? <span>Connected by you</span> : connection.connection_scope === "shared" ? <span>Managed by workspace admins</span> : null}
                          {connection.last_sync_at && <span>Last synced <TimeAgo value={connection.last_sync_at} /></span>}
                        </>
                      )}
                      note={connection.status === "error" ? <span className="text-danger">{problemText(connection.safe_error_code, "ProjectOS can't reach it any more.")} Connect it again to keep using it.</span> : undefined}
                      tile={<AppTile app="notion" size="sm" />}
                      title={accountName(connection)}
                    />
                  );
                })}
              </List>
            )}
            {connectMutation.isError && <Notice className="mt-3" tone="danger">Couldn't start connecting to Notion. Try again in a moment.</Notice>}
            {disconnectMutation.isError && <Notice className="mt-3" tone="danger">Couldn't disconnect Notion. Try again.</Notice>}
          </Section>

          {connectedNotion.length > 0 && (
            <Section
              description="Add Notion pages so the assistant can use them in its answers, and choose who can ask about them. Nothing changes in Notion."
              id="knowledge-setup"
              title="Choose what the assistant can read"
            >
              {knowledgeConnections.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-pretty text-muted-foreground sm:px-5">
                  Only workspace admins can add pages from a shared Notion workspace. To add pages yourself, connect your own Notion workspace.
                </p>
              ) : (
                <div className="space-y-8">
                  <Card className="p-4 sm:p-5">
                    <div className="grid gap-4 sm:grid-cols-2">
                      {knowledgeConnections.length > 1 && (
                        <Field className="sm:col-span-2" label="Notion workspace">
                          {(control) => (
                            <Select
                              {...control}
                              disabled={bulkKnowledgeRunning}
                              onChange={(event) => { const nextConnection = knowledgeConnections.find((item) => item.id === event.target.value); setKnowledgeConnectionId(event.target.value); setBulkKnowledgeAudience(nextConnection?.connection_scope === "personal" ? "private" : ""); setBulkKnowledgeProjectId(""); setBulkKnowledgeProgress(null); setKnowledgeItems([]); setSelectedKnowledgeResource(null); setBrowsingDataSource(null); searchKnowledgeMutation.reset(); }}
                              value={activeKnowledgeConnectionId}
                            >
                              <option value="">Choose a workspace</option>
                              {knowledgeConnections.map((connection) => <option key={connection.id} value={connection.id}>{accountName(connection)}</option>)}
                            </Select>
                          )}
                        </Field>
                      )}
                      <Field label="Who can ask about pages you add">
                        {(control) => (
                          <Select {...control} disabled={bulkKnowledgeRunning} onChange={(event) => setBulkKnowledgeAudience(event.target.value as typeof bulkKnowledgeAudience)} value={effectiveBulkKnowledgeAudience}>
                            <option value="">Choose who…</option>
                            {activeKnowledgeConnection?.connection_scope === "personal" && <option value="private">Only me</option>}
                            <option value="workspace">Everyone in {workspaceName}</option>
                            <option value="project">People in one project</option>
                          </Select>
                        )}
                      </Field>
                      {effectiveBulkKnowledgeAudience === "project" && (
                        <Field label="Project">
                          {(control) => (
                            <Select {...control} disabled={bulkKnowledgeRunning} onChange={(event) => setBulkKnowledgeProjectId(event.target.value)} value={bulkKnowledgeProjectId}>
                              <option value="">Choose a project</option>
                              {projects.filter((project) => project.status === "active").map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                            </Select>
                          )}
                        </Field>
                      )}
                    </div>
                    <p className="mt-3 text-13 text-pretty text-muted-foreground">{audienceHint}</p>

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t pt-5">
                      <div className="min-w-0 max-w-[60ch]">
                        <h3 className="text-sm font-semibold">Add every page this workspace can see</h3>
                        <p className="mt-0.5 text-13 text-pretty text-muted-foreground">Includes the rows in its databases. Keep this page open while it runs.</p>
                      </div>
                      <Button
                        disabled={bulkKnowledgeRunning || !activeKnowledgeConnectionId || !canAddInBulk}
                        loading={bulkKnowledgeRunning && setupFrom === "all"}
                        onClick={() => { setSetupFrom("all"); void setUpAllNotionKnowledge(); }}
                      >
                        Add all pages
                      </Button>
                    </div>
                    {progressFor("all", "mt-4")}
                  </Card>

                  <div>
                    <h3 className="text-sm font-semibold">Or add pages one at a time</h3>
                    <form
                      className="mt-3 flex gap-2"
                      onSubmit={(event) => { event.preventDefault(); setSelectedKnowledgeResource(null); setBrowsingDataSource(null); setKnowledgeItems([]); setSearchCursors({}); searchKnowledgeMutation.mutate({ query: knowledgeSearch.trim() }); }}
                      role="search"
                    >
                      <SearchInput
                        aria-label="Find Notion pages and databases by name"
                        containerClassName="min-w-0 flex-1"
                        disabled={bulkKnowledgeRunning}
                        maxLength={200}
                        onChange={(event) => setKnowledgeSearch(event.target.value)}
                        placeholder="Page or database name"
                        value={knowledgeSearch}
                      />
                      <Button disabled={bulkKnowledgeRunning || !activeKnowledgeConnectionId} loading={searchKnowledgeMutation.isPending} type="submit" variant="outline">Find</Button>
                    </form>
                    <p className="mt-2 text-13 text-pretty text-muted-foreground">
                      Leave it empty to see what Notion lists first. Adding a database's pages shares them with the people chosen above.
                    </p>

                    {(searchKnowledgeMutation.isError || browseKnowledgeMutation.isError) && (
                      <Notice className="mt-4" tone="danger">Couldn't look in Notion. Check the page or database is shared with ProjectOS in Notion, then try again.</Notice>
                    )}
                    {browsingDataSource ? (
                      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                        <p className="text-13 font-medium">Pages in {browsingDataSource.title}</p>
                        <Button onClick={() => setBrowsingDataSource(null)} size="sm" variant="ghost">Stop browsing</Button>
                      </div>
                    ) : searchedKnowledge !== "" && knowledgeItems.length > 0 ? (
                      <p className="mt-5 text-13 text-muted-foreground">Names in Notion that match “{searchedKnowledge}”</p>
                    ) : null}
                    {knowledgeItems.length > 0 && (
                      <List className="mt-2">
                        {knowledgeItems.map((item) => {
                          const database = item.kind === "data_source";
                          const state = itemState(item.indexStatus);
                          return (
                            <ItemRow
                              actions={database ? (
                                <>
                                  <Button
                                    disabled={bulkKnowledgeRunning || !canAddInBulk}
                                    loading={bulkKnowledgeRunning && setupFrom === item.providerResourceId}
                                    onClick={() => { setSetupFrom(item.providerResourceId); void setUpNotionDatabase(item); }}
                                    size="sm"
                                    variant="outline"
                                  >
                                    Add its pages
                                  </Button>
                                  <Button
                                    disabled={browseKnowledgeMutation.isPending || bulkKnowledgeRunning}
                                    onClick={() => { setBrowsingDataSource({ id: item.providerResourceId, title: item.title }); setSelectedKnowledgeResource(null); setBrowseCursor(null); browseKnowledgeMutation.mutate({ dataSourceId: item.providerResourceId }); }}
                                    size="sm"
                                    variant="ghost"
                                  >
                                    Browse
                                  </Button>
                                </>
                              ) : (
                                <Button onClick={() => selectKnowledgeResource(item)} size="sm" variant="outline">{selectedKnowledgeResource?.id === item.id ? "Selected" : "Select"}</Button>
                              )}
                              key={`${item.kind}:${item.providerResourceId}`}
                              meta={database
                                ? <><span>Database</span>{item.databaseTitle && item.databaseTitle !== item.title && <span>In {item.databaseTitle}</span>}</>
                                : <Status pulse={state.busy} tone={state.tone}>{state.label}</Status>}
                              tile={<AppTile icon={database ? <Database /> : <FileText />} size="sm" />}
                              title={item.title}
                            >
                              {database ? progressFor(item.providerResourceId) : null}
                            </ItemRow>
                          );
                        })}
                      </List>
                    )}
                    {searchKnowledgeMutation.isSuccess && knowledgeItems.length === 0 && (
                      <p className="mt-4 text-13 text-muted-foreground">Nothing in Notion has that name, or it isn't shared with ProjectOS yet.</p>
                    )}
                    {browsingDataSource && browseCursor && (
                      <Button className="mt-3" loading={browseKnowledgeMutation.isPending} onClick={() => browseKnowledgeMutation.mutate({ dataSourceId: browsingDataSource.id, cursor: browseCursor, append: true })} size="sm" variant="outline">Show more pages</Button>
                    )}
                    {(searchCursors.pages || searchCursors.dataSources) && !browsingDataSource && (
                      <Button className="mt-3" loading={searchKnowledgeMutation.isPending} onClick={() => searchKnowledgeMutation.mutate({ query: searchedKnowledge, cursors: searchCursors, append: true })} size="sm" variant="outline">Show more</Button>
                    )}
                  </div>

                  {selectedKnowledgeResource && (
                    <Card className="scroll-mt-24 border-primary/40 p-4 ring-3 ring-primary/10 sm:p-5" id="knowledge-selection">
                      <div className="flex items-start gap-3">
                        <AppTile icon={<FileText />} size="sm" />
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold wrap-anywhere">{selectedKnowledgeResource.title}</h3>
                          <p className="mt-0.5 text-13 text-muted-foreground">
                            {selectedKnowledgeResource.databaseTitle ? <>A page in the {selectedKnowledgeResource.databaseTitle} database</> : "A Notion page"}
                          </p>
                        </div>
                      </div>
                      {selectedResourceGrants.length > 0 ? (
                        <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-13 text-muted-foreground">
                          <span className="font-medium text-foreground">
                            <AccessLabel access={selectedAccess} label={describeAccess(selectedAccess, workspaceName, accessName)} />
                          </span>
                          Reading it again keeps who can ask about it.
                        </p>
                      ) : (
                        <div className="mt-4 grid gap-4 sm:grid-cols-2">
                          <Field label="Who can ask about it">
                            {(control) => (
                              <Select {...control} onChange={(event) => setKnowledgeAudience(event.target.value as typeof knowledgeAudience)} value={knowledgeAudience}>
                                <option value="">Choose who…</option>
                                {knowledgeConnections.find((connection) => connection.id === (selectedKnowledgeResource.connectionId ?? activeKnowledgeConnectionId))?.connection_scope === "personal" && <option value="private">Only me</option>}
                                <option value="workspace">Everyone in {workspaceName}</option>
                                <option value="project">People in one project</option>
                              </Select>
                            )}
                          </Field>
                          {knowledgeAudience === "project" && (
                            <Field label="Project">
                              {(control) => (
                                <Select {...control} onChange={(event) => setKnowledgeProjectId(event.target.value)} value={knowledgeProjectId}>
                                  <option value="">Choose a project</option>
                                  {projects.filter((project) => project.status === "active").map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                                </Select>
                              )}
                            </Field>
                          )}
                        </div>
                      )}
                      <p className="mt-3 text-13 text-pretty text-muted-foreground">
                        {knowledgeAudience === "workspace" && selectedResourceGrants.length === 0 ? `Everyone in ${workspaceName} will be able to ask the assistant about this page. ` : ""}
                        The assistant reads its text and links to it in answers. Nothing changes in Notion.
                      </p>
                      {indexKnowledgeMutation.isError && <Notice className="mt-4" tone="danger">Couldn't add the page. Check it's still shared with ProjectOS in Notion, then try again.</Notice>}
                      <div className="mt-5 flex flex-wrap gap-2">
                        <Button disabled={!knowledgeAudience || knowledgeAudience === "project" && !knowledgeProjectId} loading={indexKnowledgeMutation.isPending} onClick={() => indexKnowledgeMutation.mutate()}>
                          {selectedKnowledgeResource.indexStatus === "indexed" ? "Read it again" : "Add page"}
                        </Button>
                        <Button onClick={() => setSelectedKnowledgeResource(null)} variant="ghost">Cancel</Button>
                      </div>
                    </Card>
                  )}
                </div>
              )}
            </Section>
          )}

          {(knowledgeResourcesQuery.isLoading || knowledgeResourcesQuery.isError || shownPages.length > 0 || knowledgeConnections.length > 0) && (
            <Section description={pagesTally} title="Notion pages">
              {knowledgeResourcesQuery.isLoading ? (
                <SkeletonList label="Loading Notion pages" rows={3} />
              ) : knowledgeResourcesQuery.isError ? (
                <ErrorState onRetry={() => void knowledgeResourcesQuery.refetch()} retrying={knowledgeResourcesQuery.isFetching} title="Your Notion pages didn't load" />
              ) : pageGroups.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-muted-foreground sm:px-5">Pages you add are listed here, grouped by database.</p>
              ) : (
                <div className="divide-y overflow-hidden rounded-xl border bg-card shadow-xs">
                  {pageGroups.map((group) => {
                    const counts = tallyCounts(group.pages);
                    const setup = group.setupResource;
                    return (
                      <details className="group/database" key={group.name}>
                        <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 transition-colors hover:bg-muted/60 sm:px-5 [&::-webkit-details-marker]:hidden">
                          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-subtle-foreground transition-transform group-open/database:rotate-90" />
                          <AppTile icon={group.name === noDatabase ? <FileText /> : <Database />} size="sm" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium wrap-anywhere">{group.name}</span>
                            <MetaList className="mt-0.5 text-13 text-muted-foreground">
                              <span>{count(group.pages.length, "page")}</span>
                              {counts.ready > 0 && <span>{counts.ready} ready</span>}
                              {counts.reading > 0 && <span>{counts.reading} being read</span>}
                              {counts.failed > 0 && <span className="font-medium text-danger">{counts.failed} couldn't be read</span>}
                              {counts.notAdded > 0 && <span>{counts.notAdded} not added yet</span>}
                            </MetaList>
                          </span>
                        </summary>
                        <div className="border-t">
                          {setup && (
                            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-muted/50 px-4 py-3 sm:pr-5 sm:pl-14">
                              <p className="text-13 text-muted-foreground">Add every page in it, shared with the people chosen above.</p>
                              <Button
                                disabled={bulkKnowledgeRunning || !canAddInBulk}
                                loading={bulkKnowledgeRunning && setupFrom === setup.providerResourceId}
                                onClick={() => { setSetupFrom(setup.providerResourceId); void setUpNotionDatabase(setup); }}
                                size="sm"
                                variant="outline"
                              >
                                Add all its pages
                              </Button>
                              {progressFor(setup.providerResourceId, "basis-full")}
                            </div>
                          )}
                          <ul className="divide-y">{group.pages.map(renderKnowledgeResource)}</ul>
                        </div>
                      </details>
                    );
                  })}
                </div>
              )}
              {(revokeKnowledgeAccessMutation.isError || removeKnowledgeResourceMutation.isError) && (
                <Notice className="mt-3" tone="danger">Couldn't change who can use that page. Refresh the page, then try again.</Notice>
              )}
            </Section>
          )}

          {canManage && (connectedNotion.length > 0 || (mappingsQuery.data?.length ?? 0) > 0) && (
            <Section
              description="Keep a project's tasks in step with a Notion database. It's optional, and separate from what the assistant can read."
              id="task-sync"
              title="Task sync"
            >
              <div className="space-y-4">
                {mappingsQuery.isLoading ? (
                  <SkeletonList label="Loading synced projects" rows={1} />
                ) : mappingsQuery.isError ? (
                  <ErrorState onRetry={() => void mappingsQuery.refetch()} retrying={mappingsQuery.isFetching} title="Synced projects didn't load" />
                ) : (mappingsQuery.data?.length ?? 0) === 0 ? (
                  <p className="rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-muted-foreground sm:px-5">No project is synced with a Notion database yet.</p>
                ) : (
                  <List>
                    {mappingsQuery.data?.map((mapping) => {
                      const disabled = mapping.status !== "connected" || syncMutation.isPending;
                      const state: { tone: StatusTone; label: string } = mapping.status === "connected" ? { tone: "success", label: "Connected" }
                        : mapping.status === "error" ? { tone: "danger", label: "Stopped syncing" } : { tone: "neutral", label: "Notion isn't connected" };
                      const database = (knowledgeContainersQuery.data ?? []).find((source) => source.provider_resource_id === mapping.external_source_id)?.display_name.replaceAll("\u00c2\u00b7", "\u00b7");
                      const message = syncMessage[mapping.id];
                      return (
                        <ItemRow
                          actions={(
                            <Button
                              disabled={disabled}
                              loading={syncMutation.isPending && syncMutation.variables?.projectIntegrationId === mapping.id}
                              onClick={() => { setSyncMessage((current) => ({ ...current, [mapping.id]: "Bringing in tasks from Notion…" })); syncMutation.mutate({ projectIntegrationId: mapping.id, projectId: mapping.project_id }); }}
                              size="sm"
                              variant="outline"
                            >
                              <RefreshCw aria-hidden="true" />Sync now
                            </Button>
                          )}
                          key={mapping.id}
                          meta={(
                            <>
                              <Status tone={state.tone}>{state.label}</Status>
                              {database && <span>With {database} in Notion</span>}
                              <span>{mapping.last_successful_sync_at ? <>Synced <TimeAgo value={mapping.last_successful_sync_at} /></> : "Not synced yet"}</span>
                            </>
                          )}
                          note={mapping.safe_error_code ? <span className="text-danger">{problemText(mapping.safe_error_code, "The last sync didn't finish.")}</span> : undefined}
                          tile={<AppTile icon={<Database />} size="sm" />}
                          title={projectName(mapping.project_id)}
                        >
                          {message && !message.startsWith(conflictFailure) && <p className="rounded-lg bg-muted px-3 py-2 text-13 text-pretty" role="status">{message}</p>}
                          {createReviewItems[mapping.id]?.map((item) => (
                            <Notice
                              action={(
                                <Button
                                  disabled={syncMutation.isPending}
                                  loading={retryCreateMutation.isPending && retryCreateMutation.variables?.operationId === item.operationId}
                                  onClick={() => retryCreateMutation.mutate({ operationId: item.operationId, projectIntegrationId: mapping.id, projectId: mapping.project_id })}
                                  size="sm"
                                  variant="outline"
                                >
                                  Send it again
                                </Button>
                              )}
                              key={item.operationId}
                              tone="warning"
                            >
                              ProjectOS couldn't tell whether “{item.title}” reached Notion. Look for it in Notion first, and send it again only if it isn't there.
                            </Notice>
                          ))}
                        </ItemRow>
                      );
                    })}
                  </List>
                )}

                {/* Open from the start when nothing is synced yet, since then it's the only thing to do here. */}
                <details className="group/new rounded-xl border bg-card shadow-xs" open={mappingsQuery.isSuccess && mappingsQuery.data.length === 0 ? true : undefined}>
                  <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-xl px-4 py-3.5 text-sm font-medium transition-colors hover:bg-muted/60 sm:px-5 [&::-webkit-details-marker]:hidden">
                    <Plus aria-hidden="true" className="size-4 text-subtle-foreground transition-transform group-open/new:rotate-45" />Sync a project with a Notion database
                  </summary>
                  <div className="grid gap-4 border-t p-4 sm:grid-cols-2 sm:p-5">
                    <Field label="Project">
                      {(control) => (
                        <Select {...control} disabled={sourcesQuery.isFetching} onChange={(event) => { saveMappingMutation.reset(); setSelectedProjectId(event.target.value); setSelectedSourceId(""); setFieldMapping({}); }} value={effectiveProjectId}>
                          <option value="">Choose a project</option>
                          {activeProjects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                        </Select>
                      )}
                    </Field>
                    <Field label="Notion workspace">
                      {(control) => (
                        <Select {...control} disabled={sourcesQuery.isFetching} onChange={(event) => { saveMappingMutation.reset(); setSelectedConnectionId(event.target.value); setSelectedSourceId(""); setFieldMapping({}); }} value={selectedConnectionId}>
                          <option value="">Choose a workspace</option>
                          {connectedNotion.map((connection) => <option key={connection.id} value={connection.id}>{accountName(connection)}</option>)}
                        </Select>
                      )}
                    </Field>
                    <Field
                      aside={selectedSourceValue ? (
                        <Button className="-my-1.5" disabled={sourcesQuery.isFetching} onClick={() => void reloadSourceProperties()} size="sm" variant="ghost">
                          <RefreshCw aria-hidden="true" className={cn(sourcesQuery.isFetching && "animate-spin")} />Load columns again
                        </Button>
                      ) : undefined}
                      className="sm:col-span-2"
                      label="Database"
                    >
                      {(control) => (
                        <Select {...control} disabled={!selectedConnectionId || !effectiveProjectId || sourcesQuery.isLoading || sourcesQuery.isFetching} onChange={(event) => chooseSource(event.target.value)} value={selectedSourceId}>
                          <option value="">{sourcesQuery.isLoading ? "Loading databases…" : "Choose a database"}</option>
                          {sources.map((source) => <option key={source.id} value={source.id}>{source.name === source.databaseName ? source.name : `${source.name} (in ${source.databaseName})`}</option>)}
                        </Select>
                      )}
                    </Field>
                    {sourcesQuery.isError && (
                      <Notice action={<Button disabled={sourcesQuery.isFetching} onClick={() => void sourcesQuery.refetch()} size="sm" variant="outline">Try again</Button>} className="sm:col-span-2" tone="danger">
                        Couldn't load the databases. Check this Notion workspace has shared a database with ProjectOS.
                      </Notice>
                    )}
                    {sources.length === 0 && sourcesQuery.isSuccess && <p className="text-13 text-muted-foreground sm:col-span-2">This Notion workspace hasn't shared any databases with ProjectOS yet.</p>}
                    {selectedSourceValue && (
                      <fieldset className="sm:col-span-2">
                        <legend className="text-13 font-semibold">Which column holds each detail</legend>
                        <div className="mt-3 grid gap-4 sm:grid-cols-2">
                          {mappingFields.map((field) => {
                            const current = fieldMapping[field.key] ?? "";
                            const choices = propertyChoices.get(field.key) ?? [];
                            const usedElsewhere = Object.entries(fieldMapping).filter(([key, value]) => key !== field.key && value).map(([, value]) => value);
                            return (
                              <Field
                                hint={field.key === "sync_marker" ? "A text column ProjectOS fills in, so it can find the tasks it adds to Notion. Needed to add tasks there." : undefined}
                                key={field.key}
                                label={field.label}
                                optional={!field.required}
                              >
                                {(control) => (
                                  <Select {...control} disabled={sourcesQuery.isFetching} onChange={(event) => setFieldMapping((currentMapping) => ({ ...currentMapping, [field.key]: event.target.value || undefined }))} value={current}>
                                    <option value="">{field.required ? "Choose a column" : "Don't sync"}</option>
                                    {choices.map((property) => <option disabled={usedElsewhere.includes(property.id)} key={property.id} value={property.id}>{property.name}</option>)}
                                  </Select>
                                )}
                              </Field>
                            );
                          })}
                        </div>
                      </fieldset>
                    )}
                    {saveMappingMutation.isError && <Notice className="sm:col-span-2" tone="danger">{saveMappingErrorText}</Notice>}
                    <div className="sm:col-span-2">
                      <Button disabled={!selectedSourceValue || !fieldMapping.title || sourcesQuery.isFetching} loading={saveMappingMutation.isPending} onClick={() => saveMappingMutation.mutate()}>Save</Button>
                    </div>
                  </div>
                </details>
              </div>
            </Section>
          )}
        </div>
      </div>

      <div hidden={view !== "gmail"}>
        <AppHeader app="gmail" />
        {notices}
        {brokenAccounts("gmail", "Gmail")}
        <GoogleGmailPanel accountControls={accountControls} />
      </div>

      <div hidden={view !== "google-calendar"}>
        <AppHeader app="google-calendar" />
        {notices}
        {brokenAccounts("google_calendar", "Google Calendar")}
        <GoogleCalendarPanel accountControls={accountControls} />
      </div>

      <div hidden={view !== "whatsapp"}>
        <AppHeader app="whatsapp" />
        {notices}
        <WhatsAppImportPanel />
      </div>
    </Page>
  );
}

const taskStatus = (value: string | null | undefined) => (value ? statusLabels[value as keyof typeof statusLabels] ?? value.replaceAll("_", " ") : "Not set");
const taskPriority = (value: string | null | undefined) => (value ? priorityLabels[value as keyof typeof priorityLabels] ?? value : "Not set");

function tallyCounts(pages: { index_status: string }[]) {
  const of = (...states: string[]) => pages.filter((page) => states.includes(page.index_status)).length;
  return { ready: of("indexed"), reading: of("queued", "indexing"), failed: of("failed"), notAdded: of("not_indexed") };
}

function tally(pages: { index_status: string }[]) {
  const { ready, reading, failed, notAdded } = tallyCounts(pages);
  const facts = [
    ...(ready > 0 ? [`${ready} ready`] : []),
    ...(reading > 0 ? [`${reading} being read`] : []),
    ...(failed > 0 ? [`${failed} couldn't be read`] : []),
    ...(notAdded > 0 ? [`${notAdded} not added yet`] : []),
  ];
  return facts.length > 0 ? `${listOf(facts)}.` : undefined;
}

type VersionFacts = { title: string; status: string; priority: string; due: string };

/** One side of a task that changed in two places, with what differs from the other side in bold. */
function Version({ heading, facts, other, action }: { heading: string; facts: VersionFacts | null; other: VersionFacts | null; action: ReactNode }) {
  const rows: [string, keyof VersionFacts][] = [
    ...(facts && other && facts.title !== other.title ? [["Title", "title"] as [string, keyof VersionFacts]] : []),
    ["Status", "status"],
    ["Priority", "priority"],
    ["Due", "due"],
  ];
  return (
    <div className="flex flex-col rounded-lg border bg-card p-3.5">
      <p className="text-xs font-semibold text-muted-foreground">{heading}</p>
      {facts ? (
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-13">
          {rows.map(([label, key]) => {
            const differs = other !== null && other[key] !== facts[key];
            return (
              <Fragment key={key}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className={cn("wrap-anywhere", differs ? "font-semibold text-foreground" : "text-muted-foreground")}>
                  {facts[key]}{differs && <span className="sr-only"> (different)</span>}
                </dd>
              </Fragment>
            );
          })}
        </dl>
      ) : (
        <p className="mt-2 text-13 text-pretty text-muted-foreground">Notion's current version couldn't be shown. Keeping it fetches the latest from Notion first.</p>
      )}
      <div className="mt-auto pt-3">{action}</div>
    </div>
  );
}

/** How adding many pages at once is going, and what happened once it's done. */
function SetupProgress({ progress, running, className }: { progress: BulkKnowledgeProgress; running: boolean; className?: string }) {
  const share = progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0;
  const failedDatabases = progress.failedDatabases.length;
  return (
    <div aria-live="polite" className={cn("rounded-lg border bg-muted/60 p-3.5", className)} role="status">
      <p className="flex items-center gap-2 text-sm font-medium">
        {running && <Spinner className="text-brand" />}
        {setupHeadline(progress)}
      </p>
      {progress.phase === "indexing" && (
        <div aria-hidden="true" className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-secondary">
          <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${share}%` }} />
        </div>
      )}
      <MetaList className="mt-2 text-13 text-muted-foreground">
        <span>{count(progress.discovered, "page")} found{progress.databases > 0 ? ` in ${count(progress.databases, "database")}` : ""}</span>
        <span>{progress.ready} ready</span>
        {progress.pending > 0 && <span>{progress.pending} still being read</span>}
        {progress.failed > 0 && <span>{progress.failed} couldn't be read</span>}
      </MetaList>
      {running && progress.phase === "indexing" && progress.currentTitle && <p className="mt-1 truncate text-13 text-muted-foreground">Now reading “{progress.currentTitle}”</p>}
      {progress.message && <p className="mt-2 text-13 font-medium text-danger">{progress.message}</p>}
      {failedDatabases > 0 && (
        <p className="mt-2 text-13 text-pretty text-muted-foreground">
          Couldn't list every page in {count(failedDatabases, "database")} ({listOf(progress.failedDatabases.slice(0, 3))}{failedDatabases > 3 ? ` and ${failedDatabases - 3} more` : ""}), so some pages may be missing.
        </p>
      )}
      {progress.truncated && <p className="mt-2 text-13 text-pretty text-muted-foreground">It stopped at 10,000 pages, so not every page was added.</p>}
    </div>
  );
}
