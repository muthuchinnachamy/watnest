# Supabase production bootstrap

One-time steps to stand up a fresh production Supabase project for
WACRM, plus the one-time Meta App Dashboard webhook-field config
(step 6) that's also deploy-target-independent. Run these in order.
Nothing here needs app code changes — it's all dashboard clicks + SQL
Editor + two CLI scripts.

This file is linked from, and should stay the single copy of this
content for, both `docs/DEPLOY.md` (Vercel) and `docs/DEPLOY_VPS.md`
(self-hosted VPS) — the deploy-target-specific steps (domain, env
vars, the actual webhook callback URL) live in whichever of those two
you're using, not here.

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
your deploy's env vars later — `docs/DEPLOY.md` for Vercel,
`docs/DEPLOY_VPS.md` for a VPS):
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
- **Site URL**: `https://watnest.homebutton.tech` (or whatever domain you
  land on — see `docs/DEPLOY.md` for Vercel, `docs/DEPLOY_VPS.md` for
  a VPS).
- **Redirect URLs** (add both, exact match required):
  - `https://watnest.homebutton.tech/accept-invite`
  - `https://watnest.homebutton.tech/auth/callback`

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
3. Send yourself a test invite (see `docs/DEPLOY.md`'s or
   `docs/DEPLOY_VPS.md`'s smoke tests) to confirm delivery.

## 5. Schedule the cron jobs (pg_cron + pg_net + Vault)

Do this **after** your production app is deployed and you have its
real URL (`docs/DEPLOY.md` for Vercel, `docs/DEPLOY_VPS.md` for a
self-hosted VPS) — every `cron.schedule` call below hits
that URL directly, so it can't be a migration (migrations run before
the app has a domain, including on every local `supabase db reset` —
baking `watnest.homebutton.tech` into a migration would mean every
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

**5c. Schedule each job** — replace `https://watnest.homebutton.tech` with
your real deployed domain in all five. Every job hits the canonical
`/api/cron/<job>` path (POST, `x-cron-secret` header). This is the one
canonical copy of this SQL/schedule table in the repo — `docs/DEPLOY.md`
and `docs/DEPLOY_VPS.md` both link here instead of repeating it:

| Job | Schedule (UTC) | Schedule (IST) | What it does |
|---|---|---|---|
| `watnest-broadcast-worker` | `* * * * *` | every minute | Drains queued broadcast sends. **Vercel only** — if self-hosting on a VPS, skip scheduling this one and run it via PM2 instead (`pm2 start deploy/ecosystem.config.js`, `docs/DEPLOY_VPS.md` step 6) — never both for the same deploy. |
| `watnest-reports` | `30 0 * * *` | 06:00 daily | Sends the monthly (1st) / weekly (Mon) results summary — gated inside the route, not by this schedule. |
| `watnest-automations` | `*/2 * * * *` | every 2 min | Resumes automations paused on a Wait step. |
| `watnest-flows` | `*/15 * * * *` | every 15 min | Times out abandoned Flow runs. |
| `watnest-flow-jobs` | `* * * * *` | every minute | Drains `flow_scheduled_jobs` — the `wait` / `schedule_template` flow-pack node types' delayed sends. |
| `watnest-coupon-expiry` | `0 2 * * *` | 07:30 daily | Marks expired, unredeemed welcome coupons. |
| `watnest-error-cleanup` | `0 3 * * *` | 08:30 daily | Deletes `app_errors` rows older than 30 days (P0 Part E). |

```sql
select cron.schedule(
  'watnest-broadcast-worker',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/broadcast-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

select cron.schedule(
  'watnest-reports',
  '30 0 * * *',
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/reports',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

select cron.schedule(
  'watnest-automations',
  '*/2 * * * *',
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/automations',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

select cron.schedule(
  'watnest-flows',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/flows',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

select cron.schedule(
  'watnest-flow-jobs',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/flow-jobs',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

select cron.schedule(
  'watnest-coupon-expiry',
  '0 2 * * *',
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/coupon-expiry',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
);

select cron.schedule(
  'watnest-error-cleanup',
  '0 3 * * *',
  $$
  select net.http_post(
    url := 'https://watnest.homebutton.tech/api/cron/error-cleanup',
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

## 6. Meta webhook fields

One-time Meta App Dashboard config, independent of which domain or
deploy target you end up using — do this whenever you first set the
webhook callback URL (`docs/DEPLOY.md` step 4 for Vercel,
`docs/DEPLOY_VPS.md` step 9 for a VPS; both link back here instead of
repeating this list). This is a **different webhook** than step 5's
pg_cron jobs — this one is Meta calling *your* app
(`/api/whatsapp/webhook`), not pg_cron calling your `/api/cron/*`
routes.

Meta for Developers → your app → WhatsApp → Configuration → Webhook →
subscribe to all three fields:
- `messages` — inbound messages/replies.
- `message_template_status_update` — template approved/rejected/
  paused/disabled/pending-deletion; updates `message_templates.status`
  + `rejection_reason` (`src/lib/whatsapp/template-status-webhook.ts`).
- `message_template_quality_update` — updates `message_templates.quality_score`.

## 7. Verify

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
- [ ] Meta webhook subscribed to all three fields from step 6.
