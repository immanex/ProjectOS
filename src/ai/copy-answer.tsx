import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";

/** Source marks and bold markers mean nothing once pasted into an email. */
const plain = (answer: string) => answer.replace(/\s?\[S\d{1,2}\]/gu, "").replaceAll("**", "");

export function CopyAnswer({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2_000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(plain(text));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Tooltip content={copied ? "Copied" : "Copy answer"} side="bottom">
      <Button aria-label={copied ? "Copied" : "Copy answer"} className="text-subtle-foreground" onClick={() => void copy()} size="icon-sm" variant="ghost">
        {copied ? <Check aria-hidden="true" className="text-success" /> : <Copy aria-hidden="true" />}
      </Button>
    </Tooltip>
  );
}
