import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AskBox } from "@/ai/ask-box";
import { Notice } from "@/components/ui/notice";
import { ConnectedAppsLine } from "@/integrations/connected-apps-line";
import type { Workspace } from "@/workspaces/workspace-context";

const suggestions = [
  "What needs my attention this week?",
  "What changed this week?",
  "Which tasks are overdue?",
];

type HomeAskProps = {
  workspace: Workspace;
  canManage: boolean;
  /** For the question box, so other parts of Home can bring you to it. */
  id: string;
};

/** The way into the assistant from Home. The question goes with you, so the answer starts straight away. */
export function HomeAsk({ workspace, canManage, id }: HomeAskProps) {
  const navigate = useNavigate();
  const [question, setQuestion] = useState("");
  const ask = (text: string) => navigate("/assistant", { state: { question: text.trim() } });

  if (workspace.assistant_disabled) {
    return (
      <Notice className="max-w-3xl" title="The assistant is turned off for this workspace" tone="neutral">
        {canManage
          ? <>You can turn it on in <Link className="rounded-sm font-semibold text-brand hover:underline" to="/settings">Settings</Link>.</>
          : "An owner or admin can turn it on in Settings."}
      </Notice>
    );
  }

  return (
    <div className="max-w-3xl">
      <AskBox id={id} label="Ask the assistant" onChange={setQuestion} onSubmit={() => ask(question)} placeholder="Ask anything about your work" value={question} />
      <ul aria-label="Suggested questions" className="mt-3 flex flex-wrap gap-2">
        {suggestions.map((suggestion) => (
          <li key={suggestion}>
            <button
              className="rounded-lg border bg-card/80 px-3 py-1.5 text-left text-13 text-muted-foreground shadow-xs transition-colors hover:border-input hover:text-foreground pointer-coarse:py-2.5"
              onClick={() => ask(suggestion)}
              type="button"
            >
              {suggestion}
            </button>
          </li>
        ))}
      </ul>
      <ConnectedAppsLine className="mt-5" workspaceId={workspace.id} />
    </div>
  );
}
