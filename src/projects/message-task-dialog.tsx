import { useId, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { getSupabaseClient } from "@/lib/supabase";
import type { ProjectRecord } from "@/projects/project-context";
import { priorityLabels } from "@/projects/task-labels";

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

/** Turning a chat message into a task. Open while mounted; nobody is assigned automatically. */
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
  const formId = useId();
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
  const { errors } = form.formState;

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
      setRequestError("We couldn't create the task. The message or your access to the project may have changed.");
      return;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["project-tasks", project.id] }),
      queryClient.invalidateQueries({ queryKey: ["workspace-tasks", project.workspace_id] }),
    ]);
    onClose();
  }

  return (
    <Dialog onOpenChange={(open) => { if (!open) onClose(); }} open>
      <DialogContent
        description="Check the details before saving. It won't be assigned to anyone yet."
        footer={
          <>
            <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
            <Button form={formId} loading={form.formState.isSubmitting} type="submit">Create task</Button>
          </>
        }
        onOpenAutoFocus={(event) => { event.preventDefault(); form.setFocus("title"); }}
        title="Create a task from this message"
      >
        <blockquote className="mb-5 max-h-28 overflow-y-auto rounded-lg border-l-2 border-primary/40 bg-muted/60 px-3 py-2 text-13 text-pretty whitespace-pre-wrap text-muted-foreground">
          {message.body}
        </blockquote>
        <form className="grid gap-5" id={formId} noValidate onSubmit={form.handleSubmit(submit)}>
          <Field error={errors.title?.message} label="Task title">
            {(control) => <Input {...control} autoComplete="off" maxLength={150} {...form.register("title")} />}
          </Field>
          <Field error={errors.description?.message} label="Description">
            {(control) => <Textarea {...control} className="min-h-24" maxLength={10000} {...form.register("description")} />}
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Priority">
              {(control) => (
                <Select {...control} {...form.register("priority")}>
                  {(["high", "medium", "low"] as const).map((value) => <option key={value} value={value}>{priorityLabels[value]}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Deadline" optional>
              {(control) => <Input {...control} type="date" {...form.register("deadline")} />}
            </Field>
          </div>
          {requestError && <Notice tone="danger">{requestError}</Notice>}
        </form>
      </DialogContent>
    </Dialog>
  );
}
