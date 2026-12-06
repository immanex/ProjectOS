import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, MoreHorizontal, Plus, RefreshCw } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";
import { GoogleCalendarLogo } from "@/components/brand/app-logos";
import { Button } from "@/components/ui/button";
import { List, Section } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { EmptyState, ErrorState, SkeletonList } from "@/components/ui/states";
import { Status } from "@/components/ui/status";
import { AppTile, ItemRow, type AccountControls } from "@/integrations/app-view";
import { CalendarAgenda } from "@/integrations/calendar-view";
import { calendarAccessText, problemText } from "@/integrations/integrations-model";
import { AccessLabel } from "@/knowledge/access-label";
import { describeAccess, sourceAccess } from "@/knowledge/knowledge-model";

type Connection = { id: string; account_name: string | null; owner_user_id: string | null; status: string; connection_scope: string };
type CalendarResource = { id: string; connection_id: string; display_name: string; provider_resource_id: string; status: string; schema_snapshot: { access_role?: string; primary?: boolean; time_zone?: string | null } };
type Grant = { id: string; resource_id: string; audience: "workspace" | "project"; project_id: string | null };
type CalendarEvent = { id: string; summary: string; description: string | null; location: string | null; start: string | null; end: string | null; url: string | null; status: string };

export function GoogleCalendarPanel({ accountControls }: { accountControls?: AccountControls } = {}) {
  const { workspace, workspaceId, projects, role } = useWorkspace();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [connectionId, setConnectionId] = useState("");
  const [selectedCalendarId, setSelectedCalendarId] = useState("");
  const [audienceSelection, setAudienceSelection] = useState<Record<string, string>>({});
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyTimes, setBusyTimes] = useState<Array<{ start: string; end: string }> | null>(null);

  const connectionsQuery = useQuery({
    queryKey: ["google-calendar-connections", workspaceId], enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error: queryError } = await getSupabaseClient().from("integration_connections")
        .select("id, account_name, owner_user_id, status, connection_scope")
        .eq("workspace_id", workspaceId!).eq("provider", "google_calendar").eq("status", "connected");
      if (queryError) throw queryError;
      return (data ?? []) as Connection[];
    },
  });
  const connections = connectionsQuery.data ?? [];
  const effectiveConnectionId = connections.some((item) => item.id === connectionId) ? connectionId : connections[0]?.id ?? "";
  const selectedConnection = connections.find((item) => item.id === effectiveConnectionId);
  const canDiscover = selectedConnection?.owner_user_id === user?.id;

  const calendarsQuery = useQuery({
    queryKey: ["google-calendars", workspaceId], enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error: queryError } = await getSupabaseClient().from("integration_resources")
        .select("id, connection_id, display_name, provider_resource_id, status, schema_snapshot")
        .eq("workspace_id", workspaceId!).eq("resource_kind", "google_calendar").eq("status", "available")
        .order("display_name").limit(300);
      if (queryError) throw queryError;
      return (data ?? []) as CalendarResource[];
    },
  });
  const calendars = (calendarsQuery.data ?? []).filter((item) => item.connection_id === effectiveConnectionId);
  const selectedCalendar = calendars.find((item) => item.id === selectedCalendarId) ?? calendars[0];

  const grantsQuery = useQuery({
    queryKey: ["google-calendar-grants", workspaceId], enabled: Boolean(workspaceId),
    queryFn: async () => {
      const { data, error: queryError } = await getSupabaseClient().from("integration_resource_grants")
        .select("id, resource_id, audience, project_id").eq("workspace_id", workspaceId!);
      if (queryError) throw queryError;
      return (data ?? []) as Grant[];
    },
  });

  async function invoke(operation: string, body: Record<string, unknown>) {
    const { data, error: invokeError } = await getSupabaseClient().functions.invoke("google-calendar-api", {
      body: { workspaceId, operation, ...body },
    });
    if (invokeError || data?.error) throw new Error(typeof data?.error === "string" ? data.error : "Google Calendar is unavailable.");
    return data as Record<string, unknown>;
  }

  async function connect() {
    if (!workspaceId) return;
    setBusy("connect"); setError("");
    try {
      const { data, error: invokeError } = await getSupabaseClient().functions.invoke("google-calendar-oauth-start", {
        body: { workspaceId },
      });
      if (invokeError || typeof data?.authorizationUrl !== "string") throw new Error("Google Calendar authorization could not start. Check the OAuth setup.");
      window.location.assign(data.authorizationUrl);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Authorization could not start."); setBusy(""); }
  }

  async function discover() {
    if (!effectiveConnectionId) return;
    setBusy("discover"); setError(""); setNotice("");
    try {
      const result = await invoke("discover_calendars", { connectionId: effectiveConnectionId });
      setNotice(`${Array.isArray(result.calendars) ? result.calendars.length : 0} calendars found. Choose a calendar below to view its events or share it.`);
      await queryClient.invalidateQueries({ queryKey: ["google-calendars", workspaceId] });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Calendar discovery failed."); }
    finally { setBusy(""); }
  }

  async function loadEvents(append = false) {
    if (!selectedCalendar) return;
    setBusy("events"); setError("");
    try {
      const now = new Date();
      const future = new Date(now.getTime() + 30 * 86_400_000);
      const result = await invoke("list_events", {
        resourceId: selectedCalendar.id,
        timeMin: now.toISOString(), timeMax: future.toISOString(),
        ...(append && nextPageToken ? { pageToken: nextPageToken } : {}),
      });
      const listed = Array.isArray(result.events) ? result.events as CalendarEvent[] : [];
      setEvents((current) => append ? [...current, ...listed] : listed);
      setNextPageToken(typeof result.nextPageToken === "string" ? result.nextPageToken : null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Events could not load."); }
    finally { setBusy(""); }
  }

  async function checkAvailability() {
    if (!selectedCalendar) return;
    setBusy("freebusy"); setError("");
    try {
      const now = new Date();
      const future = new Date(now.getTime() + 7 * 86_400_000);
      const result = await invoke("freebusy", {
        resourceId: selectedCalendar.id, timeMin: now.toISOString(), timeMax: future.toISOString(),
      });
      setBusyTimes(Array.isArray(result.busy) ? result.busy as Array<{ start: string; end: string }> : []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Availability could not load."); }
    finally { setBusy(""); }
  }

  async function share(calendar: CalendarResource) {
    const selected = audienceSelection[calendar.id];
    if (!selected) return;
    setBusy(calendar.id); setError("");
    const audience = selected.startsWith("project:") ? "project" : "workspace";
    const projectId = selected.startsWith("project:") ? selected.slice(8) : null;
    const { error: grantError } = await getSupabaseClient().rpc("grant_integration_resource_access", {
      p_resource_id: calendar.id, p_audience: audience, p_project_id: projectId,
    });
    if (grantError) setError("Calendar access could not be granted. Confirm you own the connection and can access the project.");
    else {
      setNotice(`${calendar.display_name} access updated. Calendar viewing does not grant event editing.`);
      await queryClient.invalidateQueries({ queryKey: ["google-calendar-grants", workspaceId] });
    }
    setBusy("");
  }

  async function revoke(grant: Grant) {
    setBusy(grant.id); setError("");
    const { error: revokeError } = await getSupabaseClient().rpc("revoke_integration_resource_access", {
      p_resource_id: grant.resource_id, p_audience: grant.audience, p_project_id: grant.project_id,
    });
    if (revokeError) setError("Calendar access could not be revoked.");
    else {
      setNotice("Calendar share revoked. Saved AI answers using this source were invalidated.");
      await queryClient.invalidateQueries({ queryKey: ["google-calendar-grants", workspaceId] });
    }
    setBusy("");
  }

  async function disconnect() {
    if (!selectedConnection || !window.confirm(`Disconnect Google Calendar account ${selectedConnection.account_name ?? "this account"}?`)) return;
    setBusy("disconnect"); setError("");
    try {
      const result = await invoke("disconnect", { connectionId: selectedConnection.id });
      setEvents([]); setBusyTimes(null);
      setNotice(result.remoteRevoked === true
        ? "Google Calendar disconnected and its Google authorization revoked."
        : "Google Calendar disconnected locally. You can also remove ProjectOS access in your Google Account.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["google-calendar-connections", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["google-calendars", workspaceId] }),
      ]);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Disconnect failed."); }
    finally { setBusy(""); }
  }

  const workspaceName = workspace?.name ?? "this workspace";
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? null;
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // The messages above are written for people, but a code can still come back from Google Calendar's function.
  const shownError = /^[a-z0-9_]+$/i.test(error) ? problemText(error, "Google Calendar didn't respond. Try again in a moment.") : error;
  const connectButton = (another: boolean) => (
    <Button disabled={!workspaceId || Boolean(busy)} loading={busy === "connect"} onClick={() => void connect()} size={another ? "sm" : "md"} variant={another ? "outline" : "primary"}>
      {another && busy !== "connect" && <Plus aria-hidden="true" />}
      {another ? "Connect another account" : "Connect Google Calendar"}
    </Button>
  );

  return (
    <div className="space-y-12">
      {(notice || error) && (
        <div className="space-y-3">
          {notice && <Notice onDismiss={() => setNotice("")} tone="success">{notice}</Notice>}
          {error && <Notice onDismiss={() => setError("")} tone="danger">{shownError}</Notice>}
        </div>
      )}

      <Section
        action={connections.length > 0 ? connectButton(true) : undefined}
        description="Calendars stay private until you share one. The assistant reads events from Google when someone asks, and keeps nothing."
        title="Account"
      >
        {connectionsQuery.isError ? (
          <ErrorState onRetry={() => void connectionsQuery.refetch()} retrying={connectionsQuery.isFetching} title="Your calendar accounts didn't load" />
        ) : connectionsQuery.isLoading ? (
          <SkeletonList label="Loading accounts" rows={1} />
        ) : connections.length === 0 ? (
          <EmptyState action={connectButton(false)} icon={<GoogleCalendarLogo />} title="Connect your Google Calendar">
            Google asks you to let ProjectOS use your calendars. Nothing is shared with your team until you choose it here.
          </EmptyState>
        ) : (
          <>
            {connections.length > 1 && (
              <Field className="mb-3 max-w-sm" label="Account">
                {(control) => (
                  <Select {...control} onChange={(event) => { setConnectionId(event.target.value); setSelectedCalendarId(""); setEvents([]); setBusyTimes(null); }} value={effectiveConnectionId}>
                    {connections.map((item) => <option key={item.id} value={item.id}>{item.account_name ?? "Google account"}</option>)}
                  </Select>
                )}
              </Field>
            )}
            {selectedConnection && (
              <List>
                <ItemRow
                  actions={(
                    <>
                      {accountControls?.(selectedConnection.id)}
                      {canDiscover && <Button disabled={Boolean(busy)} loading={busy === "disconnect"} onClick={() => void disconnect()} size="sm" variant="ghost">Disconnect</Button>}
                    </>
                  )}
                  meta={(
                    <>
                      <Status tone="success">Connected</Status>
                      <span>{canDiscover ? "Connected by you" : selectedConnection.connection_scope === "shared" ? "Managed by workspace admins" : "Connected by a teammate"}</span>
                    </>
                  )}
                  tile={<AppTile app="google-calendar" size="sm" />}
                  title={selectedConnection.account_name ?? "Google account"}
                />
              </List>
            )}
          </>
        )}
      </Section>

      {selectedConnection && (
        <Section
          action={canDiscover ? (
            <Button disabled={Boolean(busy)} loading={busy === "discover"} onClick={() => void discover()} size="sm" variant="outline">
              {busy !== "discover" && <RefreshCw aria-hidden="true" />}
              {calendars.length > 0 ? "Find calendars again" : "Find calendars"}
            </Button>
          ) : undefined}
          description="Share a calendar so people can ask the assistant about its events. Sharing lets them see events, not change them."
          title="Calendars"
        >
          {calendarsQuery.isError ? (
            <ErrorState onRetry={() => void calendarsQuery.refetch()} retrying={calendarsQuery.isFetching} title="The calendars didn't load" />
          ) : calendarsQuery.isLoading ? (
            <SkeletonList label="Loading calendars" rows={2} />
          ) : calendars.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-muted-foreground sm:px-5">
              {canDiscover ? "Choose Find calendars to list the calendars in this account." : "The person who connected this account hasn't listed its calendars yet."}
            </p>
          ) : (
            <List>
              {calendars.map((calendar) => {
                const calendarGrants = (grantsQuery.data ?? []).filter((grant) => grant.resource_id === calendar.id);
                const canManage = calendar.connection_id === selectedConnection?.id
                  && (selectedConnection?.connection_scope === "personal" && selectedConnection.owner_user_id === user?.id
                    || selectedConnection?.connection_scope === "shared" && (role === "owner" || role === "admin"));
                const access = sourceAccess({ manages: canManage, personalToYou: selectedConnection.connection_scope === "personal" && canDiscover, grants: calendarGrants });
                const zone = calendar.schema_snapshot.time_zone;
                const viewing = selectedCalendar?.id === calendar.id;
                return (
                  <ItemRow
                    actions={(
                      <>
                        <Button aria-current={viewing ? "true" : undefined} onClick={() => { setSelectedCalendarId(calendar.id); setEvents([]); setBusyTimes(null); }} size="sm" variant={viewing ? "secondary" : "outline"}>
                          {viewing ? "Viewing" : "View events"}
                        </Button>
                        {canManage && calendarGrants.length > 0 && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button aria-label={`More for ${calendar.display_name}`} disabled={Boolean(busy)} size="icon-sm" variant="ghost"><MoreHorizontal aria-hidden="true" /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent>
                              {calendarGrants.map((grant) => (
                                <DropdownMenuItem key={grant.id} onSelect={() => void revoke(grant)}>
                                  {grant.audience === "workspace" ? `Stop sharing with everyone in ${workspaceName}` : `Stop sharing with ${projectName(grant.project_id ?? "") ?? "the project"}`}
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </>
                    )}
                    key={calendar.id}
                    meta={(
                      <>
                        {calendar.schema_snapshot.primary && <span>Main calendar</span>}
                        {canDiscover && <span>{calendarAccessText(calendar.schema_snapshot.access_role)}</span>}
                        <AccessLabel access={access} label={describeAccess(access, workspaceName, projectName)} />
                        {zone && zone !== deviceZone && <span>{zone.replaceAll("_", " ")} time</span>}
                      </>
                    )}
                    tile={<AppTile icon={<CalendarDays />} size="sm" />}
                    title={calendar.display_name}
                  >
                    {canManage && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Select
                          aria-label={`Share ${calendar.display_name} with`}
                          containerClassName="w-auto min-w-0 max-w-full max-sm:flex-1"
                          controlSize="sm"
                          onChange={(event) => setAudienceSelection((current) => ({ ...current, [calendar.id]: event.target.value }))}
                          value={audienceSelection[calendar.id] ?? ""}
                        >
                          <option value="">Share with…</option>
                          <option value="workspace">Everyone in {workspaceName}</option>
                          <optgroup label="A project">
                            {projects.filter((project) => project.status === "active").map((project) => <option key={project.id} value={`project:${project.id}`}>{project.name}</option>)}
                          </optgroup>
                        </Select>
                        <Button disabled={!audienceSelection[calendar.id] || Boolean(busy)} loading={busy === calendar.id} onClick={() => void share(calendar)} size="sm" variant="outline">Share</Button>
                      </div>
                    )}
                  </ItemRow>
                );
              })}
            </List>
          )}
        </Section>
      )}

      {selectedCalendar && (
        <Section description="The next 30 days, read from Google Calendar when you ask." id="calendar-events" title={selectedCalendar.display_name}>
          <CalendarAgenda
            busy={busy}
            busyTimes={busyTimes}
            events={events}
            failed={Boolean(error)}
            hasMore={Boolean(nextPageToken)}
            key={selectedCalendar.id}
            onCheckBusy={() => void checkAvailability()}
            onLoadEvents={() => void loadEvents()}
            onMoreEvents={() => void loadEvents(true)}
          />
        </Section>
      )}
    </div>
  );
}
