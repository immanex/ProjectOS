import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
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
  const [message, setMessage] = useState("Completing the Notion connection…");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    async function complete() {
      if (callback.providerError || !callback.code || !callback.state) {
        if (!active) return;
        setMessage("Notion authorization was cancelled or could not be completed.");
        setFailed(true);
        return;
      }
      completionPromise ??= getSupabaseClient().functions.invoke("notion-oauth-complete", {
        body: { code: callback.code, state: callback.state },
      }).then(({ data, error }) => !error && Boolean(data?.connectionId)).catch(() => false);
      const success = await completionPromise;
      if (!active) return;
      if (!success) {
        setMessage("The Notion connection could not be saved. Return to Integrations and try again.");
        setFailed(true);
        return;
      }
      navigate("/integrations", { replace: true, state: { notionConnected: true } });
    }
    void complete();
    return () => { active = false; };
  }, [callback, navigate]);

  return (
    <main className="grid min-h-svh place-items-center bg-[#080d18] px-5 text-[#e9edf5]">
      <section className="w-full max-w-lg rounded-2xl border border-[#26344a] bg-[#121a29] p-8 text-center">
        <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Notion connection</p>
        <h1 className="mt-2 text-2xl font-extrabold text-white">{failed ? "Connection incomplete" : "Connecting Notion"}</h1>
        <p className="mt-3 text-sm leading-6 text-[#9aa6bd]" role={failed ? "alert" : "status"}>{message}</p>
        {failed && <button className="mt-6 rounded-lg bg-[#7868f9] px-4 py-2.5 text-sm font-bold text-white" onClick={() => navigate("/integrations", { replace: true })} type="button">Return to Integrations</button>}
      </section>
    </main>
  );
}
