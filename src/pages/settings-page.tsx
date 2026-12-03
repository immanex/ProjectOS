import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { getSupabaseClient } from "@/lib/supabase";
import { useWorkspace } from "@/workspaces/workspace-context";

const settingsSchema = z.object({
  name: z.string().trim().min(1, "Enter a workspace name.").max(100),
  description: z.string().max(1000),
  assistant_disabled: z.boolean(),
});
type SettingsFields = z.infer<typeof settingsSchema>;

function WorkspaceSettingsForm({ workspaceId, name, description, assistantDisabled, canManage }: {
  workspaceId: string;
  name: string;
  description: string | null;
  assistantDisabled: boolean;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const form = useForm<SettingsFields>({
    resolver: zodResolver(settingsSchema),
    defaultValues: { name, description: description ?? "", assistant_disabled: assistantDisabled },
  });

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
    setSaved(true);
  }

  return (
    <form className="space-y-5" onSubmit={form.handleSubmit(save)}>
      <label className="block text-sm font-semibold text-[#b7c5d8]">Workspace name<input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-sm text-[#e6edfc] disabled:opacity-70" disabled={!canManage} maxLength={100} {...form.register("name")} />{form.formState.errors.name && <span className="mt-1 block text-xs text-[#ffb9c6]">{form.formState.errors.name.message}</span>}</label>
      <label className="block text-sm font-semibold text-[#b7c5d8]">Description<textarea className="mt-2 min-h-24 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-sm text-[#e6edfc] disabled:opacity-70" disabled={!canManage} maxLength={1000} {...form.register("description")} /></label>
      <div className="rounded-lg border border-[#2e3b53] bg-[#172137] p-4">
        <label className="flex items-start gap-3 text-sm font-semibold text-[#dbe3f5]"><input className="mt-0.5 size-4 accent-[#8270ff]" disabled={!canManage} type="checkbox" {...form.register("assistant_disabled")} /><span>Disable the AI assistant for this workspace<span className="mt-1 block text-xs font-normal leading-5 text-[#8c9ab2]">When enabled, AI requests are blocked server-side for every project in this workspace.</span></span></label>
      </div>
      {!canManage && <p className="text-xs text-[#8c9ab2]">Workspace settings can be changed by an owner or admin.</p>}
      {saveError && <p className="rounded-lg border border-[#743749] bg-[#3d1f2c] px-3 py-2 text-sm text-[#ffd0d8]" role="alert">{saveError}</p>}
      {saved && <p className="text-sm text-[#8bd8c7]" role="status">Workspace settings saved.</p>}
      {canManage && <button className="rounded-lg bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#8c7bff] disabled:opacity-50" disabled={form.formState.isSubmitting} type="submit">{form.formState.isSubmitting ? "Saving…" : "Save settings"}</button>}
    </form>
  );
}

export default function SettingsPage() {
  const { workspace, role } = useWorkspace();
  if (!workspace) return <p className="text-sm text-[#8c9ab2]">No workspace is selected.</p>;
  const canManage = role === "owner" || role === "admin";

  return (
    <div className="mx-auto max-w-4xl">
      <section className="mb-7"><p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Workspace configuration</p><h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">Settings</h1><p className="mt-2 text-sm leading-6 text-[#8f9eb8]">Manage the current workspace and its assistant availability.</p></section>
      <section className="rounded-xl border border-[#26344a] bg-[#121a29] p-5 sm:p-6">
        <h2 className="mb-5 text-sm font-bold text-[#eff4ff]">{workspace.name}</h2>
        <WorkspaceSettingsForm assistantDisabled={workspace.assistant_disabled} canManage={canManage} description={workspace.description} key={workspace.id} name={workspace.name} workspaceId={workspace.id} />
      </section>
      <section className="mt-5 rounded-xl border border-[#26344a] bg-[#121a29] p-5">
        <h2 className="text-sm font-bold text-[#eff4ff]">Your access</h2>
        <p className="mt-2 text-xs leading-5 text-[#8c9ab2]">You are a <span className="font-semibold capitalize text-[#c1b8ff]">{role ?? "member"}</span> in this workspace. Private projects require explicit project membership for every workspace role.</p>
      </section>
    </div>
  );
}
