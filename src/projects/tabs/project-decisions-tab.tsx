import { useState } from "react";
import { BookOpenCheck, MessageSquareQuote, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { List } from "@/components/ui/card";
import { confirmAction } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MetaList } from "@/components/ui/meta-list";
import { Notice } from "@/components/ui/notice";
import { EmptyState, ErrorState, SkeletonList } from "@/components/ui/states";
import { TimeAgo } from "@/components/ui/time-ago";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";
import { useMessageSources, useNames, useProjectDecisions, type ProjectDecision } from "@/projects/project-data";
import { RecordDecisionDialog } from "@/projects/record-decision-dialog";
import { useWorkspace } from "@/workspaces/workspace-context";

export default function ProjectDecisionsTab({ currentUserId }: { currentUserId: string }) {
  const project = useProject();
  const { role } = useWorkspace();
  const queryClient = useQueryClient();
  const [requestError, setRequestError] = useState("");
  const [recordDialog, setRecordDialog] = useState({ open: false, key: 0 });
  const canManage = role === "owner" || role === "admin";
  const active = project.status === "active";

  const decisionsQuery = useProjectDecisions(project.id);
  const sources = useMessageSources(project.id);
  const decisions = decisionsQuery.data ?? [];
  const names = useNames(decisions.map((decision) => decision.author_id));
  const openRecord = () => setRecordDialog((current) => ({ open: true, key: current.key + 1 }));

  async function deleteDecision(decision: ProjectDecision) {
    const confirmed = await confirmAction({
      title: `Remove “${decision.title}”?`,
      description: "It will be removed from this project for everyone.",
      confirmLabel: "Remove decision",
      tone: "danger",
    });
    if (!confirmed) return;
    setRequestError("");
    const { data, error } = await getSupabaseClient().from("decisions")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", decision.id)
      .eq("project_id", project.id)
      .select("id")
      .maybeSingle();
    if (error || !data) {
      setRequestError("We couldn't remove that decision. Only the person who recorded it, or a workspace owner or admin, can.");
      return;
    }
    await Promise.all([
      decisionsQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: ["recent-decisions"] }),
    ]);
  }

  return (
    <div>
      {decisionsQuery.isPending ? (
        <SkeletonList label="Loading decisions" rows={3} />
      ) : decisionsQuery.isError ? (
        <ErrorState onRetry={() => void decisionsQuery.refetch()} retrying={decisionsQuery.isFetching} title="Decisions didn't load" />
      ) : decisions.length === 0 ? (
        <EmptyState
          action={active ? <Button onClick={openRecord}><Plus aria-hidden="true" />Record a decision</Button> : undefined}
          icon={<BookOpenCheck />}
          title="No decisions yet"
        >
          Write down what the team settles on and why, so the reason is easy to find when someone asks later.
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="text-13 text-muted-foreground">{decisions.length === 1 ? "1 decision" : `${decisions.length} decisions`}, newest first</p>
            {active && <Button onClick={openRecord}><Plus aria-hidden="true" />Record a decision</Button>}
          </div>
          {requestError && <Notice className="mt-5" onDismiss={() => setRequestError("")} tone="danger">{requestError}</Notice>}
          <List className="mt-5">
            {decisions.map((decision) => {
              const source = decision.source_message_id ? sources.data?.find((message) => message.id === decision.source_message_id) : undefined;
              const author = names.data?.get(decision.author_id) ?? "Someone";
              const canDelete = active && (decision.author_id === currentUserId || canManage);
              return (
                <li className="flex items-start gap-3 px-4 py-4 sm:px-5" key={decision.id}>
                  <article className="min-w-0 flex-1">
                    <h2 className="text-15 font-semibold tracking-[-0.01em] wrap-anywhere">{decision.title}</h2>
                    <p className="mt-1 max-w-[72ch] text-sm text-pretty whitespace-pre-wrap text-muted-foreground">{decision.rationale}</p>
                    {decision.source_message_id && (
                      <Link className="mt-3 flex max-w-[72ch] items-start gap-2 rounded-lg border-l-2 border-primary/40 bg-muted/60 px-3 py-2 text-13 text-muted-foreground transition-colors hover:bg-muted" to={`/projects/${project.id}/chat`}>
                        <MessageSquareQuote aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand" />
                        <span className="min-w-0">
                          <span className="font-medium text-foreground">From the chat</span>
                          {source && <span className="line-clamp-2 text-pretty"> “{source.body}”</span>}
                        </span>
                      </Link>
                    )}
                    <MetaList className="mt-3 text-xs text-subtle-foreground">
                      <span className="inline-flex items-center gap-2"><Avatar name={author} size="xs" />{decision.author_id === currentUserId ? "You" : author}</span>
                      <TimeAgo value={decision.created_at} />
                    </MetaList>
                  </article>
                  {canDelete && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button aria-label={`More actions for ${decision.title}`} className="-my-1 shrink-0 text-subtle-foreground" size="icon" variant="ghost"><MoreHorizontal aria-hidden="true" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent>
                        <DropdownMenuItem onSelect={() => void deleteDecision(decision)} tone="danger"><Trash2 aria-hidden="true" />Remove decision</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </li>
              );
            })}
          </List>
        </>
      )}

      {active && (
        <RecordDecisionDialog
          key={recordDialog.key}
          onOpenChange={(open) => setRecordDialog((current) => ({ ...current, open }))}
          open={recordDialog.open}
          project={project}
        />
      )}
    </div>
  );
}
