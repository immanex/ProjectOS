# ProjectOS

ProjectOS is a React, TypeScript, and Supabase application with authentication, workspace and project management, project chat/tasks/decisions, human-reviewed AI query and extraction, manual Notion synchronization, and private project files. The Notion and file workflows are implemented in source, but the SQL migrations and Edge Functions still need local Supabase runtime verification. No live Notion or AI provider has been configured. `ProjectOS-MVP.html` is a visual reference only.

## Hosted development setup

Use the ProjectOS development project only (`yylvfqvihxuvazcipakg`). Confirm that exact ref and the project name `projectos-dev` in the Supabase Dashboard before running any hosted command. Do not use these instructions for production.

1. Go to **Settings → API Keys** and open the **Publishable and secret API keys** tab. Copy the development **Project URL** and **publishable key** (`sb_publishable_...`).
2. Set them in `.env.local`:
   ```
   VITE_SUPABASE_URL=<development project URL>
   VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key>
   # Keep VITE_SUPABASE_ANON_KEY set if you are also running the local Supabase CLI stack.
   ```
3. Review the pending migration list before applying anything. The staged command below only previews the changes:
   ```powershell
   npx supabase db push --dry-run --remote=yylvfqvihxuvazcipakg
   ```
   After confirming the CLI target is `projectos-dev`, reviewing every pending migration, and completing the local RLS suite, the development migration command is:
   ```powershell
   npx supabase db push --remote=yylvfqvihxuvazcipakg
   ```
   This changes the hosted development database. The audit did not run either command. Production requires a separate owner-reviewed procedure in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
4. Set development Edge Function secrets in Supabase Dashboard → Settings → Edge Functions, or with the CLI:
   ```powershell
   npx supabase secrets set KEY=value --project-ref yylvfqvihxuvazcipakg
   ```
   Required secrets:
   - `AI_API_KEY`, `AI_ENDPOINT_URL`, `AI_MODEL`, `AI_MAX_INPUT_BYTES`, `AI_MAX_OUTPUT_TOKENS`
   - `FILE_UPLOAD_MAX_BYTES`
   - `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET`, `NOTION_REDIRECT_URI`
   - `INTEGRATION_ENCRYPTION_KEY_V1` — a base64-encoded 32-byte AES-256-GCM key
   - `APP_BASE_URL` — the full origin of the deployed app (e.g. `https://your-app.vercel.app`)
5. After database and RLS verification, deploy Edge Functions to the development project only:
   ```powershell
   npx supabase functions deploy --project-ref yylvfqvihxuvazcipakg
   ```
   This is a hosted deployment command and was not run as part of the audit.

## Vercel deployment

1. Connect the repository to Vercel. Set these environment variables in the Vercel project settings:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` (publishable key from Settings → API Keys; replaces the legacy anon key)
2. Build command: `npm run build`. Output directory: `dist`.
3. Before deploying to production, update `auth.site_url` in `supabase/config.jsonc` to the production URL and ensure it matches the redirect allow-list in Supabase Dashboard → Authentication → URL Configuration.

## Workspace invitations

Invitation links are generated from Settings → Members → Invite by email. The resulting link takes the form:

```
{APP_BASE_URL}/accept-invite?token={TOKEN}
```

No SMTP is configured, so the link must be copied and sent manually. Recipients must already have an account and be signed in; the token validates that their authenticated email matches the invitation. Tokens are single-use.

## Local setup

Requirements: Node.js 24+, npm 11+, and Docker Desktop for the local Supabase services.

```powershell
npm install
Copy-Item .env.example .env.local
npm run supabase:start
```

Get the local API URL and keys with `npx supabase status`. Put the local API URL and anon key in `.env.local` as `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (or use `VITE_SUPABASE_PUBLISHABLE_KEY` if your local Supabase CLI supports the new key types), then run:

```powershell
npm run dev
```

Apply migrations and reset only the local Supabase database with `npm run db:reset`. The seed file does not create permanent accounts. The RLS integration suite creates temporary users through Supabase Auth, signs in to obtain real JWTs, and deletes those users afterward.

## Checks

```powershell
npm run typecheck
npm run lint
npm run test:run
npm run build
```

To run the database authorization suite, first start local Supabase and set these variables in the same terminal. Use keys from the local `supabase status` output; the service-role key is only used by the test process to create and remove fixtures.

```powershell
$env:TEST_SUPABASE_URL = "http://127.0.0.1:54321"
$env:TEST_SUPABASE_PUBLISHABLE_KEY = "<local publishable or anon key>"
$env:TEST_SUPABASE_SECRET_KEY = "<local secret or service_role key>"
npm run test:rls
```

The RLS test runner refuses non-local hostnames. Never use a production URL or production service key for local tests. No service-role key belongs in a `VITE_` variable or browser bundle.

## AI Edge Functions

`ai-query` streams answers from an OpenAI-compatible chat-completions endpoint. `ai-extract` reloads selected message IDs under the caller's current project access and returns validated task or decision proposals. Each proposal remains a draft until a member reviews and approves it in the interface. Both functions require a user JWT, use the caller-scoped Supabase client and RLS, check workspace AI settings, and share the database hourly limit.

Set `AI_API_KEY`, `AI_ENDPOINT_URL`, `AI_MODEL`, `AI_MAX_INPUT_BYTES`, `AI_MAX_OUTPUT_TOKENS`, and `APP_BASE_URL` as Supabase Edge Function secrets. `AI_ENDPOINT_URL` must be the complete chat-completions URL and support streaming and JSON response mode. Keep these values in the Supabase secret manager; the browser only needs the public Supabase URL and publishable key. Missing or invalid AI provider settings cause the interface to show a configuration error.

The Edge Function source can be checked with Deno without starting Docker:

```powershell
deno check supabase/functions/ai-query/index.ts supabase/functions/ai-extract/index.ts
deno lint supabase/functions/ai-query/index.ts supabase/functions/ai-extract/index.ts
```

Running or serving the functions against local Supabase still requires the local Supabase stack. The function configuration keeps JWT verification enabled for both endpoints.

## Notion integration

The Integrations page supports Notion OAuth, workspace connection status, per-project data-source and property mapping, manual conflict-aware import, explicit conflict resolution, and queued task write-back. Credentials are encrypted in the database with a server-managed AES-256-GCM key. Set `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET`, the exact registered `NOTION_REDIRECT_URI`, `APP_BASE_URL`, and a versioned `INTEGRATION_ENCRYPTION_KEY_V1` as Supabase Edge Function secrets. Keep prior encryption keys available during key rotation. The browser never receives provider credentials. Live OAuth and provider behavior remain unverified until a Notion integration is configured.

## Private project files

Files are uploaded through the authenticated `file-upload` Edge Function. The server checks the active project, enforces a configurable limit up to 10 MiB, sniffs supported PDF, text, Markdown, PNG, and JPEG bytes, and generates private Storage paths. Browser uploads and deletes are denied by Storage policies. Signed downloads expire after ten minutes and use attachment disposition. Deletions and project removal queue Storage cleanup so failed removals can be retried from the Files tab or workspace Settings.

Set `FILE_UPLOAD_MAX_BYTES` as an Edge Function secret to lower the upload cap; the private Storage bucket and database still enforce the 10 MiB maximum. No service-role key belongs in browser configuration. The file workflows require the local database migrations and Storage bucket to be applied before they can run.

## What is not yet verified

- **Docker unavailable:** Migrations have not been applied to a PostgreSQL instance. RLS tests have not run against the database. Playwright E2E tests have not run.
- **No live credentials:** Notion OAuth and AI provider integrations have not been tested with real API credentials.
- **Storage and Edge Functions:** File upload/download, cleanup retry, and project deletion workflows require a running Supabase instance and have not been runtime-verified.

## Production release gates

Founder approval is required before:
- Applying the AGPL-3.0 license
- Making the repository public
- Deploying to production or accessing production databases
