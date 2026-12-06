import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { GmailLogo } from "@/components/brand/app-logos";
import { Button } from "@/components/ui/button";
import { List, Section } from "@/components/ui/card";
import { confirmAction } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { SearchInput, Select } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { OpenLink } from "@/components/ui/open-link";
import { EmptyState, ErrorState, SkeletonList } from "@/components/ui/states";
import { Status } from "@/components/ui/status";
import { AppTile, ItemRow, type AccountControls } from "@/integrations/app-view";
import { itemState } from "@/integrations/integrations-model";
import { AccessLabel } from "@/knowledge/access-label";
import { describeAccess, sourceAccess } from "@/knowledge/knowledge-model";
import { count } from "@/lib/format";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";

type Connection = { id: string; account_name: string | null; owner_user_id: string | null; status: string };
type Thread = { id: string; title: string; snippet: string; messageCount: number };
type Resource = { id: string; connection_id: string; display_name: string; canonical_url: string | null; index_status: string };
type Grant = { id: string; resource_id: string; audience: "workspace" | "project"; project_id: string | null };

export function GoogleGmailPanel({ accountControls }: { accountControls?: AccountControls } = {}) {
  const { workspace, workspaceId, projects } = useWorkspace();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [connectionId, setConnectionId] = useState("");
  const [query, setQuery] = useState("");
  const [threads, setThreads] = useState<Thread[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [searched, setSearched] = useState<string | null>(null);
  const [audiences, setAudiences] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const connectionsQuery = useQuery({
    queryKey: ["gmail-connections", workspaceId], enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error: failure } = await getSupabaseClient().from("integration_connections")
        .select("id, account_name, owner_user_id, status")
        .eq("workspace_id", workspaceId!).eq("provider", "gmail").eq("status", "connected");
      if (failure) throw failure;
      return (data ?? []) as Connection[];
    },
  });
  const connections = connectionsQuery.data ?? [];
  const selectedId = connections.some((item) => item.id === connectionId) ? connectionId : connections[0]?.id ?? "";
  const selected = connections.find((item) => item.id === selectedId);
  const isOwner = selected?.owner_user_id === user?.id;

  const resourcesQuery = useQuery({
    queryKey: ["gmail-resources", workspaceId], enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error: failure } = await getSupabaseClient().from("integration_resources")
        .select("id, connection_id, display_name, canonical_url, index_status")
        .eq("workspace_id", workspaceId!).eq("resource_kind", "gmail_thread").eq("status", "available")
        .order("updated_at", { ascending: false }).limit(200);
      if (failure) throw failure;
      return (data ?? []) as Resource[];
    },
  });
  const resources = (resourcesQuery.data ?? []).filter((resource) => resource.connection_id === selectedId);
  const grantsQuery = useQuery({
    queryKey: ["gmail-grants", workspaceId], enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error: failure } = await getSupabaseClient().from("integration_resource_grants")
        .select("id, resource_id, audience, project_id").eq("workspace_id", workspaceId!);
      if (failure) throw failure;
      return (data ?? []) as Grant[];
    },
  });
  async function invoke(operation: string, extras: Record<string, unknown> = {}) {
    const { data, error: failure } = await getSupabaseClient().functions.invoke("google-gmail-api", {
      body: { workspaceId, connectionId: selectedId, operation, ...extras },
    });
    if (failure || data?.error) throw new Error(typeof data?.error === "string" ? data.error : "Gmail is unavailable.");
    return data as Record<string, unknown>;
  }
  async function connect() {
    if (!workspaceId) return;
    setBusy("connect"); setError("");
    try {
      const { data, error: failure } = await getSupabaseClient().functions.invoke("google-gmail-oauth-start", {
        body: { workspaceId },
      });
      if (failure || typeof data?.authorizationUrl !== "string") throw new Error("Gmail authorization could not start. Check OAuth setup.");
      window.location.assign(data.authorizationUrl);
    } catch { setError("Couldn't start connecting to Gmail. Try again in a moment."); setBusy(""); }
  }
  async function search(append = false) {
    if (!selectedId || !query.trim()) return;
    setBusy("search"); setError(""); setNotice("");
    try {
      const data = await invoke("search_threads", {
        query: query.trim(), ...(append && nextPageToken ? { pageToken: nextPageToken } : {}),
      });
      const found = Array.isArray(data.threads) ? data.threads as Thread[] : [];
      setThreads((current) => append ? [...current, ...found] : found);
      setNextPageToken(typeof data.nextPageToken === "string" ? data.nextPageToken : null);
      setSearched(query.trim());
    } catch { setError("Couldn't search Gmail. Try again in a moment."); }
    finally { setBusy(""); }
  }
  async function index(threadId: string) {
    setBusy(threadId); setError(""); setNotice("");
    try {
      const result = await invoke("index_thread", { threadId });
      setNotice(`“${result.title as string}” is added. Only you can ask about it until you share it.`);
      await queryClient.invalidateQueries({ queryKey: ["gmail-resources", workspaceId] });
    } catch { setError("Couldn't add the conversation. Try again."); }
    finally { setBusy(""); }
  }
  async function share(resource: Resource) {
    const selectedAudience = audiences[resource.id];
    if (!selectedAudience) return;
    setBusy(resource.id); setError("");
    const projectId = selectedAudience.startsWith("project:") ? selectedAudience.slice(8) : null;
    const { error: failure } = await getSupabaseClient().rpc("grant_integration_resource_access", {
      p_resource_id: resource.id, p_audience: projectId ? "project" : "workspace", p_project_id: projectId,
    });
    if (failure) setError("Couldn't share the conversation. Check you still manage this account and can open the project.");
    else {
      setNotice(`Shared “${resource.display_name}”. The people you chose can now ask about it.`);
      await queryClient.invalidateQueries({ queryKey: ["gmail-grants", workspaceId] });
    }
    setBusy("");
  }
  async function revoke(grant: Grant) {
    setBusy(grant.id); setError("");
    const { error: failure } = await getSupabaseClient().rpc("revoke_integration_resource_access", {
      p_resource_id: grant.resource_id, p_audience: grant.audience, p_project_id: grant.project_id,
    });
    if (failure) setError("Couldn't stop sharing the conversation. Try again.");
    else {
      setNotice("Stopped sharing the conversation. Saved answers that used it have been cleared.");
      await queryClient.invalidateQueries({ queryKey: ["gmail-grants", workspaceId] });
    }
    setBusy("");
  }
  async function remove(resource: Resource) {
    if (!(await confirmAction({
      title: "Remove this conversation from ProjectOS?",
      description: "ProjectOS deletes what it read from it, and nobody can ask about it any more. Nothing changes in Gmail.",
      confirmLabel: "Remove",
      tone: "danger",
    }))) return;
    setBusy(resource.id); setError("");
    const { error: failure } = await getSupabaseClient().rpc("revoke_integration_resource", {
      p_resource_id: resource.id, p_status: "deleted",
    });
    if (failure) setError("Couldn't remove the conversation. Try again.");
    else {
      setNotice("Removed the conversation, and deleted what ProjectOS read from it.");
      await queryClient.invalidateQueries({ queryKey: ["gmail-resources", workspaceId] });
    }
    setBusy("");
  }
  async function disconnect() {
    if (!selected || !(await confirmAction({
      title: "Disconnect Gmail?",
      description: `ProjectOS loses access to ${selected.account_name ?? "the account"}, so no more conversations can be added from it until you connect it again.`,
      confirmLabel: "Disconnect",
      tone: "danger",
    }))) return;
    setBusy("disconnect"); setError("");
    try {
      const result = await invoke("disconnect");
      setThreads([]); setNextPageToken(null); setSearched(null);
      setNotice(result.remoteRevoked === true ? "Gmail is disconnected, and Google has removed ProjectOS's access."
        : "Gmail is disconnected here. To be sure, you can also remove ProjectOS in your Google Account settings.");
      await queryClient.invalidateQueries({ queryKey: ["gmail-connections", workspaceId] });
    } catch { setError("Couldn't disconnect Gmail. Try again."); }
    finally { setBusy(""); }
  }

  const workspaceName = workspace?.name ?? "this workspace";
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? null;
  const connectButton = (more: boolean) => (
    <Button disabled={!workspaceId || Boolean(busy)} loading={busy === "connect"} onClick={() => void connect()} size={more ? "sm" : "md"} variant={more ? "outline" : "primary"}>
      {more && <Plus aria-hidden="true" />}{more ? "Connect another account" : "Connect Gmail"}
    </Button>
  );

  return (
    <div className="space-y-12">
      {(notice || error) && (
        <div className="space-y-3">
          {notice && <Notice onDismiss={() => setNotice("")} tone="success">{notice}</Notice>}
          {error && <Notice onDismiss={() => setError("")} tone="danger">{error}</Notice>}
        </div>
      )}

      <Section
        action={connections.length > 0 ? connectButton(true) : undefined}
        description="Mail stays private. ProjectOS keeps only the conversations you add, and you choose who can ask about each one."
        title="Account"
      >
        {connectionsQuery.isError ? (
          <ErrorState onRetry={() => void connectionsQuery.refetch()} retrying={connectionsQuery.isFetching} title="Your Gmail accounts didn't load" />
        ) : connectionsQuery.isLoading ? (
          <SkeletonList label="Loading accounts" rows={1} />
        ) : connections.length === 0 ? (
          <EmptyState action={connectButton(false)} icon={<GmailLogo />} title="Connect your Gmail account">
            Google asks you to allow read-only access. Nothing is shared with your team until you choose it here.
          </EmptyState>
        ) : (
          <>
            {connections.length > 1 && (
              <Field className="mb-3 max-w-sm" label="Account">
                {(control) => (
                  <Select {...control} onChange={(event) => { setConnectionId(event.target.value); setThreads([]); setSearched(null); }} value={selectedId}>
                    {connections.map((item) => <option key={item.id} value={item.id}>{item.account_name ?? "Gmail account"}</option>)}
                  </Select>
                )}
              </Field>
            )}
            <List>
              <ItemRow
                actions={(
                  <>
                    {accountControls?.(selectedId)}
                    {isOwner && <Button disabled={Boolean(busy)} loading={busy === "disconnect"} onClick={() => void disconnect()} size="sm" variant="ghost">Disconnect</Button>}
                  </>
                )}
                meta={(
                  <>
                    <Status tone="success">Connected</Status>
                    <span>{isOwner ? "Connected by you" : "Connected by a teammate"}</span>
                  </>
                )}
                note={isOwner ? undefined : "Only the person who connected this account can add conversations from it."}
                tile={<AppTile app="gmail" size="sm" />}
                title={selected?.account_name ?? "Gmail account"}
              />
            </List>
          </>
        )}
      </Section>

      {isOwner && (
        <Section description="Searching doesn't share anything. Add a conversation to let the assistant read it." title="Add conversations">
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void search(); }} role="search">
            <SearchInput
              aria-label="Search Gmail"
              containerClassName="min-w-0 flex-1"
              id="gmail-search"
              maxLength={200}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Subject or sender"
              value={query}
            />
            <Button disabled={Boolean(busy) || query.trim().length < 2} loading={busy === "search"} type="submit" variant="outline">Search</Button>
          </form>
          {threads.length > 0 && (
            <List className="mt-4">
              {threads.map((thread) => (
                <ItemRow
                  actions={<Button disabled={Boolean(busy)} loading={busy === thread.id} onClick={() => void index(thread.id)} size="sm" variant="outline">Add</Button>}
                  key={thread.id}
                  meta={<span>{count(thread.messageCount, "message")}</span>}
                  note={<span className="line-clamp-2">{thread.snippet}</span>}
                  tile={<AppTile icon={<Mail />} size="sm" />}
                  title={thread.title}
                />
              ))}
            </List>
          )}
          {searched !== null && threads.length === 0 && busy !== "search" && (
            <p className="mt-4 text-13 text-muted-foreground">No conversations match “{searched}”.</p>
          )}
          {nextPageToken && <Button className="mt-3" disabled={Boolean(busy)} onClick={() => void search(true)} size="sm" variant="outline">Show more</Button>}
        </Section>
      )}

      {selectedId && (
        <Section title="Conversations you've added">
          {resourcesQuery.isError ? (
            <ErrorState onRetry={() => void resourcesQuery.refetch()} retrying={resourcesQuery.isFetching} title="Your conversations didn't load" />
          ) : resourcesQuery.isLoading ? (
            <SkeletonList label="Loading conversations" rows={2} />
          ) : resources.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-muted-foreground sm:px-5">Conversations you add are listed here.</p>
          ) : (
            <List>
              {resources.map((resource) => {
                const grants = (grantsQuery.data ?? []).filter((grant) => grant.resource_id === resource.id);
                const state = itemState(resource.index_status);
                const access = sourceAccess({ manages: isOwner, personalToYou: isOwner, grants });
                return (
                  <ItemRow
                    actions={(
                      <>
                        {resource.canonical_url && <OpenLink app="Gmail" className="mr-2" title={resource.display_name} url={resource.canonical_url} />}
                        {isOwner && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button aria-label={`More for ${resource.display_name}`} disabled={Boolean(busy)} size="icon-sm" variant="ghost"><MoreHorizontal aria-hidden="true" /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent>
                              {grants.map((grant) => (
                                <DropdownMenuItem key={grant.id} onSelect={() => void revoke(grant)}>
                                  {grant.audience === "workspace" ? `Stop sharing with everyone in ${workspaceName}` : `Stop sharing with ${projectName(grant.project_id ?? "") ?? "the project"}`}
                                </DropdownMenuItem>
                              ))}
                              {grants.length > 0 && <DropdownMenuSeparator />}
                              <DropdownMenuItem onSelect={() => void remove(resource)} tone="danger"><Trash2 aria-hidden="true" />Remove from ProjectOS</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </>
                    )}
                    key={resource.id}
                    meta={(
                      <>
                        <Status pulse={state.busy} tone={state.tone}>{state.label}</Status>
                        <AccessLabel access={access} label={describeAccess(access, workspaceName, projectName)} />
                      </>
                    )}
                    tile={<AppTile icon={<Mail />} size="sm" />}
                    title={resource.display_name}
                  >
                    {isOwner && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Select
                          aria-label={`Share ${resource.display_name} with`}
                          containerClassName="w-auto min-w-0 max-w-full max-sm:flex-1"
                          controlSize="sm"
                          onChange={(event) => setAudiences((current) => ({ ...current, [resource.id]: event.target.value }))}
                          value={audiences[resource.id] ?? ""}
                        >
                          <option value="">Share with…</option>
                          <option value="workspace">Everyone in {workspaceName}</option>
                          <optgroup label="A project">
                            {projects.filter((project) => project.status === "active").map((project) => <option key={project.id} value={`project:${project.id}`}>{project.name}</option>)}
                          </optgroup>
                        </Select>
                        <Button disabled={Boolean(busy) || !audiences[resource.id]} loading={busy === resource.id} onClick={() => void share(resource)} size="sm" variant="outline">Share</Button>
                      </div>
                    )}
                  </ItemRow>
                );
              })}
            </List>
          )}
        </Section>
      )}
    </div>
  );
}
