import { CenteredPage } from "@/components/brand/centered-page";

/** Seen only by developers: the public Supabase settings are missing from the environment. */
export function ConfigurationNotice() {
  return (
    <CenteredPage title="Connect a Supabase project">
      <p>
        Copy <code className="rounded bg-secondary px-1.5 py-0.5 text-13 text-foreground">.env.example</code> to{" "}
        <code className="rounded bg-secondary px-1.5 py-0.5 text-13 text-foreground">.env.local</code>, then set the public
        Supabase URL and anon key. No server secret belongs in this file.
      </p>
    </CenteredPage>
  );
}
