import { useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { getSupabaseClient } from "@/lib/supabase";
import { invitationToken } from "./team-data";

type InviteDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  workspaceName: string;
};

/** Creates a single-use invitation link to share by hand. Give it a new key each time it opens. */
export function InviteDialog({ open, onOpenChange, workspaceId, workspaceName }: InviteDialogProps) {
  const formId = useId();
  const emailRef = useRef<HTMLInputElement | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitedEmail, setInvitedEmail] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [inviting, setInviting] = useState(false);

  async function sendInvite(event: FormEvent) {
    event.preventDefault();
    if (!inviteEmail.trim()) {
      setInviteError("Enter the email address they sign in with.");
      emailRef.current?.focus();
      return;
    }
    setInviting(true);
    setInviteError("");
    setInviteLink("");
    const { data, error } = await getSupabaseClient().rpc("create_workspace_invitation", {
      p_workspace_id: workspaceId,
      p_email: inviteEmail.trim(),
    });
    setInviting(false);
    const token = error ? null : invitationToken(data);
    if (!token) {
      setInviteError("We couldn't create an invitation. Check the email address and try again.");
      return;
    }
    setInviteLink(`${window.location.origin}/accept-invite?token=${token}`);
    setInvitedEmail(inviteEmail.trim());
    setInviteEmail("");
  }

  function inviteAnother() {
    setInviteLink("");
    setInvitedEmail("");
    window.setTimeout(() => emailRef.current?.focus(), 0);
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        description={`They'll join ${workspaceName} as a member. You can change their role once they're in.`}
        footer={inviteLink ? (
          <>
            <Button onClick={inviteAnother} variant="outline">Invite someone else</Button>
            <DialogClose asChild><Button>Done</Button></DialogClose>
          </>
        ) : (
          <>
            <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
            <Button form={formId} loading={inviting} type="submit">Create invite link</Button>
          </>
        )}
        onOpenAutoFocus={(event) => { event.preventDefault(); emailRef.current?.focus(); }}
        title="Invite someone"
      >
        {inviteLink ? (
          <div className="space-y-4">
            <Notice tone="success">The link for {invitedEmail} is ready.</Notice>
            <Field hint="It works once, only for that email address, and for 7 days. ProjectOS doesn't send it, so share it with them yourself." label="Invite link">
              {(control) => (
                <div className="flex flex-wrap gap-2">
                  <Input {...control} className="min-w-0 flex-1 font-mono text-13" onFocus={(event) => event.currentTarget.select()} readOnly value={inviteLink} />
                  <CopyButton label="Copy link" text={inviteLink} />
                </div>
              )}
            </Field>
          </div>
        ) : (
          <form id={formId} noValidate onSubmit={(event) => void sendInvite(event)}>
            <Field error={inviteError} hint={inviteError ? undefined : "Use the address they'll sign in with. The link only works for it."} label="Email address">
              {(control) => (
                <Input
                  {...control}
                  autoComplete="off"
                  disabled={inviting}
                  maxLength={320}
                  onChange={(event) => setInviteEmail(event.target.value)}
                  placeholder="name@company.com"
                  ref={emailRef}
                  type="email"
                  value={inviteEmail}
                />
              )}
            </Field>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
