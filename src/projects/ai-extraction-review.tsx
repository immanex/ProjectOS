import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, MessageSquareQuote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Badge, Status } from "@/components/ui/status";
import { cn } from "@/lib/cn";
import { getSupabaseClient } from "@/lib/supabase";
import type { ProjectRecord } from "@/projects/project-context";
import { useProjectParticipants } from "@/projects/project-data";

export type ExtractedProposal = {
  kind: "task" | "decision";
  title: string;
  description: string;
  rationale: string;
  deadline: string | null;
  suggested_assignee_id: string | null;
  source: { id: string; project_sequence: number; excerpt: string };
};

type ReviewDraft = ExtractedProposal & {
  assigneeId: string;
  state: "pending" | "created" | "rejected";
  error: string;
};

/** What the assistant found in the selected messages. Nothing is written until each one is approved. Open while mounted. */
export default function AIExtractionReview({
  project,
  proposals,
  onClose,
}: {
  project: ProjectRecord;
  proposals: ExtractedProposal[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<ReviewDraft[]>(() => proposals.map((proposal) => ({
    ...proposal,
    assigneeId: proposal.suggested_assignee_id ?? "",
    state: "pending",
    error: "",
  })));
  const [busyId, setBusyId] = useState<number | null>(null);
  const participantsQuery = useProjectParticipants(project);

  function updateDraft(index: number, update: Partial<ReviewDraft>) {
    setDrafts((current) => current.map((draft, itemIndex) => itemIndex === index ? { ...draft, error: "", ...update } : draft));
  }

  async function approve(draft: ReviewDraft, index: number) {
    if (!draft.title.trim() || draft.title.trim().length > 150) {
      updateDraft(index, { error: "Enter a title between 1 and 150 characters." });
      return;
    }
    if (draft.kind === "decision" && !draft.rationale.trim()) {
      updateDraft(index, { error: "Say why this was decided before saving it." });
      return;
    }
    setBusyId(index);
    const client = getSupabaseClient();
    const result = draft.kind === "task"
      ? await client.from("tasks").insert({
          project_id: project.id,
          title: draft.title.trim(),
          description: draft.description.trim() || null,
          assignee_id: draft.assigneeId || null,
          deadline: draft.deadline || null,
          source_message_id: draft.source.id,
        }).select("id").maybeSingle()
      : await client.from("decisions").insert({
          project_id: project.id,
          title: draft.title.trim(),
          rationale: draft.rationale.trim(),
          source_message_id: draft.source.id,
        }).select("id").maybeSingle();
    setBusyId(null);
    if (result.error || !result.data) {
      updateDraft(index, { error: "We couldn't save this. Check your access to the project and who it's assigned to, then try again." });
      return;
    }
    setDrafts((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, state: "created", error: "" } : item));
    await queryClient.invalidateQueries({ predicate: (query) => [
      "project-tasks", "project-decisions", "workspace-tasks", "recent-decisions", "my-tasks",
    ].includes(String(query.queryKey[0])) });
  }

  const people = participantsQuery.data ?? [];
  const remaining = drafts.filter((draft) => draft.state === "pending").length;

  return (
    <Dialog onOpenChange={(open) => { if (!open) onClose(); }} open>
      <DialogContent
        description={drafts.length === 0
          ? undefined
          : "Suggested by the assistant from the messages you chose. Edit anything that's not quite right. Nothing is added until you approve it."}
        footer={<DialogClose asChild><Button variant={remaining === 0 ? "primary" : "outline"}>{remaining === 0 ? "Done" : "Close"}</Button></DialogClose>}
        size="lg"
        title="Review what the assistant found"
      >
        {participantsQuery.isError && <Notice className="mb-4" tone="warning">People in the project couldn't load. Tasks can still be saved without anyone assigned.</Notice>}
        {drafts.length === 0 && (
          <p className="rounded-xl border border-dashed border-border-strong px-4 py-8 text-center text-sm text-muted-foreground" role="status">
            No clear tasks or decisions were found in those messages.
          </p>
        )}

        <div className="space-y-4">
          {drafts.map((draft, index) => {
            const locked = draft.state !== "pending";
            return (
              <article
                aria-label={`${draft.kind === "task" ? "Suggested task" : "Suggested decision"} ${index + 1} of ${drafts.length}`}
                className={cn("rounded-xl border bg-card p-4 shadow-xs sm:p-5", draft.state === "rejected" && "bg-muted/50 shadow-none")}
                key={`${draft.kind}-${draft.source.id}-${index}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <Badge tone={draft.kind === "task" ? "brand" : "info"}>{draft.kind === "task" ? "Task" : "Decision"}</Badge>
                  {draft.state === "created" ? <Status tone="success">Created</Status>
                    : draft.state === "rejected" ? <Status tone="neutral">Rejected</Status>
                      : <Status tone="brand">Waiting for you</Status>}
                </div>

                {draft.state === "rejected" ? (
                  <p className="mt-3 text-sm text-muted-foreground line-through decoration-border-strong">{draft.title}</p>
                ) : (
                  <div className="mt-4 grid gap-4">
                    <Field label="Title">
                      {(control) => <Input {...control} disabled={locked} maxLength={150} onChange={(event) => updateDraft(index, { title: event.target.value })} value={draft.title} />}
                    </Field>
                    {draft.kind === "task" ? (
                      <>
                        <Field label="Description">
                          {(control) => <Textarea {...control} className="min-h-20" disabled={locked} maxLength={10000} onChange={(event) => updateDraft(index, { description: event.target.value })} value={draft.description} />}
                        </Field>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <Field label="Assignee">
                            {(control) => (
                              <Select
                                {...control}
                                disabled={locked || participantsQuery.isPending || participantsQuery.isError}
                                onChange={(event) => updateDraft(index, { assigneeId: event.target.value })}
                                value={people.some((person) => person.id === draft.assigneeId) ? draft.assigneeId : ""}
                              >
                                <option value="">No one yet</option>
                                {people.map((person) => <option key={person.id} value={person.id}>{person.display_name}</option>)}
                              </Select>
                            )}
                          </Field>
                          <Field label="Deadline" optional>
                            {(control) => <Input {...control} disabled={locked} onChange={(event) => updateDraft(index, { deadline: event.target.value || null })} type="date" value={draft.deadline ?? ""} />}
                          </Field>
                        </div>
                      </>
                    ) : (
                      <Field label="Why">
                        {(control) => <Textarea {...control} className="min-h-24" disabled={locked} maxLength={10000} onChange={(event) => updateDraft(index, { rationale: event.target.value })} value={draft.rationale} />}
                      </Field>
                    )}
                  </div>
                )}

                <p className="mt-4 flex items-start gap-2 rounded-lg border-l-2 border-primary/40 bg-muted/60 px-3 py-2 text-13 text-muted-foreground">
                  <MessageSquareQuote aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand" />
                  <span className="min-w-0 line-clamp-3 text-pretty whitespace-pre-wrap"><span className="font-medium text-foreground">From the chat:</span> {draft.source.excerpt}</span>
                </p>
                {draft.error && <p className="mt-3 text-13 font-medium text-danger" role="alert">{draft.error}</p>}
                {draft.state === "pending" && (
                  <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button disabled={busyId !== null} onClick={() => updateDraft(index, { state: "rejected" })} variant="outline">Reject</Button>
                    <Button disabled={busyId !== null && busyId !== index} loading={busyId === index} onClick={() => void approve(draft, index)}>
                      {busyId !== index && <Check aria-hidden="true" />}Approve and create
                    </Button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
