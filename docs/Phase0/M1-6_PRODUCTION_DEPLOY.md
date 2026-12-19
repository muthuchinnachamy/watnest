# M1-6: Production deployment readiness

Do not commit or push unless I say so. Keep reports short (tables, max 20 lines).
Goal: WACRM runs at a public HTTPS URL with a fresh production Supabase project (Mumbai), so the new Home Button Watnest number can be connected (webhook needs a public URL).

## PART A: Readiness audit (read-only first, report, then wait for my OK)
1. Migrations: list 001–028 in order. Can they run cleanly on an EMPTY database in sequence? Flag any migration that depends on data, on manual SQL Editor steps, or was edited after being applied.
2. Environment variables: produce a complete list of every env var the app reads (grep process.env), marked required/optional, server-only vs NEXT_PUBLIC, with a one-line purpose each. Flag any secret that is exposed with a NEXT_PUBLIC_ prefix.
3. Dev-only code paths: ALLOW_ENV_WHATSAPP_FALLBACK, test/seed scripts, debug routes, console logs of payloads. List what must be off in production.
4. Webhook: the exact route path, GET verification, HMAC signature check with META_APP_SECRET (confirm it rejects unsigned/invalid requests in production).
5. Broadcast worker: how it runs in production. Recommend ONE: Vercel Cron hitting a protected route (CRON_SECRET) every minute, or Supabase pg_cron + pg_net. Note plan limits.
6. Supabase Auth: Site URL / redirect URLs needed (/accept-invite, magic links), SMTP requirement for invites.
7. Storage buckets and policies the app expects (logos, public-assets demo video, template images).

## PART B: Build (after my OK)
1. `scripts/check-env.ts` + `npm run check:env`: validates all required production env vars are present and well-formed (no values printed).
2. `/api/health`: returns { ok, db, version } without secrets; checks DB connectivity.
3. Protected cron route for the broadcast worker (Authorization: Bearer CRON_SECRET) + `vercel.json` cron entry (every minute), or the pg_cron SQL, per the PART A recommendation.
4. `supabase/bootstrap.md`: exact steps to create the production project in **ap-south-1 (Mumbai)**, run all migrations in order, create storage buckets + policies, upload the demo video, set Auth URLs and SMTP.
5. `docs/DEPLOY.md`: Vercel setup (project, region bom1/Mumbai, env vars from the list, domain e.g. watnest.homebutton.tech, DNS record), first deploy, webhook URL to enter in Meta, smoke tests.
6. Turn off dev-only paths in production (env-guarded), and make sure no secret is logged.
7. Tests for check-env, the health route and the cron route auth. Run only related tests, then the full suite once; show only failures.

## Report
- PART A table
- Files added/changed (one line each)
- The production env var list (names only, no values)
- Step-by-step deploy checklist for me
