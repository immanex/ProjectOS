# ProjectOS

ProjectOS is a React, TypeScript, and Supabase application. The current implementation covers the authentication and workspace foundation; project pages, AI, integrations, and file upload are still in progress. `ProjectOS-MVP.html` is kept as a visual reference and is not used as application data.

## Local setup

Requirements: Node.js 24+, npm 11+, and Docker Desktop for the local Supabase services.

```powershell
npm install
Copy-Item .env.example .env.local
npm run supabase:start
```

Get the local API URL and keys with `npx supabase status`. Put the local API URL and anon key in `.env.local` as `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, then run:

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
$env:TEST_SUPABASE_ANON_KEY = "<local anon key>"
$env:TEST_SUPABASE_SERVICE_ROLE_KEY = "<local service role key>"
npm run test:rls
```

The RLS test runner refuses non-local hostnames. Never use a production URL or production service key for local tests. No service-role key belongs in a `VITE_` variable or browser bundle.
