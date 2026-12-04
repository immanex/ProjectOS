import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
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
  const [message, setMessage] = useState("Completing Google Calendar authorization…");
  useEffect(() => {
    let active = true;
    const finish = async () => {
      if (callback.error || !callback.code || !callback.state) {
        if (active) { setFailed(true); setMessage("Google Calendar authorization was cancelled or incomplete."); }
        return;
      }
      completion ??= getSupabaseClient().functions.invoke("google-calendar-oauth-complete", {
        body: { code: callback.code, state: callback.state },
      }).then(({ data, error }) => !error && Boolean(data?.connectionId)).catch(() => false);
      if (!await completion || !active) {
        if (active) { setFailed(true); setMessage("The Google Calendar connection could not be saved. Check the OAuth configuration and try again."); }
        return;
      }
      navigate("/integrations", { replace: true, state: { googleCalendarConnected: true } });
    };
    void finish();
    return () => { active = false; };
  }, [callback, navigate]);
  return <main className="grid min-h-svh place-items-center bg-[#080d18] px-5 text-[#e9edf5]"><section className="w-full max-w-lg rounded-2xl border border-[#26344a] bg-[#121a29] p-8 text-center"><p className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Google Calendar</p><h1 className="mt-2 text-2xl font-extrabold">{failed ? "Connection incomplete" : "Connecting Calendar"}</h1><p className="mt-3 text-sm leading-6 text-[#9aa6bd]" role={failed ? "alert" : "status"}>{message}</p>{failed && <button className="mt-6 rounded-lg bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white" onClick={() => navigate("/integrations", { replace: true })} type="button">Return to Integrations</button>}</section></main>;
}
