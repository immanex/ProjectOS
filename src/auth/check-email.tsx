import { useEffect, useRef, useState, type ReactNode } from "react";
import { MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";

/** Email providers are asked for at most one message a minute, so there is no point offering sooner. */
const WAIT_SECONDS = 60;

type CheckEmailProps = {
  title: string;
  /** The message itself, announced when this replaces the form. */
  children: ReactNode;
  /** Sends the email again. Resolves to an error message, or null if it went. */
  onResend: () => Promise<string | null>;
  onBack: () => void;
  /** Goes back to the form to correct the address. */
  onChangeEmail: () => void;
  /** False when no email has been sent from this page yet. */
  sent?: boolean;
};

export function CheckEmail({ title, children, onResend, onBack, onChangeEmail, sent = true }: CheckEmailProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [wait, setWait] = useState(sent ? WAIT_SECONDS : 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    if (wait === 0) return;
    const timer = window.setTimeout(() => setWait((seconds) => seconds - 1), 1_000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  async function resend() {
    setBusy(true);
    setError(null);
    setResent(false);
    const failure = await onResend();
    setBusy(false);
    setError(failure);
    if (failure) return;
    setResent(true);
    setWait(WAIT_SECONDS);
  }

  return (
    <div>
      <MailCheck aria-hidden="true" className="mb-5 size-9 text-brand [stroke-width:1.5]" />
      <h1 className="text-[1.875rem] leading-tight font-semibold tracking-[-0.035em] outline-none" ref={heading} tabIndex={-1}>{title}</h1>
      <div className="mt-3 space-y-3 text-15 text-pretty text-muted-foreground wrap-anywhere" role="status">
        {children}
        {resent && <p className="font-medium text-success">We've sent it again.</p>}
      </div>
      {error && <Notice className="mt-5" tone="danger">{error}</Notice>}
      <div className="mt-7 grid gap-2">
        <Button disabled={wait > 0} loading={busy} onClick={() => void resend()} size="lg" variant="outline">
          {wait > 0 ? <span className="tabular-nums">Send again in {wait}s</span> : sent ? "Send it again" : "Send a new link"}
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 text-sm">
          <Button onClick={onChangeEmail} variant="link">Use a different email</Button>
          <Button onClick={onBack} variant="link">Back to sign in</Button>
        </div>
      </div>
    </div>
  );
}
