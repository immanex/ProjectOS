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
import type { ProjectRecord } from "./project-context";
import { useMessageSources } from "./project-data";

const decisionSchema = z.object({
  title: z.string().trim().min(1, "Say what was decided.").max(150, "Use 150 characters or fewer."),
  rationale: z.string().trim().min(1, "Say why, so the reason isn't lost.").max(10000, "Use 10,000 characters or fewer."),
  sourceMessageId: z.string(),
});
type DecisionFields = z.infer<typeof decisionSchema>;

const excerpt = (body: string, length = 85) => (body.length > length ? `${body.slice(0, length).trimEnd()}…` : body);

type RecordDecisionDialogProps = {
  project: ProjectRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** Writing down a decision and the reason for it. Give it a new key each time it opens, so it starts empty. */
export function RecordDecisionDialog({ project, open, onOpenChange }: RecordDecisionDialogProps) {
  const queryClient = useQueryClient();
  const formId = useId();
  const [requestError, setRequestError] = useState("");
  const sources = useMessageSources(project.id);
  const form = useForm<DecisionFields>({
    resolver: zodResolver(decisionSchema),
    defaultValues: { title: "", rationale: "", sourceMessageId: "" },
  });
  const { errors } = form.formState;

  async function createDecision(fields: DecisionFields) {
    setRequestError("");
    const { error } = await getSupabaseClient().from("decisions").insert({
      project_id: project.id,
      title: fields.title,
      rationale: fields.rationale,
      source_message_id: fields.sourceMessageId || null,
    });
    if (error) {
      setRequestError("We couldn't save this decision. Check your access to the project and try again.");
      return;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["project-decisions", project.id] }),
      queryClient.invalidateQueries({ queryKey: ["recent-decisions"] }),
    ]);
    onOpenChange(false);
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        description="Write down what the team settled on and why, so nobody has to dig through the conversation for it later."
        footer={
          <>
            <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
            <Button form={formId} loading={form.formState.isSubmitting} type="submit">Save decision</Button>
          </>
        }
        onOpenAutoFocus={(event) => { event.preventDefault(); form.setFocus("title"); }}
        title="Record a decision"
      >
        <form className="grid gap-5" id={formId} noValidate onSubmit={form.handleSubmit(createDecision)}>
          <Field error={errors.title?.message} label="What was decided">
            {(control) => <Input {...control} autoComplete="off" maxLength={150} placeholder="For example, Keep the minimum order at five kilos" {...form.register("title")} />}
          </Field>
          <Field error={errors.rationale?.message} label="Why">
            {(control) => <Textarea {...control} className="min-h-28" maxLength={10000} {...form.register("rationale")} />}
          </Field>
          <Field hint={sources.isError ? "Messages couldn't load. You can still save it without one." : undefined} label="From a chat message" optional>
            {(control) => (
              <Select {...control} disabled={sources.isPending} {...form.register("sourceMessageId")}>
                <option value="">None</option>
                {(sources.data ?? []).map((message) => <option key={message.id} value={message.id}>{excerpt(message.body)}</option>)}
              </Select>
            )}
          </Field>
          {requestError && <Notice tone="danger">{requestError}</Notice>}
        </form>
      </DialogContent>
    </Dialog>
  );
}
