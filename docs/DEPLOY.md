# Deploying WACRM to production

> **Legacy — production runs on a Hostinger VPS.** Follow
> `docs/DEPLOY_VPS.md` instead. This Vercel path is kept for reference
> only and is not what's actually deployed.

This is the Vercel path. Self-hosting on your own VPS instead? Use
`docs/DEPLOY_VPS.md` — pick one, not both.

Prerequisite: `supabase/bootstrap.md` is done — you have a production
Supabase project in `ap-south-1` (Mumbai) with every migration applied,
storage assets uploaded, and Auth/SMTP configured.

## 1. Vercel project setup

1. [vercel.com](https://vercel.com) → **Add New → Project** → import
   this repo (`ArnasDon/wacrm` or your fork).
2. **Plan: Vercel Pro** — required. Hobby's cron/function-region
   limits don't fit this deploy (we don't use Vercel Cron at all per
   the pg_cron decision below, but Hobby also doesn't allow pinning a
   single function region, which we need for latency to the Mumbai
   database).
3. Framework preset: Next.js (auto-detected).
4. **Project Settings → Functions → Function Region: `bom1` (Mumbai,
   India)** — keeps every API route physically close to the Supabase
   database in `ap-south-1`.
5. Leave Build Command / Output Directory as the Next.js defaults.

## 2. Environment variables

**Project Settings → Environment Variables**, scope: **Production**
(and Preview, if you want preview deployments to also work against
real data — most teams instead use a separate Supabase project for
Preview, which is out of scope here).

Set every variable from `.env.local.example`. Required for this
deploy specifically:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | from bootstrap.md step 2 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | from bootstrap.md step 2 |
| `SUPABASE_SERVICE_ROLE_KEY` | from bootstrap.md step 2 |
| `ENCRYPTION_KEY` | generate fresh — `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `META_APP_SECRET` | Meta for Developers → your app → Settings → Basic |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | any long random string you choose — you'll enter the same value in Meta in step 4 |
| `WHATSAPP_SYSTEM_TOKEN` | your platform system-user token |
| `META_APP_ID` | Meta for Developers → your app → App ID |
| `CRON_SECRET` | generate fresh — `openssl rand -hex 32` (you'll also paste this into Supabase Vault per bootstrap.md step 5) |
| `NEXT_PUBLIC_SITE_URL` | `https://watnest.homebutton.tech` |
| `PLATFORM_ADMIN_EMAILS` | your own email, comma-separated if more than one |

Do **not** set `ALLOW_ENV_WHATSAPP_FALLBACK` at all in Production.

After setting these, run `npm run check:env` locally with the same
values in a scratch `.env.local` (never commit it) to catch typos
before deploying.

## 3. Domain + DNS

1. **Project Settings → Domains → Add**: `watnest.homebutton.tech`.
2. **DNS record is an A record, not a CNAME** — production actually
   points `watnest.homebutton.tech` at the Hostinger VPS's public IP
   (see `docs/DEPLOY_VPS.md` step 4), not at Vercel. If you were
   genuinely deploying to Vercel instead, you'd swap this for the
   CNAME target Vercel's Domains page shows you.
3. In your DNS provider for `homebutton.tech`, add:
   ```
   Type: A
   Name: watnest
   Value: <target server's public IP>
   ```
4. Wait for DNS propagation (minutes to an hour).

## 4. First deploy

1. Push to the branch Vercel is tracking (usually `main`) or trigger a
   manual deploy from the dashboard.
2. Once live, verify:
   ```bash
   curl https://watnest.homebutton.tech/api/health
   # {"ok":true,"db":"connected","version":"<commit-sha-or-version>"}
   ```
3. **Configure the Meta webhook**: Meta for Developers → your app →
   WhatsApp → Configuration → Webhook → **Edit**:
   - Callback URL: `https://watnest.homebutton.tech/api/whatsapp/webhook`
   - Verify token: the exact same string you set as
     `WHATSAPP_WEBHOOK_VERIFY_TOKEN` in step 2.
   - Click **Verify and Save** — Meta calls the GET handler; it should
     succeed immediately (no need to wait for any database row, per
     the `WHATSAPP_WEBHOOK_VERIFY_TOKEN` env-based check).
   - Subscribe to the three fields from `supabase/bootstrap.md` step 6
     (`messages`, `message_template_status_update`,
     `message_template_quality_update`).
4. Finish `supabase/bootstrap.md` step 5 (pg_cron) now that you have
   this real domain — full SQL, schedule table (with IST times), and
   how to verify/pause a job are all there; run it once in the
   Supabase SQL Editor against the **production** database only
   (never as a migration, see that step's note on why).
   - **Seed template assets** (if not already done in bootstrap.md step 3, or after adding a new file to `scripts/assets/templates/`): `npx tsx scripts/seed-template-assets.ts` — idempotent, safe to re-run; without this, a genuinely fresh prod project's "Create standard templates" button 500s because the sample header image was never uploaded.

## 5. Smoke tests

- [ ] `GET /api/health` returns `ok: true`.
- [ ] Log in at `https://watnest.homebutton.tech/login` with an existing
      account (or sign up a fresh one).
- [ ] **Forgot password**: `/forgot-password` → check email arrives
      (confirms custom SMTP is working) → click the link → lands on
      `/reset-password` → set a new password → redirected to
      `/dashboard` signed in.
- [ ] Invite a staff member (Settings → Team) → they receive the
      invite email → `/accept-invite` sets their password → they can
      sign in.
- [ ] Connect a WhatsApp number (Settings → WhatsApp), send yourself a
      test message from WhatsApp → it appears in Inbox within a few
      seconds (confirms the webhook is live and signature-verified).
- [ ] Queue a broadcast to a single opted-in test contact → within
      ~1 minute it's sent (confirms the pg_cron job is firing the
      worker route).
- [ ] `select * from cron.job_run_details order by start_time desc limit 5;`
      in Supabase SQL Editor shows recent `succeeded` runs.

## Rollback

Vercel keeps every previous deployment — **Deployments** tab →
find the last-known-good one → **Promote to Production**. No database
rollback is needed for a code-only revert; only roll back migrations
if a specific migration itself is the problem (manually, via SQL
Editor — this repo has no down-migrations by convention).
