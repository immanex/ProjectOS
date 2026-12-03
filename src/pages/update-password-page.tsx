import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/auth-context";
import { getSupabaseClient } from "@/lib/supabase";

export default function UpdatePasswordPage() {
  const { session, loading } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  if (loading) return <main className="grid min-h-svh place-items-center bg-[#080d18] text-[#aab5ca]">Checking your recovery session…</main>;
  if (!session) return <Navigate to="/login" replace />;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 8) {
      setMessage("Use at least 8 characters.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const { error } = await getSupabaseClient().auth.updateUser({ password });
      if (error) throw error;
    } catch {
      setMessage("We couldn't update your password. Request a new recovery link and try again.");
      return;
    } finally {
      setBusy(false);
    }
    setMessage("Your password has been updated.");
    window.setTimeout(() => navigate("/", { replace: true }), 800);
  }

  return (
    <main className="grid min-h-svh place-items-center bg-[#080d18] px-5 text-[#e9edf5]">
      <form className="w-full max-w-md rounded-2xl border border-[#26344a] bg-[#121a29] p-8" onSubmit={handleSubmit}>
        <h1 className="text-2xl font-extrabold text-white">Choose a new password</h1>
        <label className="mt-6 block text-sm font-semibold text-[#b7c5d8]">
          New password
          <input className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc]" minLength={8} onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
        </label>
        {message && <p className="mt-4 text-sm text-[#c6f1e7]" role="status">{message}</p>}
        <button className="mt-5 w-full rounded-lg bg-[#7868f9] px-4 py-3 font-bold text-white disabled:opacity-60" disabled={busy} type="submit">{busy ? "Saving…" : "Update password"}</button>
      </form>
    </main>
  );
}
