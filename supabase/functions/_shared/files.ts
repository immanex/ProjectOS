// deno-lint-ignore-file no-import-prefix
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { authorizeUser, type AuthorizedRequest } from "./ai.ts";

// Read the secret key from SUPABASE_SECRET_KEYS JSON env var (auto-injected by
// Supabase) or fall back to the legacy SUPABASE_SERVICE_ROLE_KEY.
function getSecretKey(): string | undefined {
  const keysJson = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keysJson) {
    try {
      const keys = JSON.parse(keysJson) as Record<string, string>;
      if (typeof keys["default"] === "string") return keys["default"];
    } catch { /* fall through to legacy key */ }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
}

export function getFilesServiceClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = getSecretKey();
  if (!url || !key) throw new Error("SERVICE_CONFIGURATION_MISSING");
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

export async function authorizeActiveProject(request: Request, projectId: string, current?: AuthorizedRequest) {
  const authorized = current ?? await authorizeUser(request);
  if (!authorized) return null;
  const { data: project, error } = await authorized.client.from("projects")
    .select("id, workspace_id, status")
    .eq("id", projectId)
    .maybeSingle();
  if (error || !project || project.status !== "active") return null;
  return { ...authorized, project };
}

export async function removeFileObject(service: SupabaseClient, storagePath: string) {
  const { error } = await service.storage.from("project-files").remove([storagePath]);
  if (!error) return { success: true, code: null } as const;

  // Storage removal may report an already-absent object as an error. Verify absence
  // using the service client so retries remain idempotent without exposing paths.
  const parts = storagePath.split("/");
  const directory = parts.slice(0, -1).join("/");
  const fileName = parts.at(-1);
  if (!fileName) return { success: false, code: "storage_remove_failed" } as const;
  const { data, error: listError } = await service.storage.from("project-files").list(directory, {
    limit: 10,
    search: fileName,
  });
  if (!listError && !data?.some((entry) => entry.name === fileName)) {
    return { success: true, code: null } as const;
  }
  return { success: false, code: "storage_remove_failed" } as const;
}
