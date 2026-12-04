// deno-lint-ignore-file no-import-prefix
import { createClient, type SupabaseClient, type User } from "npm:@supabase/supabase-js@2.120.0";
import { resolveAIReasoningEffort, type AIReasoningEffort } from "./ai-provider.ts";

export type AuthorizedRequest = { client: SupabaseClient; user: User };
export type ProviderConfig = {
  apiKey: string;
  endpoint: string;
  model: string;
  maxInputBytes: number;
  maxOutputTokens: number;
  reasoningEffort?: AIReasoningEffort;
};

function allowedOrigins() {
  const appBase = Deno.env.get("APP_BASE_URL") ?? "http://localhost:5173";
  const origins = new Set<string>();
  try {
    const app = new URL(appBase);
    origins.add(app.origin);
    if (app.hostname === "localhost" || app.hostname === "127.0.0.1") {
      origins.add(`http://localhost:${app.port || "80"}`);
      origins.add(`http://127.0.0.1:${app.port || "80"}`);
    }
  } catch {
    // An invalid APP_BASE_URL disables browser access until deployment configuration is corrected.
  }
  return origins;
}

export function getCorsHeaders(request: Request) {
  const origin = request.headers.get("origin");
  const allowed = !origin || allowedOrigins().has(origin);
  const headers = new Headers({
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  });
  if (origin && allowed) headers.set("Access-Control-Allow-Origin", origin);
  return { allowed, headers };
}

export function jsonResponse(request: Request, body: unknown, status = 200) {
  const cors = getCorsHeaders(request);
  const headers = new Headers(cors.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return Response.json(body, { status: cors.allowed ? status : 403, headers });
}

export function streamResponse(request: Request, stream: ReadableStream<Uint8Array>) {
  const cors = getCorsHeaders(request);
  if (!cors.allowed) return jsonResponse(request, { error: "FORBIDDEN" }, 403);
  cors.headers.set("Content-Type", "text/event-stream; charset=utf-8");
  cors.headers.set("Cache-Control", "no-cache, no-transform");
  cors.headers.set("Connection", "keep-alive");
  return new Response(stream, { status: 200, headers: cors.headers });
}

export function optionsResponse(request: Request) {
  const cors = getCorsHeaders(request);
  return new Response(null, { status: cors.allowed ? 204 : 403, headers: cors.headers });
}

// Read the publishable key from the new SUPABASE_PUBLISHABLE_KEYS JSON env var
// (auto-injected by Supabase into Edge Functions) or fall back to the legacy
// SUPABASE_ANON_KEY for local Supabase CLI stacks not yet on new keys.
function getPublishableKey(): string | undefined {
  const keysJson = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (keysJson) {
    try {
      const keys = JSON.parse(keysJson) as Record<string, string>;
      if (typeof keys["default"] === "string") return keys["default"];
    } catch { /* fall through to legacy key */ }
  }
  return Deno.env.get("SUPABASE_ANON_KEY");
}

export function getServiceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const keysJson = Deno.env.get("SUPABASE_SECRET_KEYS");
  let key: string | undefined;
  if (keysJson) {
    try { key = (JSON.parse(keysJson) as Record<string, string>).default; } catch { /* legacy fallback */ }
  }
  key ||= Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SERVICE_CONFIGURATION_MISSING");
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

export async function authorizeUser(request: Request): Promise<AuthorizedRequest | null> {
  const authorization = request.headers.get("authorization");
  const accessToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  const url = Deno.env.get("SUPABASE_URL");
  const publicKey = getPublishableKey();
  if (!accessToken || !url || !publicKey) return null;
  const client = createClient(url, publicKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  try {
    const { data, error } = await client.auth.getUser(accessToken);
    if (error || !data.user) return null;
    return { client, user: data.user };
  } catch {
    return null;
  }
}

export async function readJsonBody(request: Request, maxBytes = 16_000): Promise<Record<string, unknown> | null> {
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) return null;
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function getProviderConfig(): ProviderConfig | null {
  const apiKey = Deno.env.get("AI_API_KEY")?.trim();
  const endpoint = Deno.env.get("AI_ENDPOINT_URL")?.trim();
  const model = Deno.env.get("AI_MODEL")?.trim();
  if (!apiKey || !endpoint || !model) return null;
  const reasoningEffort = resolveAIReasoningEffort(model, Deno.env.get("AI_REASONING_EFFORT"));
  if (reasoningEffort === null) return null;
  try {
    const parsed = new URL(endpoint);
    const localHttp = parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname);
    if ((parsed.protocol !== "https:" && !localHttp) || parsed.username || parsed.password) return null;
  } catch {
    return null;
  }
  const boundedInteger = (name: string, fallback: number, min: number, max: number) => {
    const value = Number(Deno.env.get(name));
    return Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  return {
    apiKey,
    endpoint,
    model,
    maxInputBytes: boundedInteger("AI_MAX_INPUT_BYTES", 32_000, 8_192, 65_536),
    maxOutputTokens: boundedInteger("AI_MAX_OUTPUT_TOKENS", 1_200, 256, 4_000),
    ...(reasoningEffort ? { reasoningEffort } : {}),
  };
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export async function readErrorCode(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: unknown; code?: unknown };
    return typeof body.code === "string" ? body.code : typeof body.error === "string" ? body.error : "PROVIDER_ERROR";
  } catch {
    return "PROVIDER_ERROR";
  }
}
