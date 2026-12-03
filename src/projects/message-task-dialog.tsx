import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { getSupabaseClient } from "@/lib/supabase";
import type { ProjectRecord } from "@/projects/project-context";

export type TaskSourceMessage = {
  id: string;
  body: string;
};

const taskDraftSchema = z.object({
  title: z.string().trim().min(1, "Enter a task title.").max(150, "Use 150 characters or fewer."),
  description: z.string().max(10000, "Use 10,000 characters or fewer."),
  priority: z.enum(["high", "medium", "low"]),
  deadline: z.string(),
});

type TaskDraft = z.infer<typeof taskDraftSchema>;

function suggestedTitle(body: string) {
  return (body.trim().split(/\r?\n/, 1)[0] || "Follow up on project message").slice(0, 150);
}

export default function MessageTaskDialog({
  project,
  message,
  onClose,
}: {
  project: ProjectRecord;
  message: TaskSourceMessage;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [requestError, setRequestError] = useState("");
  const form = useForm<TaskDraft>({
    resolver: zodResolver(taskDraftSchema),
    defaultValues: {
      title: suggestedTitle(message.body),
      description: message.body,
      priority: "medium",
      deadline: "",
    },
  });

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  async function submit(fields: TaskDraft) {
    setRequestError("");
    const { data, error } = await getSupabaseClient().from("tasks").insert({
      project_id: project.id,
      title: fields.title,
      description: fields.description.trim() || null,
      priority: fields.priority,
      deadline: fields.deadline || null,
      source_message_id: message.id,
    }).select("id").maybeSingle();
    if (error || !data) {
      setRequestError("We couldn't create the task. The message or your project access may have changed.");
      return;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["project-tasks", project.id] }),
      queryClient.invalidateQueries({ queryKey: ["project-counts", project.id] }),
    ]);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-[#030711cc] p-4"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section aria-labelledby="message-task-title" aria-modal="true" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#35445c] bg-[#151f31] p-6 shadow-2xl" role="dialog">
        <h2 className="text-xl font-extrabold text-white" id="message-task-title">Review task from message</h2>
        <p className="mt-1 text-sm text-[#8c9ab2]">Edit the task details before saving. No assignee will be added automatically.</p>
        <blockquote className="mt-4 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-lg border-l-2 border-[#8274f1] bg-[#101827] px-3 py-2 text-xs leading-5 text-[#aebbd1]">{message.body}</blockquote>
        <form className="mt-5 space-y-4" onSubmit={form.handleSubmit(submit)}>
          <label className="block text-sm font-semibold text-[#b7c5d8]">Task title<input autoFocus className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-sm text-[#e6edfc]" maxLength={150} {...form.register("title")} />{form.formState.errors.title && <span className="mt-1 block text-xs text-[#ffb9c6]">{form.formState.errors.title.message}</span>}</label>
          <label className="block text-sm font-semibold text-[#b7c5d8]">Description<textarea className="mt-2 min-h-24 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-sm text-[#e6edfc]" maxLength={10000} {...form.register("description")} />{form.formState.errors.description && <span className="mt-1 block text-xs text-[#ffb9c6]">{form.formState.errors.description.message}</span>}</label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-[#b7c5d8]">Priority<select className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-sm text-[#e6edfc]" {...form.register("priority")}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label>
            <label className="block text-sm font-semibold text-[#b7c5d8]">Deadline<input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-sm text-[#e6edfc]" type="date" {...form.register("deadline")} /></label>
          </div>
          {requestError && <p className="rounded-lg border border-[#743749] bg-[#3d1f2c] px-3 py-2 text-sm text-[#ffd0d8]" role="alert">{requestError}</p>}
          <div className="flex justify-end gap-3 pt-2"><button className="rounded-lg border border-[#34435d] px-4 py-2.5 text-sm font-semibold text-[#cbd5ed]" onClick={onClose} type="button">Cancel</button><button className="rounded-lg bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60" disabled={form.formState.isSubmitting} type="submit">{form.formState.isSubmitting ? "Saving…" : "Create task"}</button></div>
        </form>
      </section>
    </div>
  );
}
