import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Check, ChevronDown, LoaderCircle, Plug, RefreshCw, ShieldCheck, Unplug } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";

type Connection = {
  id: string;
  provider: string;
  account_name: string | null;
  status: string;
  connected_at: string | null;
  last_sync_at: string | null;
  safe_error_code: string | null;
};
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

const panelClass = "overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]";
const buttonClass = "inline-flex items-center justify-center gap-2 rounded-lg bg-[#7868f9] px-3.5 py-2.5 text-xs font-bold text-white transition hover:bg-[#897afb] disabled:cursor-not-allowed disabled:opacity-50";
const selectClass = "mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc] outline-none focus:border-[#8b77ff]";

export default function IntegrationsPage() {
  const { workspace, workspaceId, role, projects } = useWorkspace();
  const canManage = role === "owner" || role === "admin";
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [notice, setNotice] = useState(() => (location.state as { notionConnected?: boolean } | null)?.notionConnected
    ? "Notion connected. Select a project and data source to set up task synchronization."
    : "");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [selectedConnectionId, setSelectedConnectionId] = useState("");
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const [fieldMapping, setFieldMapping] = useState<Partial<Record<FieldName, string>>>({});
  const [syncMessage, setSyncMessage] = useState<Record<string, string>>({});
  const [createReviewItems, setCreateReviewItems] = useState<Record<string, CreateReviewItem[]>>({});

  useEffect(() => {
    const routeState = location.state as { notionConnected?: boolean } | null;
    if (routeState?.notionConnected) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, location.state, navigate]);

  const activeProjects = useMemo(() => projects.filter((project) => project.status === "active"), [projects]);
  const effectiveProjectId = selectedProjectId || activeProjects[0]?.id || "";

  const connectionsQuery = useQuery({
    queryKey: ["integration-connections", workspaceId],
    enabled: Boolean(workspaceId && canManage),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("integration_connections")
        .select("id, provider, account_name, status, connected_at, last_sync_at, safe_error_code")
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

  const connectMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await getSupabaseClient().functions.invoke("notion-oauth-start", { body: { workspaceId } });
      if (error || !data?.authorizationUrl) throw new Error("NOTION_CONNECT_FAILED");
      return data.authorizationUrl as string;
    },
    onSuccess: (authorizationUrl) => window.location.assign(authorizationUrl),
  });

  const disconnectMutation = useMutation({
    mutationFn: async (connectionId: string) => {
      const { data, error } = await getSupabaseClient().functions.invoke("notion-disconnect", { body: { workspaceId, connectionId } });
      if (error || !data || data.error) throw new Error("NOTION_DISCONNECT_FAILED");
      return data as { remoteRevoked: boolean };
    },
    onSuccess: async (data) => {
      setNotice(data.remoteRevoked
        ? "Notion was disconnected and remote authorization was revoked. Imported tasks remain in their projects."
        : "Notion was disconnected locally. Remote authorization could not be confirmed; imported tasks remain in their projects.");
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
      if (error || !data || data.error || !data.projectIntegrationId) throw new Error("MAPPING_SAVE_FAILED");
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
      if (error || !data || data.error) throw new Error(data?.error ? String(data.error) : "SYNC_FAILED");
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
        [variables.projectIntegrationId]: `Sync did not finish: ${error.message.replaceAll("_", " ").toLocaleLowerCase()}. No pages were marked missing unless a complete query was received.`,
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
    setSelectedSourceId(value);
    setFieldMapping({});
    setNotice("");
  }

  return (
    <div className="mx-auto max-w-5xl">
      <section className="mb-7">
        <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Connected workspace</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">Integrations</h1>
        <p className="mt-2 text-sm leading-6 text-[#8f9eb8]">Connect Notion to import mapped task data and sync approved local changes for {workspace?.name ?? "this workspace"}.</p>
      </section>
      {notice && <p className="mb-5 rounded-lg border border-[#294f48] bg-[#142b2a] px-4 py-3 text-sm text-[#a6e4d1]" role="status">{notice}</p>}
      {!canManage && <div className="mb-5 flex gap-3 rounded-xl border border-[#35445c] bg-[#172137] p-4 text-xs leading-5 text-[#aebbd2]"><ShieldCheck className="shrink-0 text-[#9c8dff]" size={17} /><p>Only workspace owners and admins can view or manage integration connections.</p></div>}

      <section className={`${panelClass} mb-6`}>
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#27344a] px-5 py-4">
          <div className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-lg bg-[#29264c] text-[#aba2ff]"><Plug size={17} /></span><div><h2 className="text-sm font-bold text-[#eff4ff]">Workspace connections</h2><p className="mt-1 text-xs text-[#8190a9]">OAuth tokens are encrypted and remain server-side.</p></div></div>
          {canManage && <button className={buttonClass} disabled={connectMutation.isPending || !workspaceId} onClick={() => { setNotice(""); connectMutation.mutate(); }} type="button"><ArrowUpRight size={15} />{connectMutation.isPending ? "Starting…" : "Connect Notion"}</button>}
        </header>
        <div className="p-5">
          {!canManage && <p className="text-sm text-[#8c9ab2]">Connection details are not available for your workspace role.</p>}
          {canManage && connectionsQuery.isLoading && <p className="text-sm text-[#8c9ab2]" role="status">Loading connections…</p>}
          {canManage && connectionsQuery.isError && <p className="text-sm text-[#ffb9c6]" role="alert">Connections couldn't load. <button className="font-bold underline" onClick={() => void connectionsQuery.refetch()} type="button">Retry</button></p>}
          {connectMutation.isError && <p className="mt-3 text-sm text-[#ffb9c6]" role="alert">Notion authorization could not start. Check the integration configuration and try again.</p>}
          {disconnectMutation.isError && <p className="mt-3 text-sm text-[#ffb9c6]" role="alert">The Notion connection could not be removed.</p>}
          {canManage && !connectionsQuery.isLoading && !connectionsQuery.isError && (connectionsQuery.data?.length ?? 0) === 0 && <div className="rounded-lg border border-dashed border-[#34435d] py-10 text-center"><Plug className="mx-auto text-[#8e80e9]" size={23} /><p className="mt-3 text-sm font-semibold text-white">No integrations connected</p><p className="mt-1 text-xs text-[#8c9ab2]">Connect a Notion workspace to choose its data sources.</p></div>}
          {canManage && connectionsQuery.data?.map((connection) => (
            <article className="flex flex-wrap items-center justify-between gap-4 border-b border-[#263246] py-4 last:border-0" key={connection.id}>
              <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold capitalize text-white">{connection.provider}</p>{connection.account_name && <p className="truncate text-sm text-[#b9c5d8]">{connection.account_name}</p>}<span className={`rounded-full px-2.5 py-1 text-[10px] font-bold capitalize ${connection.status === "connected" ? "bg-[#183c37] text-[#8bd8c7]" : connection.status === "error" ? "bg-[#482834] text-[#ffb9c6]" : "bg-[#303846] text-[#abb5c6]"}`}>{connection.status}</span></div><p className="mt-1 text-xs text-[#8190a9]">{connection.last_sync_at ? `Last sync ${new Date(connection.last_sync_at).toLocaleString()}` : "No completed sync yet"}{connection.safe_error_code ? ` · ${connection.safe_error_code.replaceAll("_", " ")}` : ""}</p></div>
              {connection.provider === "notion" && connection.status !== "disconnected" && <button className="inline-flex items-center gap-2 rounded-lg border border-[#4b3644] px-3 py-2 text-xs font-semibold text-[#f1c1cc] hover:bg-[#321e2a] disabled:opacity-50" disabled={disconnectMutation.isPending} onClick={() => disconnectMutation.mutate(connection.id)} type="button"><Unplug size={14} />Disconnect</button>}
            </article>
          ))}
        </div>
      </section>

      {canManage && <section className={`${panelClass} mb-6`}>
        <header className="border-b border-[#27344a] px-5 py-4"><h2 className="text-sm font-bold text-[#eff4ff]">Map a project task source</h2><p className="mt-1 text-xs leading-5 text-[#8190a9]">Choose properties by Notion property identity. Unsupported values will stop a sync before local records change.</p></header>
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <label className="block text-xs font-semibold text-[#b7c5d8]">Project<select aria-label="Project" className={selectClass} value={effectiveProjectId} onChange={(event) => { setSelectedProjectId(event.target.value); setSelectedSourceId(""); setFieldMapping({}); }}><option value="">Choose a project</option>{activeProjects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
          <label className="block text-xs font-semibold text-[#b7c5d8]">Notion connection<select aria-label="Notion connection" className={selectClass} value={selectedConnectionId} onChange={(event) => { setSelectedConnectionId(event.target.value); setSelectedSourceId(""); setFieldMapping({}); }}><option value="">Choose a connection</option>{connectedNotion.map((connection) => <option key={connection.id} value={connection.id}>{connection.account_name || "Notion workspace"}</option>)}</select></label>
          <label className="block text-xs font-semibold text-[#b7c5d8] sm:col-span-2">Data source<select aria-label="Notion data source" className={selectClass} disabled={!selectedConnectionId || !effectiveProjectId || sourcesQuery.isLoading} value={selectedSourceId} onChange={(event) => chooseSource(event.target.value)}><option value="">{sourcesQuery.isLoading ? "Loading data sources…" : "Choose a data source"}</option>{sources.map((source) => <option key={source.id} value={source.id}>{source.databaseName} · {source.name}</option>)}</select></label>
          {sourcesQuery.isError && <p className="sm:col-span-2 text-xs text-[#ffb9c6]" role="alert">Data sources couldn't load. Confirm the Notion connection has access to a database and retry by changing the connection.</p>}
          {sources.length === 0 && sourcesQuery.isSuccess && <p className="sm:col-span-2 text-xs text-[#8190a9]">No accessible Notion data sources were found for this integration.</p>}
          {selectedSourceValue && <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
            {mappingFields.map((field) => {
              const current = fieldMapping[field.key] ?? "";
              const choices = propertyChoices.get(field.key) ?? [];
              const usedElsewhere = Object.entries(fieldMapping).filter(([key, value]) => key !== field.key && value).map(([, value]) => value);
              return <label className="block text-xs font-semibold text-[#b7c5d8]" key={field.key}>{field.label}{field.required && <span className="ml-1 text-[#ffb9c6]">Required</span>}<span className="relative block"><select aria-label={`Notion property for ${field.label}`} className={selectClass} value={current} onChange={(event) => setFieldMapping((currentMapping) => ({ ...currentMapping, [field.key]: event.target.value || undefined }))}><option value="">{field.required ? "Choose a title property" : "Not mapped"}</option>{choices.map((property) => <option disabled={usedElsewhere.includes(property.id)} key={property.id} value={property.id}>{property.name} ({property.type})</option>)}</select><ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-5 text-[#8491a8]" size={14} /></span></label>;
            })}
          </div>}
          {saveMappingMutation.isError && <p className="sm:col-span-2 text-xs text-[#ffb9c6]" role="alert">The mapping could not be saved. The source schema may have changed; reload the data source and review the selected properties.</p>}
          <div className="sm:col-span-2"><button className={buttonClass} disabled={!selectedSourceValue || !fieldMapping.title || saveMappingMutation.isPending} onClick={() => saveMappingMutation.mutate()} type="button"><Check size={15} />{saveMappingMutation.isPending ? "Saving mapping…" : "Save project mapping"}</button></div>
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
  );
}
