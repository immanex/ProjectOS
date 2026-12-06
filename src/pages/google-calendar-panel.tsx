import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, MoreHorizontal, Plus, RefreshCw } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { count, eventTime, listOf } from "@/lib/format";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";
import { GoogleCalendarLogo } from "@/components/brand/app-logos";
import { Button } from "@/components/ui/button";
import { Card, List, Section } from "@/components/ui/card";
import { confirmAction } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { OpenLink } from "@/components/ui/open-link";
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
type UpdateDraft = { eventId: string; summary: string; description: string; location: string;
  startLocal: string; endLocal: string; reminder: string };
type UpdatePlan = { actionId: string; input: { summary: string; description: string | null;
  location: string | null; start_iso: string; end_iso: string; reminders_minutes: number[] | null };
  status: string; eventUrl?: string | null };

function localDateTime(value: string | null) {
  if (!value || !value.includes("T")) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/** "10 minutes before", "1 hour before", "1 day before". */
function reminderText(minutes: number) {
  if (minutes % 1440 === 0) return `${count(minutes / 1440, "day")} before`;
  if (minutes % 60 === 0) return `${count(minutes / 60, "hour")} before`;
  return `${count(minutes, "minute")} before`;
}

/** What the review card says at each step of a change. */
function updateHeading(status: string) {
  if (status === "succeeded") return "Google Calendar has the change";
  // "confirmed" here means the change was confirmed but never started, so Google Calendar wasn't asked.
  if (status === "failed" || status === "confirmed") return "The change wasn't made";
  if (status === "executing" || status === "reconciliation_required") return "Waiting for Google Calendar to confirm the change";
  return "Check the change before it's made";
}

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
  const [updateDraft, setUpdateDraft] = useState<UpdateDraft | null>(null);
  const [updatePlan, setUpdatePlan] = useState<UpdatePlan | null>(null);
  // Shown inside "Change an event", next to the form or the review, rather than at the top of the panel.
  const [updateError, setUpdateError] = useState("");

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
    if (invokeError || data?.error) throw new Error(typeof data?.error === "string" ? data.error : "Google Calendar didn't respond. Try again in a moment.");
    return data as Record<string, unknown>;
  }

  async function connect() {
    if (!workspaceId) return;
    setBusy("connect"); setError("");
    try {
      const { data, error: invokeError } = await getSupabaseClient().functions.invoke("google-calendar-oauth-start", {
        body: { workspaceId },
      });
      if (invokeError || typeof data?.authorizationUrl !== "string") throw new Error("Couldn't start connecting to Google Calendar. Try again in a moment.");
      window.location.assign(data.authorizationUrl);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn't start connecting to Google Calendar. Try again in a moment."); setBusy(""); }
  }

  async function discover() {
    if (!effectiveConnectionId) return;
    setBusy("discover"); setError(""); setNotice("");
    try {
      const result = await invoke("discover_calendars", { connectionId: effectiveConnectionId });
      setNotice(`Found ${count(Array.isArray(result.calendars) ? result.calendars.length : 0, "calendar")}. Choose one to see its events or share it.`);
      await queryClient.invalidateQueries({ queryKey: ["google-calendars", workspaceId] });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn't find calendars. Try again in a moment."); }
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
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn't load the events. Try again in a moment."); }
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
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn't check when it's busy. Try again in a moment."); }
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
    if (grantError) setError("Couldn't share the calendar. Check you still manage this account and can open the project.");
    else {
      setNotice("Shared the calendar. People can see its events, not change them.");
      await queryClient.invalidateQueries({ queryKey: ["google-calendar-grants", workspaceId] });
    }
    setBusy("");
  }

  async function revoke(grant: Grant) {
    setBusy(grant.id); setError("");
    const { error: revokeError } = await getSupabaseClient().rpc("revoke_integration_resource_access", {
      p_resource_id: grant.resource_id, p_audience: grant.audience, p_project_id: grant.project_id,
    });
    if (revokeError) setError("Couldn't stop sharing the calendar. Try again in a moment.");
    else {
      setNotice("Stopped sharing the calendar. Saved answers that used it have been cleared.");
      await queryClient.invalidateQueries({ queryKey: ["google-calendar-grants", workspaceId] });
    }
    setBusy("");
  }

  async function prepareUpdate() {
    if (!workspaceId || !selectedCalendar || !updateDraft) return;
    const start = new Date(updateDraft.startLocal);
    const end = new Date(updateDraft.endLocal);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
      setUpdateError("Choose when the event starts and ends. It has to end after it starts.");
      return;
    }
    setBusy("update-plan"); setUpdateError("");
    try {
      const remindersMinutes = updateDraft.reminder === "keep" ? null
        : updateDraft.reminder === "default" ? [] : [Number(updateDraft.reminder)];
      const { data, error: failure } = await getSupabaseClient().functions.invoke("calendar-action-update-plan", {
        body: { workspaceId, resourceId: selectedCalendar.id, eventId: updateDraft.eventId,
          summary: updateDraft.summary.trim(), description: updateDraft.description.trim(),
          location: updateDraft.location.trim(), startIso: start.toISOString(),
          endIso: end.toISOString(), remindersMinutes },
      });
      if (failure || !data?.actionId || !data?.input) {
        throw new Error(typeof data?.code === "string" ? data.code : "Couldn't prepare the change. Try again in a moment.");
      }
      setUpdatePlan({ actionId: data.actionId, input: data.input as UpdatePlan["input"],
        status: "pending_confirmation" });
      setUpdateDraft(null);
    } catch (cause) { setUpdateError(cause instanceof Error ? cause.message : "Couldn't prepare the change. Try again in a moment."); }
    finally { setBusy(""); }
  }

  async function refreshUpdateResult(actionId: string) {
    const { data } = await getSupabaseClient().from("external_action_requests")
      .select("status, result, safe_error_code").eq("id", actionId).maybeSingle();
    // While Google Calendar hasn't confirmed, the review card says so and offers Check again.
    if (!data) {
      setUpdatePlan((current) => current ? { ...current, status: "reconciliation_required" } : current);
      return;
    }
    const result = data.result as { event_url?: string | null } | null;
    setUpdatePlan((current) => current ? { ...current, status: data.status,
      eventUrl: result?.event_url ?? null } : current);
    if (data.status === "failed") setUpdateError(data.safe_error_code === "event_changed_since_review"
      ? "Someone changed this event in Google Calendar after you reviewed it, so nothing was changed. Choose it again to start over."
      : "Google Calendar didn't make the change.");
    // Confirmed but never started: nothing reached Google Calendar, and this review can't be used again.
    if (data.status === "confirmed") setUpdateError("The change didn't start, so nothing was changed. Choose the event again to start over.");
  }

  async function confirmUpdate(reconcile = false) {
    if (!updatePlan || busy) return;
    const actionId = updatePlan.actionId;
    setBusy("update-execute"); setUpdateError("");
    try {
      if (!reconcile) {
        const { error: confirmationError } = await getSupabaseClient().rpc("confirm_calendar_event_action", {
          p_action_id: actionId,
        });
        if (confirmationError) throw new Error("This review has expired, or your access to the calendar changed. Choose the event again to start over.");
      }
      const { data, error: failure } = await getSupabaseClient().functions.invoke("calendar-action-execute", {
        body: { actionId, operation: reconcile ? "reconcile" : "execute" },
      });
      if (!failure && data?.status === "succeeded") {
        setUpdatePlan((current) => current ? { ...current, status: "succeeded",
          eventUrl: typeof data.eventUrl === "string" ? data.eventUrl : null } : current);
        await loadEvents();
      } else await refreshUpdateResult(actionId);
    } catch (cause) {
      setUpdateError(cause instanceof Error ? cause.message : "Couldn't confirm the change. Try again in a moment.");
      await refreshUpdateResult(actionId);
    } finally { setBusy(""); }
  }

  async function disconnect() {
    if (!selectedConnection) return;
    if (!(await confirmAction({
      title: "Disconnect Google Calendar?",
      description: `ProjectOS loses access to ${selectedConnection.account_name ?? "the account"}, so it can't read or change its calendars until you connect it again.`,
      confirmLabel: "Disconnect",
      tone: "danger",
    }))) return;
    setBusy("disconnect"); setError("");
    try {
      const result = await invoke("disconnect", { connectionId: selectedConnection.id });
      setEvents([]); setBusyTimes(null);
      setNotice(result.remoteRevoked === true
        ? "Google Calendar is disconnected, and ProjectOS no longer has access to it."
        : "Google Calendar is disconnected here. To be sure, you can also remove ProjectOS in your Google Account settings.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["google-calendar-connections", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["google-calendars", workspaceId] }),
      ]);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn't disconnect Google Calendar. Try again in a moment."); }
    finally { setBusy(""); }
  }

  const workspaceName = workspace?.name ?? "this workspace";
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? null;
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // The messages above are written for people, but a code can still come back from Google Calendar's function.
  const shownError = /^[a-z0-9_]+$/i.test(error) ? problemText(error, "Google Calendar didn't respond. Try again in a moment.") : error;
  const shownUpdateError = /^[a-z0-9_]+$/i.test(updateError) ? problemText(updateError, "Couldn't prepare the change. Try again in a moment.") : updateError;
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
                  <Select {...control} onChange={(event) => { setConnectionId(event.target.value); setSelectedCalendarId(""); setEvents([]); setBusyTimes(null); setUpdateDraft(null); setUpdatePlan(null); setUpdateError(""); }} value={effectiveConnectionId}>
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
                        <Button aria-current={viewing ? "true" : undefined} onClick={() => { setSelectedCalendarId(calendar.id); setEvents([]); setBusyTimes(null); setUpdateDraft(null); setUpdatePlan(null); setUpdateError(""); }} size="sm" variant={viewing ? "secondary" : "outline"}>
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

      {selectedCalendar && canDiscover && ["owner", "writer"].includes(selectedCalendar.schema_snapshot.access_role ?? "") && (
        <Section
          description="Choose an upcoming event, make your changes, then check them before Google Calendar is updated."
          title="Change an event"
        >
          <Field className="max-w-md" hint={events.length === 0 ? "Choose Show upcoming events first." : undefined} label="Event">
            {(control) => (
              <Select
                {...control}
                onChange={(event) => {
                  const chosen = events.find((item) => item.id === event.target.value);
                  setUpdateDraft(chosen ? { eventId: chosen.id, summary: chosen.summary,
                    description: chosen.description ?? "", location: chosen.location ?? "",
                    startLocal: localDateTime(chosen.start), endLocal: localDateTime(chosen.end),
                    reminder: "keep" } : null);
                  setUpdatePlan(null);
                  setUpdateError("");
                }}
                value={updateDraft?.eventId ?? ""}
              >
                <option value="">Choose an event</option>
                {events.filter((event) => localDateTime(event.start) && localDateTime(event.end))
                  .map((event) => <option key={event.id} value={event.id}>{event.summary}, {eventTime(event.start!, event.end)}</option>)}
              </Select>
            )}
          </Field>

          {updateDraft && (
            <Card className="mt-4 p-5 sm:p-6">
              <form className="grid gap-5 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void prepareUpdate(); }}>
                <Field className="sm:col-span-2" label="Title">
                  {(control) => <Input {...control} maxLength={200} onChange={(event) => setUpdateDraft((current) => current ? { ...current, summary: event.target.value } : current)} required value={updateDraft.summary} />}
                </Field>
                <Field className="sm:col-span-2" label="Description" optional>
                  {(control) => <Textarea {...control} maxLength={5000} onChange={(event) => setUpdateDraft((current) => current ? { ...current, description: event.target.value } : current)} value={updateDraft.description} />}
                </Field>
                <Field className="sm:col-span-2" label="Location" optional>
                  {(control) => <Input {...control} maxLength={500} onChange={(event) => setUpdateDraft((current) => current ? { ...current, location: event.target.value } : current)} value={updateDraft.location} />}
                </Field>
                <Field label="Starts">
                  {(control) => <Input {...control} onChange={(event) => setUpdateDraft((current) => current ? { ...current, startLocal: event.target.value } : current)} required type="datetime-local" value={updateDraft.startLocal} />}
                </Field>
                <Field label="Ends">
                  {(control) => <Input {...control} onChange={(event) => setUpdateDraft((current) => current ? { ...current, endLocal: event.target.value } : current)} required type="datetime-local" value={updateDraft.endLocal} />}
                </Field>
                <Field label="Reminder">
                  {(control) => (
                    <Select {...control} onChange={(event) => setUpdateDraft((current) => current ? { ...current, reminder: event.target.value } : current)} value={updateDraft.reminder}>
                      <option value="keep">Keep the event's reminders</option>
                      <option value="default">Use the calendar's usual reminders</option>
                      <option value="10">10 minutes before</option>
                      <option value="30">30 minutes before</option>
                      <option value="60">1 hour before</option>
                      <option value="1440">1 day before</option>
                    </Select>
                  )}
                </Field>
                <div className="sm:col-span-2">
                  <Button disabled={Boolean(busy) || !updateDraft.summary.trim()} loading={busy === "update-plan"} type="submit">Review the change</Button>
                </div>
              </form>
            </Card>
          )}

          {updatePlan && (
            <Card className="mt-4 p-5 sm:p-6">
              <h3 aria-live="polite" className="text-sm font-semibold">{updateHeading(updatePlan.status)}</h3>
              <dl className="mt-3 grid gap-x-6 gap-y-2 text-13 sm:grid-cols-[7rem_1fr]">
                <dt className="text-muted-foreground">Title</dt>
                <dd className="font-medium wrap-anywhere">{updatePlan.input.summary}</dd>
                <dt className="text-muted-foreground">When</dt>
                <dd>{eventTime(updatePlan.input.start_iso, updatePlan.input.end_iso)}</dd>
                <dt className="text-muted-foreground">Where</dt>
                <dd>{updatePlan.input.location ?? "No location"}</dd>
                <dt className="text-muted-foreground">Reminders</dt>
                <dd>{updatePlan.input.reminders_minutes === null ? "The event's own" : updatePlan.input.reminders_minutes.length ? listOf(updatePlan.input.reminders_minutes.map(reminderText)) : "The calendar's usual"}</dd>
                {updatePlan.input.description && (
                  <>
                    <dt className="text-muted-foreground">Description</dt>
                    <dd className="whitespace-pre-line">{updatePlan.input.description}</dd>
                  </>
                )}
              </dl>
              {updatePlan.status === "pending_confirmation" && (
                <div className="mt-5 flex flex-wrap gap-2">
                  <Button disabled={Boolean(busy)} loading={busy === "update-execute"} onClick={() => void confirmUpdate()}>Change it in Google Calendar</Button>
                  <Button onClick={() => { setUpdatePlan(null); setUpdateError(""); }} variant="ghost">Cancel</Button>
                </div>
              )}
              {["executing", "reconciliation_required"].includes(updatePlan.status) && (
                <Notice
                  action={<Button disabled={Boolean(busy)} loading={busy === "update-execute"} onClick={() => void confirmUpdate(true)} size="sm" variant="outline">Check again</Button>}
                  className="mt-4"
                  tone="warning"
                >
                  Google Calendar hasn't confirmed the change yet. Check again before changing this event.
                </Notice>
              )}
              {updatePlan.status === "succeeded" && updatePlan.eventUrl && (
                <OpenLink app="Google Calendar" className="mt-4" title={updatePlan.input.summary} url={updatePlan.eventUrl} />
              )}
            </Card>
          )}

          {updateError && (
            <Notice className="mt-4" onDismiss={() => setUpdateError("")} tone="danger">{shownUpdateError}</Notice>
          )}
        </Section>
      )}
    </div>
  );
}


