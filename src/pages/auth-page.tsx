import { useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { z } from "zod";
import { getSupabaseClient } from "@/lib/supabase";

const emailSchema = z.email();
const passwordSchema = z.string().min(8, "Use at least 8 characters.");

type Mode = "sign-in" | "register" | "forgot";

function authMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message.includes("invalid login credentials")) return "Email or password is incorrect.";
  if (message.includes("already registered")) return "We couldn't create that account. Try signing in or use password recovery.";
  if (message.includes("rate limit")) return "Too many attempts. Please wait a moment and try again.";
  if (message.includes("password")) return "Choose a password with at least 8 characters.";
  return "We couldn't complete that request. Check your details and try again.";
}

export default function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState<Mode>("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");

    const parsedEmail = emailSchema.safeParse(email.trim());
    if (!parsedEmail.success) {
      setError("Enter a valid email address.");
      return;
    }

    if (mode !== "forgot") {
      const parsedPassword = passwordSchema.safeParse(password);
      if (!parsedPassword.success) {
        setError(parsedPassword.error.issues[0]?.message ?? "Enter a valid password.");
        return;
      }
    }

    if (mode === "register" && displayName.trim().length > 100) {
      setError("Your name must be 100 characters or fewer.");
      return;
    }

    setBusy(true);
    try {
      const supabase = getSupabaseClient();
      if (mode === "sign-in") {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: parsedEmail.data,
          password,
        });
        if (authError) throw authError;
        const from = (location.state as { from?: string } | null)?.from;
        navigate(from || "/", { replace: true });
      } else if (mode === "register") {
        const { data, error: authError } = await supabase.auth.signUp({
          email: parsedEmail.data,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/`,
            data: { display_name: displayName.trim() || parsedEmail.data.split("@")[0] },
          },
        });
        if (authError) throw authError;
        if (data.session) navigate("/", { replace: true });
        else setNotice("Check your email to confirm your account, then sign in.");
      } else {
        const { error: authError } = await supabase.auth.resetPasswordForEmail(parsedEmail.data, {
          redirectTo: `${window.location.origin}/update-password`,
        });
        if (authError) throw authError;
        setNotice("If an account exists for that email, a recovery link is on its way.");
      }
    } catch (authError) {
      setError(authMessage(authError));
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "register" ? "Create your account" : mode === "forgot" ? "Reset your password" : "Welcome back";

  return (
    <main className="grid min-h-svh place-items-center bg-[#080d18] px-5 py-10 text-[#e9edf5]">
      <section className="w-full max-w-md rounded-2xl border border-[#26344a] bg-[#121a29] p-7 shadow-2xl sm:p-9">
        <div className="mb-7 flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-[#8270ff] text-lg font-extrabold text-white shadow-[0_0_25px_#7061f94a]">P</span>
          <span className="text-xl font-extrabold tracking-tight text-white">ProjectOS</span>
        </div>
        <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#a29cff]">Your team's work, in one place</p>
        <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-white">{title}</h1>
        <p className="mt-2 text-sm leading-6 text-[#8f9eb8]">
          {mode === "register" ? "Create a secure workspace for your team." : mode === "forgot" ? "We'll email a secure recovery link if an account matches." : "Sign in to continue to your workspace."}
        </p>

        <form className="mt-7 space-y-4" onSubmit={handleSubmit} noValidate>
          {mode === "register" && (
            <label className="block text-sm font-semibold text-[#b7c5d8]">
              Your name
              <input
                autoComplete="name"
                className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc] outline-none placeholder:text-[#6f7d94] focus:border-[#8270ff]"
                maxLength={100}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="Name your teammates will recognize"
                value={displayName}
              />
            </label>
          )}
          <label className="block text-sm font-semibold text-[#b7c5d8]">
            Email
            <input
              autoComplete="email"
              className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc] outline-none placeholder:text-[#6f7d94] focus:border-[#8270ff]"
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              required
              type="email"
              value={email}
            />
          </label>
          {mode !== "forgot" && (
            <label className="block text-sm font-semibold text-[#b7c5d8]">
              Password
              <input
                autoComplete={mode === "register" ? "new-password" : "current-password"}
                className="mt-2 w-full rounded-lg border border-[#34435d] bg-[#0d1523] px-3 py-3 text-[#e6edfc] outline-none placeholder:text-[#6f7d94] focus:border-[#8270ff]"
                minLength={8}
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
            </label>
          )}
          {error && <p className="rounded-lg border border-[#743749] bg-[#3d1f2c] px-3 py-2 text-sm text-[#ffd0d8]" role="alert">{error}</p>}
          {notice && <p className="rounded-lg border border-[#3c6a66] bg-[#1e3738] px-3 py-2 text-sm text-[#c6f1e7]" role="status">{notice}</p>}
          <button
            className="w-full rounded-lg border border-[#8e7dff] bg-[#7868f9] px-4 py-3 font-bold text-white transition hover:bg-[#8c7bff] disabled:cursor-not-allowed disabled:opacity-60"
            disabled={busy}
            type="submit"
          >
            {busy ? "Please wait…" : mode === "register" ? "Create account" : mode === "forgot" ? "Send recovery link" : "Sign in"}
          </button>
        </form>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 text-sm text-[#9aa6bd]">
          {mode === "sign-in" ? (
            <>
              <button className="text-[#b5aaff] hover:underline" onClick={() => { setMode("forgot"); setError(""); setNotice(""); }} type="button">Forgot password?</button>
              <button className="text-[#b5aaff] hover:underline" onClick={() => { setMode("register"); setError(""); setNotice(""); }} type="button">Create account</button>
            </>
          ) : (
            <button className="text-[#b5aaff] hover:underline" onClick={() => { setMode("sign-in"); setError(""); setNotice(""); }} type="button">Back to sign in</button>
          )}
        </div>
      </section>
    </main>
  );
}
