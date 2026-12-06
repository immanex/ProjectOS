import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ExternalLink, LoaderCircle, RefreshCw, Unplug } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";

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

const buttonClass = "inline-flex items-center gap-2 rounded-lg bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50";
const selectClass = "rounded-lg border border-[#35445c] bg-[#0d1523] px-3 py-2 text-xs text-[#dce4f5]";

export function GoogleCalendarPanel() {
  const { workspaceId, projects, role } = useWorkspace();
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

  async function prepareUpdate() {
    if (!workspaceId || !selectedCalendar || !updateDraft) return;
    const start = new Date(updateDraft.startLocal);
    const end = new Date(updateDraft.endLocal);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
      setError("Choose a valid start and end time before reviewing the update.");
      return;
    }
    setBusy("update-plan"); setError("");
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
        throw new Error(typeof data?.code === "string" ? data.code : "The event update could not be prepared.");
      }
      setUpdatePlan({ actionId: data.actionId, input: data.input as UpdatePlan["input"],
        status: "pending_confirmation" });
      setUpdateDraft(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Update planning failed."); }
    finally { setBusy(""); }
  }

  async function refreshUpdateResult(actionId: string) {
    const { data } = await getSupabaseClient().from("external_action_requests")
      .select("status, result, safe_error_code").eq("id", actionId).maybeSingle();
    if (!data) {
      setUpdatePlan((current) => current ? { ...current, status: "reconciliation_required" } : current);
      setError("The update outcome is unclear. Check its result before making another change.");
      return;
    }
    const result = data.result as { event_url?: string | null } | null;
    setUpdatePlan((current) => current ? { ...current, status: data.status,
      eventUrl: result?.event_url ?? null } : current);
    if (data.status === "failed") setError(data.safe_error_code === "event_changed_since_review"
      ? "This event changed in Google Calendar after review. Reload it before editing."
      : "Google Calendar did not confirm the update.");
    if (["executing", "reconciliation_required"].includes(data.status)) {
      setError("The provider outcome needs verification. Use Check outcome before editing again.");
    }
  }

  async function confirmUpdate(reconcile = false) {
    if (!updatePlan || busy) return;
    const actionId = updatePlan.actionId;
    setBusy("update-execute"); setError("");
    try {
      if (!reconcile) {
        const { error: confirmationError } = await getSupabaseClient().rpc("confirm_calendar_event_action", {
          p_action_id: actionId,
        });
        if (confirmationError) throw new Error("The plan expired or calendar access changed. Prepare a new update.");
      }
      const { data, error: failure } = await getSupabaseClient().functions.invoke("calendar-action-execute", {
        body: { actionId, operation: reconcile ? "reconcile" : "execute" },
      });
      if (!failure && data?.status === "succeeded") {
        setUpdatePlan((current) => current ? { ...current, status: "succeeded",
          eventUrl: typeof data.eventUrl === "string" ? data.eventUrl : null } : current);
        setNotice("Google Calendar confirmed the event update.");
        await loadEvents();
      } else await refreshUpdateResult(actionId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The update could not be confirmed.");
      await refreshUpdateResult(actionId);
    } finally { setBusy(""); }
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

  return <section className="mb-6 overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27344a] px-5 py-4"><div className="flex items-center gap-3"><CalendarDays className="text-[#a99fff]" size={18} /><div><h2 className="text-sm font-bold text-white">Google Calendar</h2><p className="mt-1 text-xs text-[#8190a9]">Connect your calendars, choose who may read each calendar, and check meetings and availability.</p></div></div><button className={buttonClass} disabled={!workspaceId || Boolean(busy)} onClick={() => void connect()} type="button">{busy === "connect" ? <LoaderCircle className="animate-spin" size={15} /> : <CalendarDays size={15} />}Connect Google Calendar</button></header>
    <div className="space-y-4 p-5">
      {connectionsQuery.isError && <p className="text-xs text-[#ffb9c6]">Connections could not load.</p>}
      {connections.length > 0 && <div className="flex flex-wrap items-end gap-3"><label className="text-xs font-semibold text-[#c6d1e5]">Calendar account<select className={`mt-2 block ${selectClass}`} onChange={(event) => { setConnectionId(event.target.value); setSelectedCalendarId(""); setEvents([]); setBusyTimes(null); setUpdateDraft(null); setUpdatePlan(null); }} value={effectiveConnectionId}>{connections.map((item) => <option key={item.id} value={item.id}>{item.account_name ?? "Google account"} · {item.connection_scope}</option>)}</select></label>{canDiscover && <button className={buttonClass} disabled={Boolean(busy)} onClick={() => void discover()} type="button">{busy === "discover" ? <LoaderCircle className="animate-spin" size={15} /> : <RefreshCw size={15} />}Find calendars</button>}{canDiscover && <button className="inline-flex items-center gap-2 rounded-lg border border-[#4b3644] px-3 py-2.5 text-xs text-[#f1c1cc]" disabled={Boolean(busy)} onClick={() => void disconnect()} type="button"><Unplug size={14} />Disconnect</button>}</div>}
      {connections.length === 0 && <p className="text-xs text-[#9aaac5]">No Google Calendar account connected yet. Calendar access starts private.</p>}
      {calendarsQuery.isError && <p className="text-xs text-[#ffb9c6]">Calendars could not load.</p>}
      {effectiveConnectionId && calendars.length === 0 && <p className="text-xs text-[#9aaac5]">No calendars discovered yet. The connection owner can choose Find calendars.</p>}
      {calendars.map((calendar) => {
        const calendarGrants = (grantsQuery.data ?? []).filter((grant) => grant.resource_id === calendar.id);
        const canManage = calendar.connection_id === selectedConnection?.id
          && (selectedConnection?.connection_scope === "personal" && selectedConnection.owner_user_id === user?.id
            || selectedConnection?.connection_scope === "shared" && (role === "owner" || role === "admin"));
        return <div className="rounded-lg border border-[#34435d] bg-[#0f1726] p-4" key={calendar.id}><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-semibold text-white">{calendar.display_name}{calendar.schema_snapshot.primary ? " · primary" : ""}</p><p className="mt-1 text-xs text-[#9aaac5]">{calendar.schema_snapshot.access_role ?? "read access"} · {calendar.schema_snapshot.time_zone ?? "calendar timezone"}</p></div><button className="rounded-lg border border-[#35445c] px-3 py-2 text-xs text-[#dce4f5]" onClick={() => { setSelectedCalendarId(calendar.id); setEvents([]); setBusyTimes(null); setUpdateDraft(null); setUpdatePlan(null); }} type="button">{selectedCalendar?.id === calendar.id ? "Selected" : "View calendar"}</button></div>
          {canManage && <div className="mt-3 flex flex-wrap items-center gap-2"><select aria-label={`Share ${calendar.display_name}`} className={selectClass} onChange={(event) => setAudienceSelection((current) => ({ ...current, [calendar.id]: event.target.value }))} value={audienceSelection[calendar.id] ?? ""}><option value="">Choose an audience to share</option><option value="workspace">Everyone in workspace</option>{projects.filter((project) => project.status === "active").map((project) => <option key={project.id} value={`project:${project.id}`}>Project: {project.name}</option>)}</select><button className="rounded-lg border border-[#544b8b] px-3 py-2 text-xs font-semibold text-[#d9d1ff] disabled:opacity-50" disabled={!audienceSelection[calendar.id] || Boolean(busy)} onClick={() => void share(calendar)} type="button">Share read access</button></div>}
          {calendarGrants.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{calendarGrants.map((grant) => <span className="inline-flex items-center gap-2 rounded-full bg-[#263348] px-2.5 py-1 text-xs text-[#dce4f5]" key={grant.id}>{grant.audience === "workspace" ? "Workspace" : projects.find((project) => project.id === grant.project_id)?.name ?? "Project"}{canManage && <button aria-label="Revoke calendar share" className="text-[#ffb9c6]" onClick={() => void revoke(grant)} type="button">×</button>}</span>)}</div>}
        </div>;
      })}
      {selectedCalendar && <div className="rounded-lg border border-[#544b8b] bg-[#1e1d39] p-4"><h3 className="text-sm font-bold text-white">{selectedCalendar.display_name}</h3><p className="mt-1 text-xs text-[#aaa6c6]">Read-only view of the next 30 days. Event changes require a separate confirmed action.</p><div className="mt-3 flex flex-wrap gap-2"><button className={buttonClass} disabled={Boolean(busy)} onClick={() => void loadEvents()} type="button">{busy === "events" ? <LoaderCircle className="animate-spin" size={14} /> : <CalendarDays size={14} />}Show upcoming events</button><button className="rounded-lg border border-[#544b8b] px-3 py-2 text-xs font-semibold text-[#d9d1ff] disabled:opacity-50" disabled={Boolean(busy)} onClick={() => void checkAvailability()} type="button">Check next 7 days' availability</button></div>{busyTimes && <p className="mt-3 text-xs text-[#d1c9f2]">{busyTimes.length} busy periods in the next 7 days.</p>}<div className="mt-3 space-y-2">{events.map((event) => <article className="rounded-lg border border-[#403d66] bg-[#242344] p-3" key={event.id}><p className="text-xs font-bold text-white">{event.summary}</p><p className="mt-1 text-xs text-[#aaa6c6]">{event.start ? new Date(event.start).toLocaleString() : "Time unavailable"}{event.end ? ` – ${new Date(event.end).toLocaleString()}` : ""}{event.location ? ` · ${event.location}` : ""}</p>{event.description && <p className="mt-1 whitespace-pre-wrap text-xs text-[#b8b4d7]">{event.description}</p>}{event.url && <a className="mt-2 inline-flex items-center gap-1 text-xs text-[#c6bfff]" href={event.url} rel="noreferrer" target="_blank">Open in Google Calendar <ExternalLink size={12} /></a>}</article>)}</div>{nextPageToken && <button className="mt-3 text-xs font-bold text-[#c6bfff] underline" disabled={Boolean(busy)} onClick={() => void loadEvents(true)} type="button">Load more events</button>}</div>}
      {selectedCalendar && canDiscover && ["owner", "writer"].includes(selectedCalendar.schema_snapshot.access_role ?? "") && (
        <div className="rounded-lg border border-[#544b8b] bg-[#1e1d39] p-4">
          <h3 className="text-sm font-bold text-white">Update a calendar event</h3>
          <p className="mt-1 text-xs text-[#aaa6c6]">Load upcoming events, choose one, and review every change before Google Calendar is updated.</p>
          <select aria-label="Event to update" className={`mt-3 w-full ${selectClass}`}
            onChange={(event) => {
              const chosen = events.find((item) => item.id === event.target.value);
              setUpdateDraft(chosen ? { eventId: chosen.id, summary: chosen.summary,
                description: chosen.description ?? "", location: chosen.location ?? "",
                startLocal: localDateTime(chosen.start), endLocal: localDateTime(chosen.end),
                reminder: "keep" } : null);
              setUpdatePlan(null);
            }} value={updateDraft?.eventId ?? ""}>
            <option value="">Choose an upcoming event</option>
            {events.filter((event) => localDateTime(event.start) && localDateTime(event.end))
              .map((event) => <option key={event.id} value={event.id}>{event.summary} · {new Date(event.start!).toLocaleString()}</option>)}
          </select>
          {updateDraft && <form className="mt-4 grid gap-3" onSubmit={(event) => { event.preventDefault(); void prepareUpdate(); }}>
            <label className="text-xs font-semibold text-[#c6d1e5]">Title<input className={`mt-1 w-full ${selectClass}`} maxLength={200} onChange={(event) => setUpdateDraft((current) => current ? { ...current, summary: event.target.value } : current)} required value={updateDraft.summary} /></label>
            <label className="text-xs font-semibold text-[#c6d1e5]">Description<textarea className={`mt-1 w-full ${selectClass}`} maxLength={5000} onChange={(event) => setUpdateDraft((current) => current ? { ...current, description: event.target.value } : current)} value={updateDraft.description} /></label>
            <label className="text-xs font-semibold text-[#c6d1e5]">Location<input className={`mt-1 w-full ${selectClass}`} maxLength={500} onChange={(event) => setUpdateDraft((current) => current ? { ...current, location: event.target.value } : current)} value={updateDraft.location} /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-[#c6d1e5]">Start<input className={`mt-1 w-full ${selectClass}`} onChange={(event) => setUpdateDraft((current) => current ? { ...current, startLocal: event.target.value } : current)} required type="datetime-local" value={updateDraft.startLocal} /></label>
              <label className="text-xs font-semibold text-[#c6d1e5]">End<input className={`mt-1 w-full ${selectClass}`} onChange={(event) => setUpdateDraft((current) => current ? { ...current, endLocal: event.target.value } : current)} required type="datetime-local" value={updateDraft.endLocal} /></label>
            </div>
            <label className="text-xs font-semibold text-[#c6d1e5]">Reminder<select className={`mt-1 w-full ${selectClass}`} onChange={(event) => setUpdateDraft((current) => current ? { ...current, reminder: event.target.value } : current)} value={updateDraft.reminder}><option value="keep">Keep existing reminders</option><option value="default">Use calendar default</option><option value="10">10 minutes before</option><option value="30">30 minutes before</option><option value="60">1 hour before</option><option value="1440">1 day before</option></select></label>
            <button className={buttonClass} disabled={Boolean(busy) || !updateDraft.summary.trim()} type="submit">Review update</button>
          </form>}
          {updatePlan && <div className="mt-4 rounded-lg border border-[#665aa5] bg-[#242344] p-4">
            <p className="text-xs font-bold text-white">{updatePlan.status === "succeeded" ? "Verified update" : "Confirm these changes"}</p>
            <p className="mt-2 text-sm font-semibold text-white">{updatePlan.input.summary}</p>
            <p className="mt-1 text-xs text-[#c1bce1]">{new Date(updatePlan.input.start_iso).toLocaleString()} – {new Date(updatePlan.input.end_iso).toLocaleString()}</p>
            {updatePlan.input.description && <p className="mt-2 whitespace-pre-wrap text-xs text-[#b8b4d7]">{updatePlan.input.description}</p>}
            <p className="mt-1 text-xs text-[#b8b4d7]">Location: {updatePlan.input.location ?? "None"} · Reminders: {updatePlan.input.reminders_minutes === null ? "Keep existing" : updatePlan.input.reminders_minutes.length ? `${updatePlan.input.reminders_minutes.join(", ")} minutes before` : "Calendar default"}</p>
            {updatePlan.status === "pending_confirmation" && <div className="mt-3 flex gap-2"><button className={buttonClass} disabled={Boolean(busy)} onClick={() => void confirmUpdate()} type="button">Confirm Google Calendar update</button><button className="rounded-lg border border-[#544b8b] px-3 py-2 text-xs text-[#d9d1ff]" onClick={() => setUpdatePlan(null)} type="button">Cancel</button></div>}
            {["executing", "reconciliation_required"].includes(updatePlan.status) && <button className="mt-3 rounded-lg border border-[#665aa5] px-3 py-2 text-xs text-[#e1dbff]" disabled={Boolean(busy)} onClick={() => void confirmUpdate(true)} type="button">Check outcome</button>}
            {updatePlan.status === "succeeded" && updatePlan.eventUrl && <a className="mt-3 block text-xs font-bold text-[#c6bfff] underline" href={updatePlan.eventUrl} rel="noreferrer" target="_blank">Open updated event</a>}
          </div>}
        </div>
      )}
      {notice && <p className="text-xs text-[#a9e4d1]" role="status">{notice}</p>}{error && <p className="text-xs text-[#ffb9c6]" role="alert">{error}</p>}
    </div>
  </section>;
}


