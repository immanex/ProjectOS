import { useId } from "react";
import { Link } from "react-router-dom";
import { ActionRow } from "@/actions/action-row";
import { actionState, type ActionRecord } from "@/actions/action-records";
import { Button } from "@/components/ui/button";

type RecentActionsProps = {
  actions: ActionRecord[];
  /** Opens an action whose result is unclear, to check it. Left out while that can't be done. */
  onCheck?: (action: ActionRecord) => void;
};

/** What the assistant has done in connected apps lately, with the way to each result. */
export function RecentActions({ actions, onCheck }: RecentActionsProps) {
  const headingId = useId();
  if (actions.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="mt-7">
      <div className="flex items-baseline justify-between gap-3 px-2.5">
        <h2 className="text-xs font-semibold text-subtle-foreground" id={headingId}>Recent actions</h2>
        <Link className="rounded-sm text-xs font-semibold text-brand hover:underline" to="/activity?view=actions">See all</Link>
      </div>
      <ul className="mt-1.5 space-y-0.5">
        {actions.map((action) => (
          <li key={action.id}>
            <ActionRow
              action={action}
              className="rounded-lg px-2.5 py-2"
              footer={onCheck && actionState(action) === "unclear"
                ? <Button aria-label={`Check the result of ${action.title}`} onClick={() => onCheck(action)} size="sm" variant="outline">Check the result</Button>
                : undefined}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
