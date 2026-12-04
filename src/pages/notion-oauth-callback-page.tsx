import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { NotionLogo } from "@/components/brand/app-logos";
import { ConnectionProgress } from "@/integrations/connection-progress";
import { getSupabaseClient } from "@/lib/supabase";

type OAuthCallback = { code: string | null; state: string | null; providerError: string | null };
let capturedCallback: OAuthCallback | null = null;
let completionPromise: Promise<boolean> | null = null;

function captureOAuthCallback(): OAuthCallback {
  if (capturedCallback) return capturedCallback;
  const url = new URL(window.location.href);
  capturedCallback = {
    code: url.searchParams.get("code"),
    state: url.searchParams.get("state"),
    providerError: url.searchParams.get("error"),
  };
  window.history.replaceState(window.history.state, document.title, url.pathname);
  return capturedCallback;
}

export default function NotionOAuthCallbackPage() {
  const navigate = useNavigate();
  const [callback] = useState<OAuthCallback>(captureOAuthCallback);
  const [message, setMessage] = useState("This only takes a moment.");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    async function complete() {
      if (callback.providerError || !callback.code || !callback.state) {
        if (!active) return;
        setMessage("Notion didn't give ProjectOS access, so nothing was connected. You can try again whenever you like.");
        setFailed(true);
        return;
      }
      completionPromise ??= getSupabaseClient().functions.invoke("notion-oauth-complete", {
        body: { code: callback.code, state: callback.state },
      }).then(({ data, error }) => !error && Boolean(data?.connectionId)).catch(() => false);
      const success = await completionPromise;
      if (!active) return;
      if (!success) {
        setMessage("We couldn't finish connecting Notion. Go back and try again.");
        setFailed(true);
        return;
      }
      navigate("/integrations", { replace: true, state: { notionConnected: true } });
    }
    void complete();
    return () => { active = false; };
  }, [callback, navigate]);

  return <ConnectionProgress app="Notion" failed={failed} logo={<NotionLogo className="size-7" />} message={message} />;
}
