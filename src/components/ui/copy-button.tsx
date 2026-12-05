import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "./button";

type CopyButtonProps = { text: string; label?: string; className?: string };

/** Copies text and says so for a moment. If the browser won't allow it, says how to copy by hand. */
export function CopyButton({ text, label = "Copy", className }: CopyButtonProps) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), 2_500);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return (
    <>
      <Button className={className} onClick={() => void copy()} variant="outline">
        {state === "copied" ? <Check aria-hidden="true" className="text-success" /> : <Copy aria-hidden="true" />}
        {state === "copied" ? "Copied" : label}
      </Button>
      <span className="sr-only" role="status">{state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy. Select the text and copy it instead." : ""}</span>
      {state === "failed" && <p className="basis-full text-13 text-muted-foreground">Your browser didn't allow copying. Select the text and copy it instead.</p>}
    </>
  );
}
