import { useId, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { getSupabaseClient } from "@/lib/supabase";
import type { ProjectRecord } from "./project-context";
import { projectTasksKey, useProjectParticipants } from "./project-data";
import { priorityLabels } from "./task-labels";

const newTaskSchema = z.object({
  title: z.string().trim().min(1, "Enter a task title.").max(150, "Use 150 characters or fewer."),
  description: z.string().max(10000, "Use 10,000 characters or fewer."),
  assigneeId: z.string(),
  priority: z.enum(["high", "medium", "low"]),
  deadline: z.string(),
});
type NewTaskFields = z.infer<typeof newTaskSchema>;

const priorityOptions = (["high", "medium", "low"] as const).map((value) => ({ value, label: priorityLabels[value] }));

type NewTaskDialogProps = {
  project: ProjectRecord;
  currentUserId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** Adding a task by hand. Give it a new key each time it opens, so it starts empty. */
export function NewTaskDialog({ project, currentUserId, open, onOpenChange }: NewTaskDialogProps) {
  const queryClient = useQueryClient();
  const formId = useId();
  const [requestError, setRequestError] = useState("");
  const participants = useProjectParticipants(project);
  const form = useForm<NewTaskFields>({
    resolver: zodResolver(newTaskSchema),
    defaultValues: { title: "", description: "", assigneeId: "", priority: "medium", deadline: "" },
  });
  const { errors } = form.formState;

  async function createTask(fields: NewTaskFields) {
    setRequestError("");
    const { error } = await getSupabaseClient().from("tasks").insert({
      project_id: project.id,
      title: fields.title,
      description: fields.description.trim() || null,
      assignee_id: fields.assigneeId || null,
      priority: fields.priority,
      deadline: fields.deadline || null,
    });
    if (error) {
      setRequestError("We couldn't create the task. Check who it's assigned to and your access to the project, then try again.");
      return;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: projectTasksKey(project.id) }),
      queryClient.invalidateQueries({ queryKey: ["workspace-tasks", project.workspace_id] }),
    ]);
    onOpenChange(false);
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        footer={
          <>
            <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
            <Button form={formId} loading={form.formState.isSubmitting} type="submit">Create task</Button>
          </>
        }
        onOpenAutoFocus={(event) => { event.preventDefault(); form.setFocus("title"); }}
        title="New task"
      >
        <form className="grid gap-5" id={formId} noValidate onSubmit={form.handleSubmit(createTask)}>
          <Field error={errors.title?.message} label="Task title">
            {(control) => <Input {...control} autoComplete="off" maxLength={150} placeholder="What needs to get done?" {...form.register("title")} />}
          </Field>
          <Field error={errors.description?.message} label="Description" optional>
            {(control) => <Textarea {...control} className="min-h-20" maxLength={10000} {...form.register("description")} />}
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field hint={participants.isError ? "People couldn't load. You can still save it without assigning anyone." : undefined} label="Assigned to">
              {(control) => (
                <Select {...control} disabled={participants.isPending} {...form.register("assigneeId")}>
                  <option value="">No one yet</option>
                  {(participants.data ?? []).map((person) => (
                    <option key={person.id} value={person.id}>{person.display_name}{person.id === currentUserId ? " (you)" : ""}</option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Deadline" optional>
              {(control) => <Input {...control} type="date" {...form.register("deadline")} />}
            </Field>
          </div>
          <div className="grid gap-1.5">
            <span aria-hidden="true" className="text-13 font-semibold">Priority</span>
            <Controller
              control={form.control}
              name="priority"
              render={({ field }) => <Segmented className="w-full sm:w-auto sm:justify-self-start" label="Priority" onChange={field.onChange} options={priorityOptions} value={field.value} />}
            />
          </div>
          {requestError && <Notice tone="danger">{requestError}</Notice>}
        </form>
      </DialogContent>
    </Dialog>
  );
}
