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
| `VITE_SUPABASE_ANON_KEY` | Production Supabase anon key (safe to expose to browsers) |

### Supabase Edge Function secrets

Set these via `supabase secrets set KEY=VALUE` or via the Supabase Dashboard → Edge Functions → Secrets.

| Variable | Description |
|---|---|
| `AI_API_KEY` | AI provider API key |
| `AI_ENDPOINT_URL` | AI provider endpoint |
| `AI_MODEL` | Model identifier |
| `AI_MAX_INPUT_BYTES` | Input size limit (e.g., `32768`) |
| `AI_MAX_OUTPUT_TOKENS` | Output token limit (e.g., `2048`) |
| `FILE_UPLOAD_MAX_BYTES` | File upload limit (e.g., `10485760` for 10 MiB) |
| `NOTION_CLIENT_ID` | Notion OAuth app client ID |
| `NOTION_CLIENT_SECRET` | Notion OAuth app secret |
| `NOTION_REDIRECT_URI` | Must match the Notion OAuth app config exactly (e.g., `https://your-supabase-project.supabase.co/functions/v1/notion-oauth-complete`) |
| `INTEGRATION_ENCRYPTION_KEY_V1` | Base64-encoded 32-byte AES-256-GCM key — generate with `openssl rand -base64 32` |
| `APP_BASE_URL` | Production frontend URL, used for CORS (e.g., `https://app.projectos.example.com`) |

---

## 2. Database deployment

> **⚠️ NEVER reset or modify the production database without explicit written authorization from the project owner.**
> **⚠️ Always back up the production database before applying any migrations.**

### Steps

1. Run the full verification suite locally — all four commands must pass before proceeding:
   ```bash
   npm run typecheck && npm run lint && npm run test:run && npm run build
   ```

2. Review each file in `supabase/migrations/` before applying. Confirm there are no destructive operations (`DROP TABLE`, `DROP COLUMN`, `TRUNCATE`) without approval.

3. Apply migrations to the production database using one of:
   - **Supabase CLI** (requires CLI linked to the production project):
     ```bash
     supabase db push
     ```
   - **Supabase Dashboard** SQL editor — paste each migration file in order.

4. Verify migrations applied: Dashboard → Database → Migrations — confirm each migration appears with the correct timestamp.

5. Verify RLS is active: Dashboard → Database → Tables — confirm every application table has Row Level Security enabled.

---

## 3. Edge Function deployment

```bash
# Link the CLI to the production project (run once per machine)
supabase link --project-ref YOUR_PROJECT_REF

# Deploy all Edge Functions at once
supabase functions deploy

# Or deploy individually
supabase functions deploy ai-query
supabase functions deploy ai-extract
supabase functions deploy ai-extract-review
supabase functions deploy file-upload
supabase functions deploy file-delete
supabase functions deploy file-cleanup-retry
supabase functions deploy notion-oauth-start
supabase functions deploy notion-oauth-complete
supabase functions deploy notion-sync
```

After deploying, confirm each function appears in Dashboard → Edge Functions and shows no deployment errors.

---

## 4. Frontend deployment (Vercel)

1. Connect the GitHub repository to a new Vercel project.
2. Set build settings:
   - Framework preset: **Vite**
   - Build command: `npm run build`
   - Output directory: `dist`
3. Add environment variables in Vercel project settings:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. Add the production URL to Supabase Auth → URL Configuration → Redirect URLs.
5. Update `supabase/config.jsonc` → `auth.site_url` to the production URL for local dev reference.
6. Trigger a deployment (push to main or deploy from the Vercel dashboard).

---

## 5. Post-deployment verification

Work through each item after every production deployment.

- [ ] Sign up and sign in work end-to-end
- [ ] Workspace creation works
- [ ] Project creation works
- [ ] Invitation flow: generate a link, accept it in an incognito window, verify workspace membership
- [ ] File upload and download work
- [ ] Check Supabase Dashboard → Edge Function Logs for runtime errors

---

## 6. Rollback procedure

| Layer | Procedure |
|---|---|
| **Frontend** | Vercel → Deployments → select the previous deployment → Promote to Production |
| **Database** | Apply a rollback migration file with explicit written approval. **Never run `supabase db reset` on a non-disposable database.** |
| **Edge Functions** | Redeploy the previous function bundle: `supabase functions deploy FUNCTION_NAME` from the prior commit |

---

## 7. Explicitly prohibited without founder approval

The following actions may not be taken without explicit written authorization from the project owner, regardless of technical access:

- Running `supabase db reset` on any non-disposable database
- Dropping tables or columns in a live database
- Publishing the repository publicly (GitHub public visibility, npm publish, or any other public registry)
- Applying the AGPL-3.0 license to the codebase
- Sharing production API keys or the Supabase service role key with any person or system not explicitly authorized

---

*Last updated: December 2024*
