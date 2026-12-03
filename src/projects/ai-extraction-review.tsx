import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import type { ProjectRecord } from "@/projects/project-context";

export type ExtractedProposal = {
  kind: "task" | "decision";
  title: string;
  description: string;
  rationale: string;
  deadline: string | null;
  suggested_assignee_id: string | null;
  source: { id: string; project_sequence: number; excerpt: string };
};

type Participant = { id: string; display_name: string };
type ReviewDraft = ExtractedProposal & {
  assigneeId: string;
  state: "pending" | "created" | "rejected";
  error: string;
};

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

  const participantsQuery = useQuery({
    queryKey: ["project-participants", project.id],
    queryFn: async () => {
      const client = getSupabaseClient();
      const { data, error } = project.visibility === "private"
        ? await client.from("project_members").select("user_id").eq("project_id", project.id)
        : await client.from("workspace_members").select("user_id").eq("workspace_id", project.workspace_id);
      if (error) throw error;
      const userIds = (data as { user_id: string }[]).map((row) => row.user_id);
      if (userIds.length === 0) return [] as Participant[];
      const { data: profiles, error: profilesError } = await client.from("profiles").select("id, display_name").in("id", userIds).order("display_name");
      if (profilesError) throw profilesError;
      return profiles as Participant[];
    },
  });

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  function updateDraft(index: number, update: Partial<ReviewDraft>) {
    setDrafts((current) => current.map((draft, itemIndex) => itemIndex === index ? { ...draft, ...update, error: "" } : draft));
  }

  async function approve(draft: ReviewDraft, index: number) {
    if (!draft.title.trim() || draft.title.trim().length > 150) {
      updateDraft(index, { error: "Enter a title between 1 and 150 characters." });
      return;
    }
    if (draft.kind === "decision" && !draft.rationale.trim()) {
      updateDraft(index, { error: "Enter the decision rationale before saving." });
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
      updateDraft(index, { error: "We couldn't save this proposal. Check project access and the selected assignee, then try again." });
      return;
    }
    setDrafts((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, state: "created", error: "" } : item));
    await queryClient.invalidateQueries({ predicate: (query) => [
      "project-tasks", "project-counts", "project-recent-decisions", "my-tasks",
    ].includes(String(query.queryKey[0])) });
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#030711cc] p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section aria-labelledby="ai-review-title" aria-modal="true" className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#35445c] bg-[#151f31] p-5 shadow-2xl sm:p-6" role="dialog">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-[#9d92ff]">AI generated · review required</p><h2 className="mt-1 text-xl font-extrabold text-white" id="ai-review-title">Review proposed actions</h2><p className="mt-1 text-xs leading-5 text-[#8c9ab2]">Edit each proposal, then approve it to create a project record. Nothing has been saved yet.</p></div><button aria-label="Close review" className="rounded-lg p-2 text-[#9aa6bd] hover:bg-[#26344a] hover:text-white" onClick={onClose} type="button"><X size={17} /></button></div>

        {participantsQuery.isError && <p className="mt-4 rounded-lg border border-[#743749] bg-[#3d1f2c] px-3 py-2 text-xs text-[#ffd0d8]" role="alert">Project members couldn't load. Tasks can still be saved without an assignee.</p>}
        {drafts.length === 0 && <p className="mt-5 rounded-lg border border-dashed border-[#34435d] px-4 py-8 text-center text-sm text-[#9aa6bd]" role="status">No concrete tasks or decisions were found in those messages.</p>}

        <div className="mt-5 space-y-4">
          {drafts.map((draft, index) => (
            <article className="rounded-xl border border-[#2f3e58] bg-[#111a29] p-4 sm:p-5" key={`${draft.kind}-${draft.source.id}-${index}`}>
              <div className="flex items-center justify-between gap-3"><span className="rounded-full bg-[#29264c] px-2.5 py-1 text-[10px] font-bold capitalize text-[#c1b8ff]">{draft.kind}</span><span className={`text-[10px] font-semibold ${draft.state === "created" ? "text-[#8bd8c7]" : draft.state === "rejected" ? "text-[#8996ad]" : "text-[#aab5ca]"}`}>{draft.state === "created" ? "Created" : draft.state === "rejected" ? "Rejected" : "Needs review"}</span></div>
              <label className="mt-4 block text-xs font-semibold text-[#b7c5d8]">Title<input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc] disabled:opacity-70" disabled={draft.state !== "pending"} maxLength={150} onChange={(event) => updateDraft(index, { title: event.target.value })} value={draft.title} /></label>
              {draft.kind === "task" ? <>
                <label className="mt-3 block text-xs font-semibold text-[#b7c5d8]">Task description<textarea className="mt-2 min-h-20 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc] disabled:opacity-70" disabled={draft.state !== "pending"} maxLength={10000} onChange={(event) => updateDraft(index, { description: event.target.value })} value={draft.description} /></label>
                <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="block text-xs font-semibold text-[#b7c5d8]">Assignee<select className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc] disabled:opacity-70" disabled={draft.state !== "pending" || participantsQuery.isLoading || participantsQuery.isError} onChange={(event) => updateDraft(index, { assigneeId: event.target.value })} value={participantsQuery.data?.some((person) => person.id === draft.assigneeId) ? draft.assigneeId : ""}><option value="">Unassigned</option>{(participantsQuery.data ?? []).map((person) => <option key={person.id} value={person.id}>{person.display_name}</option>)}</select></label><label className="block text-xs font-semibold text-[#b7c5d8]">Deadline<input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc] disabled:opacity-70" disabled={draft.state !== "pending"} onChange={(event) => updateDraft(index, { deadline: event.target.value || null })} type="date" value={draft.deadline ?? ""} /></label></div>
              </> : <label className="mt-3 block text-xs font-semibold text-[#b7c5d8]">Decision rationale<textarea className="mt-2 min-h-24 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-2.5 text-sm text-[#e6edfc] disabled:opacity-70" disabled={draft.state !== "pending"} maxLength={10000} onChange={(event) => updateDraft(index, { rationale: event.target.value })} value={draft.rationale} /></label>}
              <div className="mt-4 rounded-lg border-l-2 border-[#8274f1] bg-[#182338] px-3 py-2"><p className="text-[10px] font-bold text-[#bdb4ff]">Source message {draft.source.project_sequence}</p><p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs leading-5 text-[#aab7cd]">{draft.source.excerpt}</p></div>
              {draft.error && <p className="mt-3 text-xs text-[#ffb9c6]" role="alert">{draft.error}</p>}
              {draft.state === "pending" && <div className="mt-4 flex justify-end gap-2"><button className="rounded-lg border border-[#34435d] px-3 py-2 text-xs font-semibold text-[#aab5ca] hover:bg-[#202942] disabled:opacity-50" disabled={busyId !== null} onClick={() => updateDraft(index, { state: "rejected" })} type="button">Reject</button><button className="inline-flex items-center gap-1.5 rounded-lg bg-[#7868f9] px-3 py-2 text-xs font-bold text-white hover:bg-[#8c7bff] disabled:opacity-50" disabled={busyId !== null} onClick={() => void approve(draft, index)} type="button"><Check size={13} />{busyId === index ? "Saving…" : "Approve and create"}</button></div>}
            </article>
          ))}
        </div>

        <div className="mt-5 flex justify-end border-t border-[#2b3850] pt-4"><button className="rounded-lg border border-[#34435d] px-4 py-2.5 text-sm font-semibold text-[#cbd5ed]" onClick={onClose} type="button">Close review</button></div>
      </section>
    </div>
  );
}
