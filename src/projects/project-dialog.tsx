import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { getSupabaseClient } from "@/lib/supabase";

const projectSchema = z.object({
  name: z.string().trim().min(1, "Enter a project name.").max(100, "Use 100 characters or fewer."),
  description: z.string().max(2000, "Use 2,000 characters or fewer."),
  visibility: z.enum(["workspace-visible", "private"]),
  color: z.enum(["#8270ff", "#43c9ad", "#e9a774", "#e17fa5", "#53a7ed"]),
  startDate: z.string(),
  deadline: z.string(),
});

type ProjectFields = z.infer<typeof projectSchema>;

export function ProjectDialog({
  workspaceId,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  onClose: () => void;
  onCreated: (projectId: string) => void;
}) {
  const [requestError, setRequestError] = useState("");
  const form = useForm<ProjectFields>({
    resolver: zodResolver(projectSchema),
    defaultValues: {
      name: "",
      description: "",
      visibility: "workspace-visible",
      color: "#8270ff",
      startDate: "",
      deadline: "",
    },
  });

  async function submit(fields: ProjectFields) {
    setRequestError("");
    try {
      const { data, error } = await getSupabaseClient().rpc("create_project", {
        p_workspace_id: workspaceId,
        p_name: fields.name,
        p_description: fields.description.trim() || null,
        p_visibility: fields.visibility,
        p_color: fields.color,
        p_start_date: fields.startDate || null,
        p_deadline: fields.deadline || null,
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      if (!row || typeof row !== "object" || !("id" in row) || typeof row.id !== "string") {
        throw new Error("PROJECT_CREATE_NO_ID");
      }
      onCreated(row.id);
    } catch {
      setRequestError("We couldn't create the project. Check your workspace access and try again.");
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-[#030711cc] p-4"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section aria-labelledby="project-dialog-title" aria-modal="true" className="w-full max-w-xl rounded-2xl border border-[#35445c] bg-[#151f31] p-6 shadow-2xl" role="dialog">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Project setup</p>
            <h2 className="mt-1 text-xl font-extrabold text-white" id="project-dialog-title">Create a project</h2>
            <p className="mt-2 text-sm leading-6 text-[#8f9eb8]">Give your team a shared place to track the work.</p>
          </div>
          <button aria-label="Close dialog" className="rounded-md px-2 text-xl text-[#95a5c3] hover:bg-[#202942]" onClick={onClose} type="button">×</button>
        </div>

        <form className="mt-6 space-y-4" onSubmit={form.handleSubmit(submit)}>
          <label className="block text-sm font-semibold text-[#b7c5d8]">
            Project name
            <input autoFocus className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" maxLength={100} placeholder="e.g. Website redesign" {...form.register("name")} />
            {form.formState.errors.name && <span className="mt-1 block text-xs text-[#ffb9c6]">{form.formState.errors.name.message}</span>}
          </label>

          <label className="block text-sm font-semibold text-[#b7c5d8]">
            Description
            <textarea className="mt-2 min-h-24 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" maxLength={2000} placeholder="What is the team working toward?" {...form.register("description")} />
            {form.formState.errors.description && <span className="mt-1 block text-xs text-[#ffb9c6]">{form.formState.errors.description.message}</span>}
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-[#b7c5d8]">
              Visibility
              <select className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" {...form.register("visibility")}>
                <option value="workspace-visible">Everyone in this workspace</option>
                <option value="private">Private project</option>
              </select>
            </label>
            <label className="block text-sm font-semibold text-[#b7c5d8]">
              Project color
              <select className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" {...form.register("color")}>
                <option value="#8270ff">Violet</option>
                <option value="#43c9ad">Teal</option>
                <option value="#e9a774">Amber</option>
                <option value="#e17fa5">Rose</option>
                <option value="#53a7ed">Blue</option>
              </select>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-[#b7c5d8]">
              Start date <span className="font-normal text-[#7887a0]">(optional)</span>
              <input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" type="date" {...form.register("startDate")} />
            </label>
            <label className="block text-sm font-semibold text-[#b7c5d8]">
              Deadline <span className="font-normal text-[#7887a0]">(optional)</span>
              <input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" type="date" {...form.register("deadline")} />
            </label>
          </div>

          {requestError && <p className="rounded-lg border border-[#743749] bg-[#3d1f2c] px-3 py-2 text-sm text-[#ffd0d8]" role="alert">{requestError}</p>}
          <div className="flex justify-end gap-3 pt-2">
            <button className="rounded-lg border border-[#34435d] bg-[#172137] px-4 py-2.5 text-sm font-semibold text-[#cbd5ed] hover:bg-[#27354d]" onClick={onClose} type="button">Cancel</button>
            <button className="rounded-lg border border-[#8e7dff] bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#8c7bff] disabled:opacity-60" disabled={form.formState.isSubmitting} type="submit">
              {form.formState.isSubmitting ? "Creating…" : "Create project"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
