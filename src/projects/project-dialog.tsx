import { useId, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { getSupabaseClient } from "@/lib/supabase";
import { projectColors } from "./project-colors";
import { ProjectFormFields } from "./project-form-fields";
import { projectFormSchema, type ProjectFormValues } from "./project-form-schema";

type ProjectDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  onCreated: (projectId: string) => void;
};

/** Creating a project. Give it a new key each time it opens, so it starts empty. */
export function ProjectDialog({ open, onOpenChange, workspaceId, onCreated }: ProjectDialogProps) {
  const formId = useId();
  const [requestError, setRequestError] = useState("");
  const form = useForm<ProjectFormValues>({
    resolver: zodResolver(projectFormSchema),
    defaultValues: { name: "", description: "", visibility: "workspace-visible", color: projectColors[0].value, startDate: "", deadline: "" },
  });

  async function submit(fields: ProjectFormValues) {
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
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        description="A shared place for the work, with its tasks, files, decisions and conversations."
        footer={
          <>
            <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
            <Button form={formId} loading={form.formState.isSubmitting} type="submit">Create project</Button>
          </>
        }
        onOpenAutoFocus={(event) => { event.preventDefault(); form.setFocus("name"); }}
        title="Create a project"
      >
        <form id={formId} noValidate onSubmit={form.handleSubmit(submit)}>
          <ProjectFormFields chooseVisibility form={form} />
          {requestError && <Notice className="mt-5" tone="danger">{requestError}</Notice>}
        </form>
      </DialogContent>
    </Dialog>
  );
}
