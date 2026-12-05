import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { List, Section } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input, Switch, Textarea } from "@/components/ui/input";
import { Notice, type NoticeTone } from "@/components/ui/notice";
import { Page, PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/states";
import { TimeAgo } from "@/components/ui/time-ago";
import { count } from "@/lib/format";
import { getSupabaseClient } from "@/lib/supabase";
import { ThemePicker } from "@/theme/theme-controls";
import { useWorkspace } from "@/workspaces/workspace-context";

const settingsSchema = z.object({
  name: z.string().trim().min(1, "Enter a workspace name.").max(100, "Use 100 characters or fewer."),
  description: z.string().max(1000, "Use 1,000 characters or fewer."),
  assistant_disabled: z.boolean(),
});
type SettingsFields = z.infer<typeof settingsSchema>;

type FileCleanupOperation = {
  id: string;
  project_id: string;
  attempt_count: number;
  created_at: string;
};

/** Stored copies of deleted files that a cleanup left behind. Shown only while there are some. */
function PendingFileCleanups({ workspaceId }: { workspaceId: string }) {
  const client = getSupabaseClient();
  const queryClient = useQueryClient();
  const { projects } = useWorkspace();
  const [notice, setNotice] = useState<{ tone: NoticeTone; text: string } | null>(null);
  const cleanupsQuery = useQuery({
    queryKey: ["workspace-file-cleanups", workspaceId],
    queryFn: async () => {
      const { data, error } = await client.from("file_cleanup_operations")
        .select("id, project_id, attempt_count, created_at")
        .eq("workspace_id", workspaceId)
        .eq("status", "queued")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as FileCleanupOperation[];
    },
  });
  const retryMutation = useMutation({
    mutationFn: async (operationId: string) => {
      const { data, error } = await client.functions.invoke("file-cleanup-retry", { body: { operationId } });
      if (error || data?.error) throw new Error("CLEANUP_RETRY_FAILED");
      return Boolean(data?.cleanupPending);
    },
    onSuccess: async (stillPending) => {
      setNotice(stillPending
        ? { tone: "warning", text: "The stored copy is still waiting to be removed. You can try again later." }
        : { tone: "success", text: "The stored copy was removed." });
      await queryClient.invalidateQueries({ queryKey: ["workspace-file-cleanups", workspaceId] });
    },
    onError: () => setNotice({ tone: "danger", text: "That couldn't be tried again just now. Try again later." }),
  });

  if (cleanupsQuery.data?.length === 0 && !cleanupsQuery.isError) {
    return notice ? <Notice onDismiss={() => setNotice(null)} tone={notice.tone}>{notice.text}</Notice> : null;
  }
  if (cleanupsQuery.isPending) return null;
  const operations = cleanupsQuery.data ?? [];
  const projectName = (projectId: string) => projects.find((project) => project.id === projectId)?.name;

  return (
    <Section
      description="These files were deleted and nobody can see them, but their stored copies haven't been removed yet. Trying again removes them."
      title="Deleted files still stored"
    >
      {notice && <Notice className="mb-4" onDismiss={() => setNotice(null)} tone={notice.tone}>{notice.text}</Notice>}
      {cleanupsQuery.isError ? (
        <Notice tone="warning">We can't check for these right now. Reload the page to try again.</Notice>
      ) : (
        <List>
          {operations.map((operation) => (
            <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-5" key={operation.id}>
              <div className="min-w-0">
                <p className="text-sm font-medium">{projectName(operation.project_id) ? `A file from ${projectName(operation.project_id)}` : "A file from a deleted project"}</p>
                <p className="mt-0.5 text-13 text-muted-foreground">
                  {operation.attempt_count === 0 ? "Not tried again yet" : `Tried ${count(operation.attempt_count, "time", "times")}`}, deleted <TimeAgo value={operation.created_at} />
                </p>
              </div>
              <Button
                disabled={retryMutation.isPending}
                loading={retryMutation.isPending && retryMutation.variables === operation.id}
                onClick={() => retryMutation.mutate(operation.id)}
                size="sm"
                variant="outline"
              >
                Try again
              </Button>
            </li>
          ))}
        </List>
      )}
    </Section>
  );
}

function WorkspaceSettingsForm({ workspaceId, name, description, assistantDisabled, canManage }: {
  workspaceId: string;
  name: string;
  description: string | null;
  assistantDisabled: boolean;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const assistantId = useId();
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const form = useForm<SettingsFields>({
    resolver: zodResolver(settingsSchema),
    defaultValues: { name, description: description ?? "", assistant_disabled: assistantDisabled },
  });
  const { errors } = form.formState;

  async function save(fields: SettingsFields) {
    setSaveError("");
    setSaved(false);
    const { error } = await getSupabaseClient().rpc("update_workspace_settings", {
      p_workspace_id: workspaceId,
      p_name: fields.name,
      p_description: fields.description.trim() || null,
      p_assistant_disabled: fields.assistant_disabled,
    });
    if (error) {
      setSaveError("We couldn't save these settings. Check your workspace role and try again.");
      return;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["workspaces"] }),
      queryClient.invalidateQueries({ queryKey: ["workspace-role", workspaceId] }),
    ]);
    form.reset(fields);
    setSaved(true);
  }

  return (
    <form className="space-y-5" noValidate onChange={() => setSaved(false)} onSubmit={form.handleSubmit(save)}>
      <Field error={errors.name?.message} label="Workspace name">
        {(control) => <Input {...control} disabled={!canManage} maxLength={100} {...form.register("name")} />}
      </Field>
      <Field error={errors.description?.message} label="Description" optional>
        {(control) => <Textarea {...control} disabled={!canManage} maxLength={1000} placeholder="What the business does, in a sentence or two" {...form.register("description")} />}
      </Field>
      <Controller
        control={form.control}
        name="assistant_disabled"
        render={({ field }) => (
          <label className="flex cursor-pointer items-start justify-between gap-6 rounded-xl border bg-card p-4 shadow-xs has-disabled:cursor-default">
            <span>
              <span className="block text-sm font-medium" id={`${assistantId}-label`}>Assistant</span>
              <span className="mt-0.5 block text-13 text-pretty text-muted-foreground" id={`${assistantId}-detail`}>
                Lets people ask about their projects and connected apps. When it's off, nobody in this workspace can use it, in any project.
              </span>
            </span>
            {/* Stored as "disabled", shown the way people think of it: on means available. */}
            <Switch
              aria-describedby={`${assistantId}-detail`}
              aria-labelledby={`${assistantId}-label`}
              checked={!field.value}
              className="mt-0.5"
              disabled={!canManage}
              name={field.name}
              onBlur={field.onBlur}
              onChange={(event) => field.onChange(!event.target.checked)}
              ref={field.ref}
            />
          </label>
        )}
      />
      {saveError && <Notice tone="danger">{saveError}</Notice>}
      {canManage && (
        <div className="flex items-center gap-3">
          <Button loading={form.formState.isSubmitting} type="submit">Save changes</Button>
          <p className="text-13 text-success" role="status">{saved ? "Saved" : ""}</p>
        </div>
      )}
    </form>
  );
}

// The page header names the workspace, and a name can end in a full stop, so these don't repeat it.
const roleSentence: Record<string, string> = {
  owner: "You're the owner of this workspace.",
  admin: "You're an admin in this workspace.",
  member: "You're a member of this workspace.",
};

export default function SettingsPage() {
  const { workspace, role } = useWorkspace();
  if (!workspace) {
    return <Page><EmptyState title="No workspace is selected" titleAs="h1">Choose a workspace from the menu at the top of the sidebar.</EmptyState></Page>;
  }
  const canManage = role === "owner" || role === "admin";

  return (
    <Page>
      <PageHeader description={`How ${workspace.name} is set up, and how ProjectOS looks for you.`} title="Settings" />
      {/* The page lines up with its neighbours in the sidebar; the forms keep a readable width. */}
      <div className="max-w-2xl space-y-12">
        <Section
          description={canManage ? "What everyone in the workspace sees." : "Only owners and admins can change these."}
          title="Workspace"
        >
          <WorkspaceSettingsForm assistantDisabled={workspace.assistant_disabled} canManage={canManage} description={workspace.description} key={workspace.id} name={workspace.name} workspaceId={workspace.id} />
        </Section>

        <Section description="Just for you, on this device." title="Appearance">
          <ThemePicker />
        </Section>

        <PendingFileCleanups workspaceId={workspace.id} />

        <Section title="People and roles">
          <p className="text-sm text-pretty text-muted-foreground">
            {roleSentence[role ?? "member"] ?? roleSentence.member} Members, invitations and roles are on the{" "}
            <Link className="rounded-sm font-semibold text-brand hover:underline" to="/team">Team page</Link>.
          </p>
        </Section>
      </div>
    </Page>
  );
}
