import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/auth/auth-context";
import { AuthHeading, AuthLayout } from "@/auth/auth-layout";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { getSupabaseClient } from "@/lib/supabase";
import { useAppStore } from "@/state/app-store";

/** The last step of signing up: someone with an account but no workspace yet. */
export function WorkspaceSetup({ userId }: { userId: string }) {
  const { user, signOut } = useAuth();
  const [name, setName] = useState("");
  const [errorText, setErrorText] = useState("");
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const setActiveWorkspaceId = useAppStore((state) => state.setActiveWorkspaceId);

  async function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100) {
      setErrorText("Enter a workspace name between 1 and 100 characters.");
      return;
    }
    setBusy(true);
    setErrorText("");
    try {
      const { data, error } = await getSupabaseClient().rpc("create_workspace", { p_name: trimmed });
      if (error) throw error;
      if (typeof data !== "string") throw new Error("WORKSPACE_CREATE_FAILED");
      setActiveWorkspaceId(data);
      setName("");
      await queryClient.invalidateQueries({ queryKey: ["workspaces", userId] });
    } catch {
      setErrorText("We couldn't create the workspace. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <AuthHeading title="Name your workspace">This is where your team's knowledge, projects and conversations come together. Most people use the name of their business.</AuthHeading>
      <form className="grid gap-5" noValidate onSubmit={createWorkspace}>
        <Field error={errorText} label="Workspace name">
          {(control) => <Input {...control} autoComplete="organization" autoFocus className="h-11" maxLength={100} onChange={(event) => setName(event.target.value)} value={name} />}
        </Field>
        <Button loading={busy} size="lg" type="submit">Create workspace</Button>
      </form>
      <p className="mt-8 text-13 text-pretty text-muted-foreground">Joining a workspace that already exists? Open the invitation link you were sent instead.</p>
      <p className="mt-2 text-13 wrap-anywhere text-muted-foreground">
        Signed in as <span className="font-medium text-foreground">{user?.email}</span>. <Button className="text-13" onClick={() => void signOut()} variant="link">Sign out</Button>
      </p>
    </AuthLayout>
  );
}
