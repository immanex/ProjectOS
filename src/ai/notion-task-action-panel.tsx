import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CircleAlert, LoaderCircle, Plus, ShieldCheck } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";
import { useWorkspace } from "@/workspaces/workspace-context";

type TaskActionInput = {
  title: string;
  description: string;
  status: "todo" | "in_progress" | "in_review" | "completed";
  priority: "low" | "medium" | "high";
  deadline: string;
};
type PlannedAction = { actionId: string; status: string; title: string; expiresAt: string };
type ActionHistory = {
  id: string;
  input: { title?: string };
  status: string;
  safe_error_code: string | null;
  created_at: string;
  provider_page_url: string | null;
};
type TaskMapping = { id: string; connection_id: string; external_source_id: string; title: string };

const inputClass = "w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc] placeholder:text-[#6f7d94]";
const buttonClass = "inline-flex items-center justify-center gap-2 rounded-lg bg-[#7868f9] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#8c7bff] disabled:cursor-not-allowed disabled:opacity-50";

function actionErrorMessage(code: string) {
  switch (code) {
    case "ACTION_RECONCILIATION_REQUIRED":
      return "Notion may have received this request, so ProjectOS is checking for the result before retrying.";
    case "ACTION_VERIFICATION_FAILED":
      return "Notion returned a page that does not match this task. The action needs review before another write.";
    case "mapping_requires_review":
    case "MAPPING_REQUIRES_REVIEW":
      return "The Notion task properties changed. Review the project mapping in Integrations before trying again.";
    case "NOTION_CONNECTION_UNAVAILABLE":
      return "Reconnect the Notion account before creating a task.";
    case "TASK_MAPPING_UNAVAILABLE":
      return "The project task mapping is disconnected. Review it in Integrations before creating a task.";
    default:
      return "ProjectOS could not complete the Notion action. Review its status below before trying again.";
  }
}

export function NotionTaskActionPanel({ disabledReason }: { disabledReason?: string }) {
  const project = useProject();
  const { workspaceId, role } = useWorkspace();
  const queryClient = useQueryClient();
  const [mappingId, setMappingId] = useState("");
  const [input, setInput] = useState<TaskActionInput>({
    title: "",
    description: "",
    status: "todo",
    priority: "medium",
    deadline: "",
  });
  const [plannedAction, setPlannedAction] = useState<PlannedAction | null>(null);
  const [errorText, setErrorText] = useState("");
  const [notice, setNotice] = useState("");
  const canRunActions = role === "owner" || role === "admin";

  const mappingsQuery = useQuery({
    queryKey: ["notion-task-action-mappings", workspaceId, project.id],
    enabled: Boolean(workspaceId && canRunActions && !disabledReason),
    queryFn: async () => {
      const client = getSupabaseClient();
      const { data: mappings, error } = await client.from("project_integrations")
        .select("id, connection_id, external_source_id")
        .eq("workspace_id", workspaceId!).eq("project_id", project.id).eq("status", "connected")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      const connectionIds = [...new Set((mappings ?? []).map((mapping) => mapping.connection_id))];
      const resources = connectionIds.length ? await client.from("integration_resources")
        .select("connection_id, provider_resource_id, display_name")
        .in("connection_id", connectionIds).eq("resource_kind", "notion_data_source").eq("status", "available") : { data: [], error: null };
      if (resources.error) throw resources.error;
      return (mappings ?? []).map((mapping) => ({
        id: mapping.id,
        connection_id: mapping.connection_id,
        external_source_id: mapping.external_source_id,
        title: resources.data?.find((resource) => resource.connection_id === mapping.connection_id
          && resource.provider_resource_id === mapping.external_source_id)?.display_name ?? "Notion task database",
      })) as TaskMapping[];
    },
  });

  const historyQuery = useQuery({
    queryKey: ["notion-task-action-history", workspaceId, project.id],
    enabled: Boolean(workspaceId && canRunActions),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("integration_action_requests")
        .select("id, input, status, safe_error_code, created_at, provider_page_url")
        .eq("workspace_id", workspaceId!).eq("project_id", project.id)
        .order("created_at", { ascending: false }).limit(10);
      if (error) throw error;
      return data as ActionHistory[];
    },
  });

  const mappings = mappingsQuery.data ?? [];
  const selectedMappingId = mappings.some((mapping) => mapping.id === mappingId) ? mappingId : mappings[0]?.id ?? "";
  const selectedMapping = mappings.find((mapping) => mapping.id === selectedMappingId);

  const planMutation = useMutation({
    mutationFn: async () => {
      if (!workspaceId || !selectedMappingId || !input.title.trim()) throw new Error("ACTION_INPUT_REQUIRED");
      const actionInput = {
        title: input.title.trim(),
        ...(input.description.trim() ? { description: input.description.trim() } : {}),
        status: input.status,
        priority: input.priority,
        ...(input.deadline ? { deadline: input.deadline } : {}),
      };
      const { data, error } = await getSupabaseClient().functions.invoke("notion-task-action", {
        body: {
          action: "plan",
          workspaceId,
          projectId: project.id,
          mappingId: selectedMappingId,
          idempotencyKey: crypto.randomUUID(),
          input: actionInput,
        },
      });
      if (error || !data || data.error) throw new Error(String(data?.error ?? "ACTION_PLAN_FAILED"));
      return data as PlannedAction & { confirmationRequired: boolean };
    },
    onSuccess: async (result) => {
      setPlannedAction(result);
      setErrorText("");
      setNotice("");
      await queryClient.invalidateQueries({ queryKey: ["notion-task-action-history", workspaceId, project.id] });
    },
    onError: (error) => setErrorText(actionErrorMessage(error instanceof Error ? error.message : "ACTION_PLAN_FAILED")),
  });

  const executeMutation = useMutation({
    mutationFn: async () => {
      if (!workspaceId || !plannedAction) throw new Error("ACTION_PLAN_MISSING");
      const { data, error } = await getSupabaseClient().functions.invoke("notion-task-action", {
        body: { action: "execute", workspaceId, projectId: project.id, actionId: plannedAction.actionId },
      });
      if (data?.error === "ACTION_RECONCILIATION_REQUIRED") {
        setPlannedAction({ ...plannedAction, status: "reconciliation_required" });
        throw new Error(data.error);
      }
      if (error || !data || data.error) throw new Error(String(data?.error ?? "ACTION_EXECUTION_FAILED"));
      return data as { status: string; url: string | null; verified: boolean };
    },
    onSuccess: async (result) => {
      setPlannedAction((current) => current ? { ...current, status: result.status } : current);
      setNotice(result.verified
        ? "Notion confirmed the task and ProjectOS verified its saved properties."
        : "The action status was refreshed.");
      setErrorText("");
      await queryClient.invalidateQueries({ queryKey: ["notion-task-action-history", workspaceId, project.id] });
    },
    onError: (error) => {
      const code = error instanceof Error ? error.message : "ACTION_EXECUTION_FAILED";
      if (["ACTION_RECONCILIATION_REQUIRED", "ACTION_VERIFICATION_FAILED"].includes(code)) {
        setPlannedAction((current) => current ? { ...current, status: "reconciliation_required" } : current);
      } else if (["NOTION_CONNECTION_UNAVAILABLE", "TASK_MAPPING_UNAVAILABLE", "MAPPING_REQUIRES_REVIEW"].includes(code)) {
        setPlannedAction((current) => current ? { ...current, status: "failed" } : current);
      }
      setErrorText(actionErrorMessage(code));
      void queryClient.invalidateQueries({ queryKey: ["notion-task-action-history", workspaceId, project.id] });
    },
  });

  if (!canRunActions) return null;
  const needsReconciliation = plannedAction?.status === "reconciliation_required";

  return (
    <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
      <header className="border-b border-[#27344a] px-5 py-4">
        <h2 className="text-sm font-bold text-[#eff4ff]">Create a Notion task</h2>
        <p className="mt-1 text-xs leading-5 text-[#8190a9]">This writes through the project task mapping. Sharing Notion pages for AI reading does not grant write access.</p>
      </header>
      <div className="space-y-4 p-5">
        {disabledReason && <p className="rounded-lg border border-[#4a3e30] bg-[#282219] px-3 py-2 text-xs text-[#e4d1a9]">{disabledReason}</p>}
        {mappingsQuery.isLoading && <p className="text-xs text-[#8c9ab2]" role="status">Loading connected task mappings…</p>}
        {!mappingsQuery.isLoading && mappings.length === 0 && <p className="rounded-lg border border-[#34435d] bg-[#172236] px-3 py-3 text-xs leading-5 text-[#aab8cf]">Connect Notion and configure an optional project task mapping with a write-back marker under Integrations before creating tasks here.</p>}
        {mappings.length > 0 && !plannedAction && <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); planMutation.mutate(); }}>
          <label className="block text-xs font-semibold text-[#b7c5d8]">Task database<select aria-label="Notion task database" className={`${inputClass} mt-1`} onChange={(event) => setMappingId(event.target.value)} value={selectedMappingId}>{mappings.map((mapping) => <option key={mapping.id} value={mapping.id}>{mapping.title}</option>)}</select></label>
          <label className="block text-xs font-semibold text-[#b7c5d8]">Title<input aria-label="Task title" className={`${inputClass} mt-1`} maxLength={150} onChange={(event) => setInput((current) => ({ ...current, title: event.target.value }))} required value={input.title} /></label>
          <label className="block text-xs font-semibold text-[#b7c5d8]">Description<textarea aria-label="Task description" className={`${inputClass} mt-1 min-h-20 resize-y`} maxLength={10_000} onChange={(event) => setInput((current) => ({ ...current, description: event.target.value }))} value={input.description} /></label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-xs font-semibold text-[#b7c5d8]">Status<select aria-label="Task status" className={`${inputClass} mt-1`} onChange={(event) => setInput((current) => ({ ...current, status: event.target.value as TaskActionInput["status"] }))} value={input.status}><option value="todo">To do</option><option value="in_progress">In progress</option><option value="in_review">In review</option><option value="completed">Completed</option></select></label>
            <label className="block text-xs font-semibold text-[#b7c5d8]">Priority<select aria-label="Task priority" className={`${inputClass} mt-1`} onChange={(event) => setInput((current) => ({ ...current, priority: event.target.value as TaskActionInput["priority"] }))} value={input.priority}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
            <label className="block text-xs font-semibold text-[#b7c5d8]">Due date<input aria-label="Task due date" className={`${inputClass} mt-1`} onChange={(event) => setInput((current) => ({ ...current, deadline: event.target.value }))} type="date" value={input.deadline} /></label>
          </div>
          <button className={buttonClass} disabled={planMutation.isPending || Boolean(disabledReason)} type="submit">{planMutation.isPending ? <LoaderCircle className="animate-spin" size={14} /> : <Plus size={14} />}Prepare action</button>
        </form>}

        {plannedAction && <div className="rounded-xl border border-[#4a4c73] bg-[#1c2038] p-4">
          <p className="flex items-center gap-2 text-sm font-bold text-[#e0dcff]"><ShieldCheck size={15} /> Review before writing</p>
          <p className="mt-2 text-sm text-white">{plannedAction.title}</p>
          <p className="mt-1 text-xs text-[#a5afd0]">Destination: {selectedMapping?.title ?? "Notion task database"}. Notion values are validated against its current property schema.</p>
          {input.description.trim() && <p className="mt-3 whitespace-pre-wrap text-xs leading-5 text-[#c3cee0]">{input.description}</p>}
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs text-[#a5afd0] sm:grid-cols-4">
            <div><dt className="text-[#7f8eaa]">Status</dt><dd className="mt-0.5 text-[#d9e3f3]">{input.status.replaceAll("_", " ")}</dd></div>
            <div><dt className="text-[#7f8eaa]">Priority</dt><dd className="mt-0.5 text-[#d9e3f3]">{input.priority}</dd></div>
            <div><dt className="text-[#7f8eaa]">Due date</dt><dd className="mt-0.5 text-[#d9e3f3]">{input.deadline || "None"}</dd></div>
          </dl>
          {plannedAction.status === "succeeded" && <p className="mt-3 flex items-center gap-2 text-xs font-semibold text-[#90e0c5]"><Check size={14} /> Verified in Notion</p>}
          {plannedAction.status === "failed" && <p className="mt-3 text-xs leading-5 text-[#ffb9c6]">This action stopped before a verified write. Fix the connection or mapping, then prepare a new action.</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {plannedAction.status !== "succeeded" && plannedAction.status !== "failed" && <button className={buttonClass} disabled={executeMutation.isPending || Boolean(disabledReason)} onClick={() => executeMutation.mutate()} type="button">{executeMutation.isPending ? <LoaderCircle className="animate-spin" size={14} /> : needsReconciliation ? <CircleAlert size={14} /> : <Check size={14} />}{needsReconciliation ? "Check Notion result" : "Confirm and create in Notion"}</button>}
            {plannedAction.status !== "succeeded" && !executeMutation.isPending && <button className="rounded-lg border border-[#394760] px-3 py-2 text-xs font-semibold text-[#c5d0e3]" onClick={() => { setPlannedAction(null); setErrorText(""); }} type="button">Close</button>}
            {plannedAction.status === "succeeded" && <button className="rounded-lg border border-[#394760] px-3 py-2 text-xs font-semibold text-[#c5d0e3]" onClick={() => { setPlannedAction(null); setInput((current) => ({ ...current, title: "", description: "", deadline: "" })); }} type="button">Create another</button>}
          </div>
        </div>}
        {errorText && <p className="rounded-lg border border-[#743749] bg-[#3d1f2c] px-3 py-2 text-xs leading-5 text-[#ffd0d8]" role="alert">{errorText}</p>}
        {notice && <p className="rounded-lg border border-[#286453] bg-[#172c2b] px-3 py-2 text-xs leading-5 text-[#b7f0d7]" role="status">{notice}</p>}

        <div className="border-t border-[#27344a] pt-4">
          <h3 className="text-xs font-bold uppercase tracking-wide text-[#9aaac5]">Recent actions</h3>
          {historyQuery.data?.length ? <ul className="mt-2 divide-y divide-[#263246]">{historyQuery.data.map((action) => <li className="flex flex-wrap items-center justify-between gap-2 py-2" key={action.id}><div><p className="text-xs font-semibold text-[#d9e3f3]">{action.input?.title || "Notion task action"}</p><p className="mt-0.5 text-[10px] capitalize text-[#8190a9]">{action.status.replaceAll("_", " ")}{action.safe_error_code ? ` · ${action.safe_error_code.replaceAll("_", " ")}` : ""}</p></div>{action.status === "succeeded" && action.provider_page_url && <a className="text-[10px] font-bold text-[#b9adff]" href={action.provider_page_url} rel="noreferrer" target="_blank">Open in Notion</a>}</li>)}</ul> : <p className="mt-2 text-xs text-[#8190a9]">No task actions yet.</p>}
        </div>
      </div>
    </section>
  );
}
