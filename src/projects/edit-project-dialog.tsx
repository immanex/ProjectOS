import { useId, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { getSupabaseClient } from "@/lib/supabase";
import type { ProjectRecord } from "./project-context";
import { ProjectFormFields } from "./project-form-fields";
import { knownProjectColor, projectFormSchema, type ProjectFormValues } from "./project-form-schema";

type EditProjectDialogProps = {
  project: ProjectRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** Name, description, color and dates. Who can open a project is settled when it's created. */
export function EditProjectDialog({ project, open, onOpenChange }: EditProjectDialogProps) {
  const queryClient = useQueryClient();
  const formId = useId();
  const [requestError, setRequestError] = useState("");
  const form = useForm<ProjectFormValues>({
    resolver: zodResolver(projectFormSchema),
    defaultValues: {
      name: project.name,
      description: project.description ?? "",
      visibility: project.visibility === "private" ? "private" : "workspace-visible",
      color: knownProjectColor(project.color),
      startDate: project.start_date ?? "",
      deadline: project.deadline ?? "",
    },
  });

  async function submit(fields: ProjectFormValues) {
    setRequestError("");
    const { data, error } = await getSupabaseClient().from("projects").update({
      name: fields.name,
      description: fields.description.trim() || null,
      color: fields.color,
      start_date: fields.startDate || null,
      deadline: fields.deadline || null,
    }).eq("id", project.id).select("id").maybeSingle();
    if (error || !data) {
      setRequestError("We couldn't save these changes. Check your access and try again.");
      return;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["project", project.workspace_id, project.id] }),
      queryClient.invalidateQueries({ queryKey: ["projects", project.workspace_id] }),
    ]);
    onOpenChange(false);
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        footer={
          <>
            <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
            <Button form={formId} loading={form.formState.isSubmitting} type="submit">Save changes</Button>
          </>
        }
        onOpenAutoFocus={(event) => { event.preventDefault(); form.setFocus("name"); }}
        title="Edit project"
      >
        <form id={formId} noValidate onSubmit={form.handleSubmit(submit)}>
          <ProjectFormFields form={form} />
          {requestError && <Notice className="mt-5" tone="danger">{requestError}</Notice>}
        </form>
      </DialogContent>
    </Dialog>
  );
}
