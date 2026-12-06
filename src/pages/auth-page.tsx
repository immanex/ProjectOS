import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { z } from "zod";
import { AuthHeading, AuthLayout } from "@/auth/auth-layout";
import { CheckEmail } from "@/auth/check-email";
import { isInvitation, returnPath } from "@/auth/return-path";
import type { LinkStatus } from "@/auth/session-hints";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { PasswordInput } from "@/components/ui/password-input";
import { getSupabaseClient } from "@/lib/supabase";

const emailSchema = z.email();
const passwordSchema = z.string().min(8, "Use at least 8 characters.");

type Mode = "sign-in" | "register" | "forgot";
type FieldName = "name" | "email" | "password";
/** Replaces the form once the next step is in the person's inbox. */
type Pending = { kind: "confirm" | "confirm-first" | "recovery"; email: string };

const legalLink = "rounded-sm font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground";

const paths: Record<Mode, string> ={ "sign-in": "/login", register: "/signup", forgot: "/forgot-password" };
const modeFor = (pathname: string): Mode => (pathname === paths.register ? "register" : pathname === paths.forgot ? "forgot" : "sign-in");

const linkMessages: Record<LinkStatus, { tone: "success" | "warning"; text: string }> = {
  confirmed: { tone: "success", text: "Your email address is confirmed. Sign in to continue." },
  expired: { tone: "warning", text: "That confirmation link has expired or was already used. Try signing in. If your address still needs confirming, we'll send a new link." },
  "recovery-expired": { tone: "warning", text: "That recovery link has expired or was already used. Enter your email to get a new one." },
  "recovery-elsewhere": { tone: "warning", text: "Open a recovery link in the same browser you requested it from, or enter your email to get a new one here." },
};

function authMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message.includes("invalid login credentials")) return "Email or password is incorrect.";
  if (message.includes("already registered")) return "We couldn't create that account. Try signing in or use password recovery.";
  if (message.includes("rate limit") || message.includes("only request this after")) return "Too many attempts. Please wait a moment and try again.";
  if (message.includes("password")) return "Choose a password with at least 8 characters.";
  return "We couldn't complete that request. Check your details and try again.";
}

const isUnconfirmed = (error: unknown) => error instanceof Error && error.message.toLowerCase().includes("email not confirmed");

export default function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const mode = modeFor(location.pathname);
  const from = returnPath(location.state);
  const invited = isInvitation(from);
  const linkStatus = (location.state as { linkStatus?: LinkStatus | null } | null)?.linkStatus;

  const form = useRef<HTMLFormElement>(null);
  const previousMode = useRef(mode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [fieldError, setFieldError] = useState<{ field: FieldName; message: string } | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Changing between forms removes the button that was pressed, so put the cursor where typing continues.
    if (previousMode.current === mode) return;
    previousMode.current = mode;
    const inputs = [...(form.current?.querySelectorAll("input") ?? [])];
    (inputs.find((input) => !input.value) ?? inputs[0])?.focus();
  }, [mode]);

  function switchTo(next: Mode) {
    setError("");
    setFieldError(null);
    setPending(null);
    // Keeps the page they were heading for, but not the message about the link that brought them here.
    navigate(paths[next], { replace: true, state: from === "/" ? null : { from } });
  }

  function reject(field: FieldName, message: string) {
    setFieldError({ field, message });
    form.current?.querySelector<HTMLInputElement>(`[name="${field}"]`)?.focus();
  }

  const errorFor = (field: FieldName) => (fieldError?.field === field ? fieldError.message : null);

  function sendRecovery(address: string) {
    return getSupabaseClient().auth.resetPasswordForEmail(address, {
      redirectTo: `${window.location.origin}/update-password`,
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setFieldError(null);

    const parsedEmail = emailSchema.safeParse(email.trim());
    if (!parsedEmail.success) return reject("email", "Enter a valid email address.");

    if (mode !== "forgot") {
      const parsedPassword = passwordSchema.safeParse(password);
      if (!parsedPassword.success) return reject("password", parsedPassword.error.issues[0]?.message ?? "Enter a valid password.");
    }

    if (mode === "register" && displayName.trim().length > 100) return reject("name", "Your name must be 100 characters or fewer.");

    setBusy(true);
    try {
      const supabase = getSupabaseClient();
      if (mode === "sign-in") {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: parsedEmail.data,
          password,
        });
        if (authError) throw authError;
        navigate(from, { replace: true });
      } else if (mode === "register") {
        const { data, error: authError } = await supabase.auth.signUp({
          email: parsedEmail.data,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}${from}`,
            data: { display_name: displayName.trim() || parsedEmail.data.split("@")[0] },
          },
        });
        if (authError) throw authError;
        if (data.session) navigate(from, { replace: true });
        else setPending({ kind: "confirm", email: parsedEmail.data });
      } else {
        const { error: authError } = await sendRecovery(parsedEmail.data);
        if (authError) throw authError;
        setPending({ kind: "recovery", email: parsedEmail.data });
      }
    } catch (authError) {
      if (mode === "sign-in" && isUnconfirmed(authError)) setPending({ kind: "confirm-first", email: parsedEmail.data });
      else setError(authMessage(authError));
    } finally {
      setBusy(false);
    }
  }

  async function resend({ kind, email: address }: Pending) {
    try {
      const { error: authError } = kind === "recovery"
        ? await sendRecovery(address)
        : await getSupabaseClient().auth.resend({
          type: "signup", email: address, options: { emailRedirectTo: `${window.location.origin}${from}` },
        });
      return authError ? authMessage(authError) : null;
    } catch (cause) {
      return authMessage(cause);
    }
  }

  if (pending) {
    const address = <strong className="font-semibold text-foreground">{pending.email}</strong>;
    return (
      <AuthLayout>
        <CheckEmail
          key={pending.kind}
          onBack={() => switchTo("sign-in")}
          onChangeEmail={() => setPending(null)}
          onResend={() => resend(pending)}
          sent={pending.kind !== "confirm-first"}
          title={pending.kind === "recovery" ? "Check your email" : "Confirm your email"}
        >
          {pending.kind === "confirm" && <p>Check your email to confirm your account. We sent a link to {address}.</p>}
          {pending.kind === "confirm-first" && <p>{address} hasn't been confirmed yet. Open the link we emailed when you signed up, or ask for a new one.</p>}
          {pending.kind === "recovery" && <p>If an account exists for that email, a recovery link is on its way to {address}. Open it in this browser.</p>}
          {pending.kind !== "recovery" && invited && <p>If confirming doesn't take you to your new workspace, open your invitation link again.</p>}
        </CheckEmail>
      </AuthLayout>
    );
  }

  const link = linkStatus ? linkMessages[linkStatus] : null;
  return (
    <AuthLayout>
      {mode === "sign-in" && (
        <AuthHeading title={invited ? "You've been invited" : "Welcome back"}>
          {invited ? "Sign in to join the workspace. Use the email address your invitation was sent to." : "Sign in to your workspace."}
        </AuthHeading>
      )}
      {mode === "register" && (
        <AuthHeading title="Create your account">
          {invited ? "You've been invited to a workspace. Use the email address your invitation was sent to." : "Next, you'll set up a workspace for your team."}
        </AuthHeading>
      )}
      {mode === "forgot" && <AuthHeading title="Reset your password">Enter your email and we'll send you a link to choose a new one.</AuthHeading>}

      {link && <Notice className="mb-5" tone={link.tone}>{link.text}</Notice>}

      <form className="space-y-4" noValidate onSubmit={handleSubmit} ref={form}>
        {mode === "register" && (
          <Field error={errorFor("name")} label="Your name">
            {(control) => (
              <Input {...control} autoComplete="name" className="h-11" maxLength={100} name="name" onChange={(event) => setDisplayName(event.target.value)} placeholder="Name your teammates will recognize" value={displayName} />
            )}
          </Field>
        )}
        <Field error={errorFor("email")} label="Email">
          {(control) => (
            <Input {...control} autoComplete="email" className="h-11" inputMode="email" name="email" onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required type="email" value={email} />
          )}
        </Field>
        {mode !== "forgot" && (
          <div>
            <Field error={errorFor("password")} hint={mode === "register" && !errorFor("password") ? "At least 8 characters." : undefined} label="Password">
              {(control) => (
                <PasswordInput {...control} autoComplete={mode === "register" ? "new-password" : "current-password"} className="h-11" minLength={8} name="password" onChange={(event) => setPassword(event.target.value)} required value={password} />
              )}
            </Field>
            {mode === "sign-in" && <Button className="mt-2 text-13" onClick={() => switchTo("forgot")} variant="link">Forgot password?</Button>}
          </div>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
        <Button className="mt-2 w-full" loading={busy} size="lg" type="submit">
          {mode === "register" ? "Create account" : mode === "forgot" ? "Send recovery link" : "Sign in"}
        </Button>
        {mode === "register" && (
          // New tabs, so reading them doesn't lose what's typed here.
          <p className="text-center text-13 leading-5 text-pretty text-muted-foreground">
            By creating an account, you agree to our <Link aria-label="Terms of Service (opens in a new tab)" className={legalLink} rel="noreferrer" target="_blank" to="/terms">Terms of Service</Link>. Our <Link aria-label="Privacy Policy (opens in a new tab)" className={legalLink} rel="noreferrer" target="_blank" to="/privacy">Privacy Policy</Link> explains how we handle your information.
          </p>
        )}
      </form>

      <p className="mt-7 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
        {mode === "sign-in" && <>New to ProjectOS?<Button onClick={() => switchTo("register")} variant="link">Create account</Button></>}
        {mode === "register" && <>Already have an account?<Button onClick={() => switchTo("sign-in")} variant="link">Sign in</Button></>}
        {mode === "forgot" && <>Remembered it?<Button onClick={() => switchTo("sign-in")} variant="link">Back to sign in</Button></>}
      </p>
    </AuthLayout>
  );
}
