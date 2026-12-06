# ProjectOS — Production Deployment Guide

> **Authority:** This document is the authoritative reference for deploying ProjectOS to production.
> All steps marked with ⚠️ require explicit written authorization from the project owner before execution.

---

## Pre-deployment checklist

All items below must be complete before any production step is taken.

- [ ] All Milestone 6 verification tasks complete: RLS matrix, property-based tests, E2E scenario, full test suite
- [ ] Founder approval obtained for public repository publication
- [ ] Founder approval obtained for AGPL-3.0 license application
- [ ] No hardcoded secrets anywhere in the codebase (`npm run build` + `git grep` secret check)
- [ ] Production Supabase project created and confirmed separate from the dev project
- [ ] All environment variables documented and available (see §2)

---

## 1. Environment setup

### Frontend — `.env.production` or Vercel environment variables

| Variable | Description |
|---|---|
| `VITE_SUPABASE_URL` | Production Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Publishable key (`sb_publishable_...`) from Dashboard → Settings → API Keys. Safe for browsers. Replaces the legacy anon key. |
| `VITE_SUPABASE_ANON_KEY` | Legacy fallback; keep set when using a local Supabase CLI stack that has not yet received publishable keys. Not required in production once `VITE_SUPABASE_PUBLISHABLE_KEY` is set. |

### Supabase Edge Function secrets

Set these via `supabase secrets set KEY=VALUE` or via the Supabase Dashboard → Edge Functions → Secrets.

| Variable | Description |
|---|---|
| `AI_API_KEY` | AI provider API key; for Microsoft Foundry/Azure OpenAI v1, sent in the `api-key` header |
| `AI_ENDPOINT_URL` | Full Chat Completions URL, such as `https://RESOURCE.openai.azure.com/openai/v1/chat/completions` |
| `AI_MODEL` | Model deployment name (for example, `gpt-5.4-mini`) |
| `AI_REASONING_EFFORT` | Optional reasoning effort: `none`, `low`, `medium`, `high`, or `xhigh`; defaults to `medium` for GPT-5.4 deployments |
| `AI_MAX_INPUT_BYTES` | Input size limit (e.g., `32768`) |
| `AI_MAX_OUTPUT_TOKENS` | Output token limit (e.g., `2048`) |
| `FILE_UPLOAD_MAX_BYTES` | File upload limit (e.g., `10485760` for 10 MiB) |
| `NOTION_CLIENT_ID` | Notion OAuth app client ID |
| `NOTION_CLIENT_SECRET` | Notion OAuth app secret |
| `NOTION_REDIRECT_URI` | Must match the Notion OAuth app config exactly (e.g., `https://your-supabase-project.supabase.co/functions/v1/notion-oauth-complete`) |
| `INTEGRATION_ENCRYPTION_KEY_V1` | Base64-encoded 32-byte AES-256-GCM key — generate with `openssl rand -base64 32` |
| `APP_BASE_URL` | Production frontend URL, used for CORS (e.g., `https://app.projectos.example.com`) |

---

## 2. Supabase API key migration

Supabase is deprecating the legacy `anon` and `service_role` JWT-based keys in early 2027. ProjectOS already supports the new keys with legacy fallbacks.

| Legacy key | New key | Where used |
|---|---|---|
| `anon` | Publishable key (`sb_publishable_...`) | Frontend — `VITE_SUPABASE_PUBLISHABLE_KEY` |
| `service_role` | Secret key (`sb_secret_...`) | Edge Functions admin clients — read from `SUPABASE_SECRET_KEYS` (auto-injected by Supabase) |

**To create the new keys:** Dashboard → Settings → API Keys → Publishable and secret API keys tab → Create new API keys (safe; adds keys alongside existing legacy keys).

**Edge Functions:** Supabase automatically injects `SUPABASE_PUBLISHABLE_KEYS` and `SUPABASE_SECRET_KEYS` into every function environment. ProjectOS reads these by default and falls back to the legacy keys. No manual secret setting is needed for these two variables.

**Frontend:** Set `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local` or in Vercel project settings. The legacy `VITE_SUPABASE_ANON_KEY` still works as a fallback.

**Security:** Publishable and secret keys are not JWTs. Send them on the `apikey` header only. User sessions are still JWTs issued by Supabase Auth — these are what enforce RLS policies. The publishable key only identifies the project, not the caller.

**Deactivating legacy keys** (after all clients are migrated): Dashboard → Settings → API Keys → deactivate `anon` and `service_role`. This is reversible. Do not deactivate until all clients, CI/CD, and any mobile app versions still in use have been migrated.

---

## 3. Database deployment

> **⚠️ NEVER reset or modify the production database without explicit written authorization from the project owner.**
> **⚠️ Always back up the production database before applying any migrations.**

### Steps

1. Run the full verification suite locally — all four commands must pass before proceeding:
   ```bash
   npm run typecheck && npm run lint && npm run test:run && npm run build
   ```

2. Review each file in `supabase/migrations/` before applying. Confirm there are no destructive operations (`DROP TABLE`, `DROP COLUMN`, `TRUNCATE`) without approval.

3. Confirm the intended production project ref in the Supabase Dashboard. With the current Supabase CLI v3, preview the exact target and pending migrations first:
   ```powershell
   $env:PROJECTOS_PROD_REF = "<reviewed production project ref>"
   npx supabase db push --dry-run --remote=$env:PROJECTOS_PROD_REF
   ```
   Review the CLI's target line and every migration. Only after the owner has authorized a production change, apply with:
   ```powershell
   npx supabase db push --remote=$env:PROJECTOS_PROD_REF
   ```
   The dry run is read-only; the second command applies pending migrations. Do not use an unqualified `db push` or rely on whichever project happens to be linked. See the [Supabase CLI reference](https://supabase.com/docs/reference/cli/supabase-db-push).

4. Verify migrations applied: Dashboard → Database → Migrations — confirm each migration appears with the correct timestamp.

5. Verify RLS is active: Dashboard → Database → Tables — confirm every application table has Row Level Security enabled.

---

## 4. Edge Function deployment

```powershell
# Examples only. Set this to the reviewed production ref after owner approval.
$env:PROJECTOS_PROD_REF = "<reviewed production project ref>"
npx supabase functions deploy --project-ref $env:PROJECTOS_PROD_REF

# Or deploy one of the current functions explicitly.
npx supabase functions deploy ai-query --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy ai-extract --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy file-cleanup-retry --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy file-delete --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy file-upload --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy notion-data-sources --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy notion-disconnect --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy notion-map-source --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy notion-oauth-complete --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy notion-oauth-start --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy notion-resolve-conflict --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy notion-retry-create --project-ref $env:PROJECTOS_PROD_REF
npx supabase functions deploy notion-sync --project-ref $env:PROJECTOS_PROD_REF
```

After deploying, confirm each function appears in Dashboard → Edge Functions and shows no deployment errors.

---

## 5. Frontend deployment (Vercel)

1. Connect the GitHub repository to a new Vercel project.
2. Set build settings:
   - Framework preset: **Vite**
   - Build command: `npm run build`
   - Output directory: `dist`
3. Add environment variables in Vercel project settings:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` (publishable key from Settings → API Keys; replaces the legacy anon key)
4. Add the production URL to Supabase Auth → URL Configuration → Redirect URLs.
5. Update `supabase/config.jsonc` → `auth.site_url` to the production URL for local dev reference.
6. Trigger a deployment (push to main or deploy from the Vercel dashboard).

---

## 6. Post-deployment verification

Work through each item after every production deployment.

- [ ] Sign up and sign in work end-to-end
- [ ] Workspace creation works
- [ ] Project creation works
- [ ] Invitation flow: generate a link, accept it in an incognito window, verify workspace membership
- [ ] File upload and download work
- [ ] Check Supabase Dashboard → Edge Function Logs for runtime errors

---

## 7. Rollback procedure

| Layer | Procedure |
|---|---|
| **Frontend** | Vercel → Deployments → select the previous deployment → Promote to Production |
| **Database** | Apply a rollback migration file with explicit written approval. **Never run `supabase db reset` on a non-disposable database.** |
| **Edge Functions** | Redeploy the previous function bundle from the prior commit using `npx supabase functions deploy FUNCTION_NAME --project-ref $env:PROJECTOS_PROD_REF` |

---

## 8. Explicitly prohibited without founder approval

The following actions may not be taken without explicit written authorization from the project owner, regardless of technical access:

- Running `supabase db reset` on any non-disposable database
- Dropping tables or columns in a live database
- Publishing the repository publicly (GitHub public visibility, npm publish, or any other public registry)
- Applying the AGPL-3.0 license to the codebase
- Sharing production API keys or the Supabase service role key with any person or system not explicitly authorized

---

*Last updated: December 4, 2026*
