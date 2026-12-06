import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ActionRow } from "@/actions/action-row";
import { fromNotionRow } from "@/actions/action-records";
import { ActionCard, type ActionStage } from "@/ai/action-card";
import { NotionLogo } from "@/components/brand/app-logos";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { LoadingLine } from "@/components/ui/states";
import { nearbyDate } from "@/lib/format";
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

const statusNames: Record<TaskActionInput["status"], string> = { todo: "To do", in_progress: "In progress", in_review: "In review", completed: "Completed" };
const priorityNames: Record<TaskActionInput["priority"], string> = { low: "Low", medium: "Medium", high: "High" };

function actionErrorMessage(code: string) {
  switch (code) {
    case "ACTION_RECONCILIATION_REQUIRED":
      return "Notion may have the task already. Check the result before you try again.";
    case "ACTION_VERIFICATION_FAILED":
      return "Notion saved something different from what you approved. Look at the task in Notion before you try again.";
    case "mapping_requires_review":
    case "MAPPING_REQUIRES_REVIEW":
      return "The Notion database changed, so its setup needs a review in Integrations.";
    case "NOTION_CONNECTION_UNAVAILABLE":
      return "Notion needs reconnecting in Integrations before tasks can be created.";
    case "TASK_MAPPING_UNAVAILABLE":
      return "This project's Notion task database is no longer connected. Choose it again in Integrations.";
    default:
      return "The task couldn't be created. Check its status below before you try again.";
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
        ? "Created. Notion confirmed the task and its details."
        : "The task's status is up to date.");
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

  // Presentation from here on.
  const [open, setOpen] = useState(false);
  const headingId = useId();
  const regionId = useId();
  if (!canRunActions) return null;
  const needsReconciliation = plannedAction?.status === "reconciliation_required";
  const stage: ActionStage = plannedAction?.status === "succeeded" ? "done"
    : plannedAction?.status === "failed" ? "failed"
      : executeMutation.isPending ? "working"
        : needsReconciliation ? "unclear" : "review";
  const history = (historyQuery.data ?? []).map(fromNotionRow);

  return (
    <section aria-labelledby={headingId} className="rounded-xl border bg-card shadow-xs">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-white dark:bg-popover"><NotionLogo className="size-5" /></span>
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-sm font-semibold" id={headingId}>Create a Notion task yourself</h2>
          <p className="text-13 text-pretty text-muted-foreground">Fill in the details instead of asking. You check the task before it's created.</p>
        </div>
        <Button aria-controls={regionId} aria-expanded={open} onClick={() => setOpen(!open)} variant="outline">{open ? "Hide" : "Fill in a task"}</Button>
      </div>

      {open && (
        <div className="space-y-5 border-t px-4 py-5 sm:px-5" id={regionId}>
          {disabledReason && <Notice tone="warning">{disabledReason}</Notice>}
          {mappingsQuery.isLoading && <LoadingLine>Finding this project's Notion task databases</LoadingLine>}
          {mappingsQuery.isError && <Notice tone="danger">The project's Notion task databases didn't load. <Button className="text-13" onClick={() => void mappingsQuery.refetch()} variant="link">Try again</Button></Notice>}
          {mappingsQuery.isSuccess && mappings.length === 0 && (
            <Notice tone="neutral">
              This project doesn't have a Notion task database yet. Choose one for it in <Link className="font-semibold text-brand hover:underline" to="/integrations?app=notion#task-sync">Integrations</Link>, then come back.
            </Notice>
          )}

          {mappings.length > 0 && !plannedAction && (
            <form className="grid gap-4 sm:grid-cols-3" onSubmit={(event) => { event.preventDefault(); planMutation.mutate(); }}>
              <Field className="sm:col-span-3" label="Notion database">
                {(control) => (
                  <Select {...control} onChange={(event) => setMappingId(event.target.value)} value={selectedMappingId}>
                    {mappings.map((mapping) => <option key={mapping.id} value={mapping.id}>{mapping.title}</option>)}
                  </Select>
                )}
              </Field>
              <Field className="sm:col-span-3" label="Task title">
                {(control) => <Input {...control} maxLength={150} onChange={(event) => setInput((current) => ({ ...current, title: event.target.value }))} required value={input.title} />}
              </Field>
              <Field className="sm:col-span-3" label="Description" optional>
                {(control) => <Textarea {...control} className="min-h-20 resize-y" maxLength={10_000} onChange={(event) => setInput((current) => ({ ...current, description: event.target.value }))} value={input.description} />}
              </Field>
              <Field label="Status">
                {(control) => (
                  <Select {...control} onChange={(event) => setInput((current) => ({ ...current, status: event.target.value as TaskActionInput["status"] }))} value={input.status}>
                    {Object.entries(statusNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Priority">
                {(control) => (
                  <Select {...control} onChange={(event) => setInput((current) => ({ ...current, priority: event.target.value as TaskActionInput["priority"] }))} value={input.priority}>
                    {Object.entries(priorityNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Due date" optional>
                {(control) => <Input {...control} onChange={(event) => setInput((current) => ({ ...current, deadline: event.target.value }))} type="date" value={input.deadline} />}
              </Field>
              <div className="sm:col-span-3">
                <Button disabled={Boolean(disabledReason)} loading={planMutation.isPending} type="submit">Prepare the task</Button>
              </div>
            </form>
          )}

          {plannedAction && (
            <ActionCard
              action="New task in Notion"
              description={input.description.trim() || null}
              facts={[
                { label: "Database", value: selectedMapping?.title ?? "Notion task database" },
                { label: "Status", value: statusNames[input.status] },
                { label: "Priority", value: priorityNames[input.priority] },
                ...(input.deadline ? [{ label: "Due", value: nearbyDate(input.deadline) }] : []),
              ]}
              footer={(
                <>
                  {plannedAction.status !== "succeeded" && plannedAction.status !== "failed" && (
                    <Button disabled={Boolean(disabledReason)} loading={executeMutation.isPending} onClick={() => executeMutation.mutate()} variant={needsReconciliation ? "outline" : "primary"}>
                      {needsReconciliation ? "Check the result" : "Approve and create"}
                    </Button>
                  )}
                  {plannedAction.status !== "succeeded" && !executeMutation.isPending && (
                    <Button onClick={() => { setPlannedAction(null); setErrorText(""); }} variant="ghost">{plannedAction.status === "failed" ? "Start again" : "Cancel"}</Button>
                  )}
                  {plannedAction.status === "succeeded" && (
                    <Button onClick={() => { setPlannedAction(null); setInput((current) => ({ ...current, title: "", description: "", deadline: "" })); }} variant="outline">Create another</Button>
                  )}
                </>
              )}
              logo={<NotionLogo />}
              stage={stage}
              status={{
                review: "Waiting for your approval",
                working: needsReconciliation ? "Checking with Notion" : "Creating the task",
                done: "Created. Notion confirmed it.",
                failed: "Not created",
                unclear: "We don't know yet if this was created",
              }[stage]}
              title={plannedAction.title}
            />
          )}
          {errorText && <Notice tone="danger">{errorText}</Notice>}
          {notice && plannedAction?.status !== "succeeded" && <Notice tone="info">{notice}</Notice>}

          {history.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-subtle-foreground">Recent tasks</h3>
              <ul className="mt-2 divide-y">
                {history.map((action) => <li className="py-3 first:pt-1" key={action.id}><ActionRow action={action} /></li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
