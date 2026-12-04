import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { GoogleCalendarLogo } from "@/components/brand/app-logos";
import { ConnectionProgress } from "@/integrations/connection-progress";
import { getSupabaseClient } from "@/lib/supabase";

type Callback = { code: string | null; state: string | null; error: string | null };
let captured: Callback | null = null;
let completion: Promise<boolean> | null = null;

function capture(): Callback {
  if (captured) return captured;
  const url = new URL(window.location.href);
  captured = {
    code: url.searchParams.get("code"),
    state: url.searchParams.get("state"),
    error: url.searchParams.get("error"),
  };
  window.history.replaceState(window.history.state, document.title, url.pathname);
  return captured;
}

export default function GoogleCalendarCallbackPage() {
  const navigate = useNavigate();
  const [callback] = useState(capture);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState("This only takes a moment.");
  useEffect(() => {
    let active = true;
    const finish = async () => {
      if (callback.error || !callback.code || !callback.state) {
        if (active) { setFailed(true); setMessage("Google didn't give ProjectOS access, so nothing was connected. You can try again whenever you like."); }
        return;
      }
      completion ??= getSupabaseClient().functions.invoke("google-calendar-oauth-complete", {
        body: { code: callback.code, state: callback.state },
      }).then(({ data, error }) => !error && Boolean(data?.connectionId)).catch(() => false);
      if (!await completion || !active) {
        if (active) { setFailed(true); setMessage("We couldn't finish connecting Google Calendar. Go back and try again."); }
        return;
      }
      navigate("/integrations", { replace: true, state: { googleCalendarConnected: true } });
    };
    void finish();
    return () => { active = false; };
  }, [callback, navigate]);
  return <ConnectionProgress app="Google Calendar" failed={failed} logo={<GoogleCalendarLogo className="size-7" />} message={message} />;
}
