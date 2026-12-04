import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/auth-context";
import { AuthHeading, AuthLayout } from "@/auth/auth-layout";
import { recoveryLinkStatus } from "@/auth/session-hints";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { PasswordInput } from "@/components/ui/password-input";
import { PageLoading } from "@/components/ui/states";
import { getSupabaseClient } from "@/lib/supabase";

export default function UpdatePasswordPage() {
  const { session, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [password, setPassword] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  if (loading) return <PageLoading>Checking your recovery link</PageLoading>;
  if (!session) {
    const linkStatus = recoveryLinkStatus(location);
    return <Navigate replace state={linkStatus ? { linkStatus } : null} to={linkStatus ? "/forgot-password" : "/login"} />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setFieldError("");
    if (password.length < 8) {
      setFieldError("Use at least 8 characters.");
      return;
    }
    setBusy(true);
    try {
      const { error: updateError } = await getSupabaseClient().auth.updateUser({ password });
      if (updateError) throw updateError;
    } catch {
      setError("We couldn't update your password. Request a new recovery link and try again.");
      return;
    } finally {
      setBusy(false);
    }
    setSaved(true);
    window.setTimeout(() => navigate("/", { replace: true }), 800);
  }

  return (
    <AuthLayout>
      <AuthHeading title="Choose a new password">For <span className="font-medium wrap-anywhere text-foreground">{session.user.email}</span></AuthHeading>
      <form className="space-y-4" noValidate onSubmit={handleSubmit}>
        {/* Lets password managers update the right entry. */}
        <input autoComplete="username" className="hidden" readOnly type="email" value={session.user.email ?? ""} />
        <Field error={fieldError} hint={fieldError ? undefined : "At least 8 characters."} label="New password">
          {(control) => (
            <PasswordInput {...control} autoComplete="new-password" className="h-11" minLength={8} onChange={(event) => setPassword(event.target.value)} required value={password} />
          )}
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        {saved && <Notice tone="success">Your password has been updated.</Notice>}
        <Button className="mt-2 w-full" disabled={saved} loading={busy} size="lg" type="submit">Update password</Button>
      </form>
    </AuthLayout>
  );
}
