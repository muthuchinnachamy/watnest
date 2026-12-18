# Supabase production bootstrap

One-time steps to stand up a fresh production Supabase project for WACRM.
Run these in order. Nothing here needs app code changes — it's all
dashboard clicks + SQL Editor + two CLI scripts.

## 1. Create the project

1. [supabase.com/dashboard](https://supabase.com/dashboard) → **New project**.
2. Organization: your Home Button Technologies org (or create one).
3. Name: `wacrm-production` (or similar).
4. Database password: generate a strong one, save it in your password
   manager — you won't need it for the app (the app only uses the
   anon/service-role API keys), but you'll want it for direct `psql`
   access if you ever need it.
5. **Region: `ap-south-1` (Mumbai)** — required. This keeps the
   database close to both the Vercel `bom1` (Mumbai) functions region
   and to Indian end users, minimizing webhook/API latency.
6. Pricing plan: Pro or above (Free tier works for a pilot, but has
   stricter rate limits on Auth email sending and pausing after 7 days
   of inactivity — not suitable once real customers depend on it).
7. Wait for the project to finish provisioning (~2 minutes).

## 2. Run every migration, in order

From **Project Settings → API**, note down (you'll need these for
Vercel's env vars later, see `docs/DEPLOY.md`):
- Project URL → `NEXT_PUBLIC_SUPABASE_URL`
- `anon` `public` key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `service_role` `secret` key → `SUPABASE_SERVICE_ROLE_KEY`

**Recommended — CLI** (scriptable, repeatable; the CLI version is
pinned in `package.json`'s devDependencies so this is deterministic
across machines):

```bash
npx supabase link --project-ref <your-project-ref>
npx supabase db push
```

This applies every file in `supabase/migrations/` in order in one
step. `db push` is idempotent against a partially-applied database
(it tracks what's already run), so re-running it after an interrupted
push is safe.

**Alternative — manual SQL Editor**, if you'd rather not link the CLI
to production (e.g. no local Docker available): open **SQL Editor**
and run every file in `supabase/migrations/`, **in numeric order, one
at a time** (001 through the highest-numbered file in the repo at
deploy time):

```
001_initial_schema.sql
002_pipelines_enhancements.sql
... (every file, in order) ...
030_coupon_redemption.sql
```

All of them are idempotent (`IF NOT EXISTS` / `CREATE OR REPLACE` /
guarded `DO` blocks) — if a run is interrupted partway, re-running the
same file from the start is safe.

**Migration 024 note**: this file contains a line that sets
`profiles.role = 'admin'` for a specific hardcoded `user_id` from the
original dev project. On a fresh database that row doesn't exist, so
the `UPDATE` matches zero rows — it's a harmless no-op. Platform-admin
access in production is controlled entirely by the
`PLATFORM_ADMIN_EMAILS` env var (checked at request time against the
signed-in session email), not by this column — see migration 026's
comments for why 024's mechanism was superseded.

Storage buckets (`avatars`, `broadcast-images`, `public-assets`,
`business-logos`) and their RLS policies are created automatically by
migrations 008, 019, 021, and 026 respectively — nothing to click in
the Storage UI. After running all migrations, confirm all four appear
under **Storage** in the dashboard.

## 3. Upload static assets

These are real files, not something a SQL migration can create. Run
locally with your **production** `NEXT_PUBLIC_SUPABASE_URL` /
`SUPABASE_SERVICE_ROLE_KEY` set in `.env.local` (temporarily point it
at the new prod project, then revert):

```bash
npx tsx scripts/upload-demo-video.ts
npx tsx scripts/seed-template-assets.ts
```

The first uploads `public/demo/watnest-demo.mp4` to
`public-assets/demo/watnest-demo.mp4` (the greeting-flow fallback
video link). The second uploads every file in
`scripts/assets/templates/` (currently just `shopping.jpeg`, the
sample header image the Settings → Templates "Create standard
templates" button fetches by public URL) to `public-assets/templates/`
— idempotent, so re-running it after adding a new asset file only
uploads what changed.

## 4. Auth settings

**Authentication → URL Configuration:**
- **Site URL**: `https://app.homebutton.tech` (or whatever domain you
  land on — see `docs/DEPLOY.md`).
- **Redirect URLs** (add both, exact match required):
  - `https://app.homebutton.tech/accept-invite`
  - `https://app.homebutton.tech/auth/callback`

**Authentication → Providers → Email**: leave Email enabled (password
auth is the only sign-in method this app uses — no magic links or
OAuth providers are wired up).

**Authentication → Emails → SMTP Settings**: **you must configure a
custom SMTP provider** (Resend, Postmark, SendGrid, etc.) before
inviting real staff/owners. Supabase's built-in mailer is rate-limited
to a few emails per hour, which is fine for testing this bootstrap but
will silently stop delivering invite emails under any real usage.
Steps:
1. Create an account with your SMTP provider of choice, get SMTP
   credentials (host, port, username, password) and a verified sending
   domain/address.
2. Paste them into **Authentication → Emails → SMTP Settings**, enable
   "Enable Custom SMTP".
3. Send yourself a test invite (see `docs/DEPLOY.md`'s smoke tests)
   to confirm delivery.

## 5. Schedule the cron jobs (pg_cron + pg_net + Vault)

Do this **after** your production app is deployed and you have its
real URL (`docs/DEPLOY.md`) — every `cron.schedule` call below hits
that URL directly, so it can't be a migration (migrations run before
the app has a domain, including on every local `supabase db reset` —
baking `app.homebutton.tech` into a migration would mean every
developer's local reset schedules a pg_cron job that fires real HTTP
calls at production, forever after) and can't be checked into
`supabase/migrations/`.

**5a. Extensions** — already enabled for you by
`supabase/migrations/045_cron_schedule.sql` (`pg_cron` + `pg_net`,
idempotent, ran with every other migration in step 2). Nothing to do
here; confirm with `select * from pg_extension where extname in ('pg_cron', 'pg_net');`
if you want to double-check.

**5b. Store `CRON_SECRET` in Vault** — run this once, in the SQL
Editor, with your **actual** `CRON_SECRET` value substituted in. Never
commit this command (with the real value filled in) anywhere — run it
directly in the SQL Editor and don't save it to a file. One secret
covers every job below, same convention as `src/lib/cron-auth.ts`:

```sql
select vault.create_secret(
  'paste-your-real-CRON_SECRET-value-here',
  'cron_secret',
  'Shared secret for every /api/cron/* scheduled job'
);
```

**5c. Schedule each job** — replace `https://app.homebutton.tech` with
your real deployed domain in all five. Every job hits the canonical
`/api/cron/<job>` path (POST, `x-cron-secret` header) — see
`docs/DEPLOY.md`'s "Scheduled jobs" section for the full schedule
table with IST times and what each job does.

```sql
-- Broadcast worker — only if deploying to Vercel (serverless; can't
-- run a persistent process). If self-hosting on a VPS instead, skip
-- this one and use `pm2 start deploy/ecosystem.config.js` there, which
-- polls the same route itself — don't run both for the same deploy.
select cron.schedule(
  'watnest-broadcast-worker',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://app.homebutton.tech/api/cron/broadcast-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

-- Reports — daily; the route only actually sends on the 1st of the
-- month (monthly) or a Monday (weekly), both IST.
select cron.schedule(
  'watnest-reports',
  '30 0 * * *',
  $$
  select net.http_post(
    url := 'https://app.homebutton.tech/api/cron/reports',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

-- Automations — resumes Wait-step runs.
select cron.schedule(
  'watnest-automations',
  '*/2 * * * *',
  $$
  select net.http_post(
    url := 'https://app.homebutton.tech/api/cron/automations',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

-- Flows — sweeps abandoned runs.
select cron.schedule(
  'watnest-flows',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://app.homebutton.tech/api/cron/flows',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

-- Coupon expiry — low urgency, once daily.
select cron.schedule(
  'watnest-coupon-expiry',
  '0 2 * * *',
  $$
  select net.http_post(
    url := 'https://app.homebutton.tech/api/cron/coupon-expiry',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);
```

The secret is never written in plain text in this SQL — `net.http_post`
reads it at call time from `vault.decrypted_secrets`, which decrypts
on the fly and is itself access-controlled (only readable by
`postgres`/`service_role`, same roles that already have the keys to
everything else in the database).

**To change the secret later**: rotate `CRON_SECRET` in Vercel's env
vars, then update Vault with
`select vault.update_secret(id, 'new-value') from vault.secrets where name = 'cron_secret';`
(find `id` via `select id from vault.secrets where name = 'cron_secret';`).

**To verify it's running**: `select * from cron.job_run_details order by start_time desc limit 10;`
— you should see rows for each scheduled `jobid`, with `status = 'succeeded'`.

**To pause/stop one**: `select cron.unschedule('watnest-reports');` (or
whichever job name).

## 6. Verify

- [ ] `npm run check:env` passes locally with the production values
      copied into a scratch `.env.local` (never commit that file).
- [ ] All migrations applied with no errors.
- [ ] Storage → 4 buckets exist, `public-assets` has the demo video,
      `templates/shopping.jpeg`, and whatever else
      `scripts/seed-template-assets.ts` uploaded.
- [ ] Auth → Site URL + both redirect URLs set, custom SMTP enabled
      and test-invite delivered.
- [ ] `select * from cron.job;` shows every `watnest-*` job scheduled
      (minus `watnest-broadcast-worker` if you're running that one via
      PM2 instead — see step 5c).
