import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/auth/auth-context";
import { CenteredPage } from "@/components/brand/centered-page";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { getSupabaseClient } from "@/lib/supabase";
import { useAppStore } from "@/state/app-store";

type Outcome = { workspaceId: string | null } | { failure: "incomplete" | "unconfirmed" | "unusable" | "unknown" };

/** An invitation can be used once, so a second request from the same person shares the first one's result. */
const requests = new Map<string, Promise<Outcome>>();

function accept(token: string, userId: string) {
  const key = `${userId}:${token}`;
  const existing = requests.get(key);
  if (existing) return existing;
  const request = (async (): Promise<Outcome> => {
    try {
      const { data, error } = await getSupabaseClient().rpc("accept_workspace_invitation", { p_token: token });
      if (!error) return { workspaceId: typeof data === "string" ? data : null };
      if (/verified email/iu.test(error.message)) return { failure: "unconfirmed" };
      if (/invalid or expired|INVITATION_NOT_FOUND|INVITATION_EXPIRED|EMAIL_MISMATCH/iu.test(error.message)) return { failure: "unusable" };
      if (/invalid invitation/iu.test(error.message)) return { failure: "incomplete" };
    } catch { /* Reported as unknown below. */ }
    requests.delete(key);
    return { failure: "unknown" };
  })();
  requests.set(key, request);
  return request;
}

export default function AcceptInvitePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, signOut } = useAuth();
  const token = searchParams.get("token");
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(token ? null : { failure: "incomplete" });

  const userId = user?.id;
  useEffect(() => {
    if (!token || !userId) return;
    let active = true;
    let timer: number | undefined;
    void accept(token, userId).then((result) => {
      if (!active) return;
      setOutcome(result);
      if ("failure" in result) return;
      void queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      if (result.workspaceId) useAppStore.getState().setActiveWorkspaceId(result.workspaceId);
      // Give them a moment to see that it worked.
      timer = window.setTimeout(() => navigate("/", { replace: true }), 800);
    });
    return () => { active = false; window.clearTimeout(timer); };
  }, [attempt, navigate, queryClient, token, userId]);

  if (!outcome) {
    return <CenteredPage live="status" title="Joining the workspace" visual={<Spinner className="size-7 text-brand" />}>This only takes a moment.</CenteredPage>;
  }

  if ("workspaceId" in outcome) {
    return (
      <CenteredPage
        live="status"
        title="You're in"
        visual={<span className="grid size-12 place-items-center rounded-full bg-success-soft text-success"><Check aria-hidden="true" className="size-6" /></span>}
      >
        Taking you to your new workspace.
      </CenteredPage>
    );
  }

  const home = <Button asChild variant={outcome.failure === "unknown" ? "outline" : "primary"}><Link to="/">Go to ProjectOS</Link></Button>;

  if (outcome.failure === "unknown") {
    return (
      <CenteredPage
        actions={<><Button onClick={() => { setOutcome(null); setAttempt((value) => value + 1); }}>Try again</Button>{home}</>}
        live="alert"
        title="We couldn't accept the invitation"
      >
        Check your connection and try again. If it keeps happening, ask whoever invited you for a new link.
      </CenteredPage>
    );
  }

  if (outcome.failure === "unconfirmed") {
    return <CenteredPage actions={home} live="alert" title="Confirm your email first">Open the confirmation link we emailed you, then open your invitation again.</CenteredPage>;
  }

  if (outcome.failure === "incomplete") {
    return <CenteredPage actions={home} live="alert" title="This invitation link is incomplete">Open it again from your invitation, or ask whoever sent it for a new one.</CenteredPage>;
  }

  return (
    <CenteredPage
      actions={<>{home}<Button onClick={() => void signOut()} variant="outline">Use a different account</Button></>}
      live="alert"
      title="This invitation can't be used"
    >
      <p>It may have expired, been used already, or been sent to a different email address.</p>
      {user?.email && <p className="mt-3">You're signed in as <strong className="font-semibold wrap-anywhere text-foreground">{user.email}</strong>.</p>}
    </CenteredPage>
  );
}
