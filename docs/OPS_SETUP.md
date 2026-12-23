# Production ops setup (watnest.homebutton.tech)

Post-deploy hardening for the VPS deploy in `docs/DEPLOY_VPS.md`:
real SMTP for Auth emails, the Vault-backed cron job schedule run from
a script instead of pasted by hand, uptime alerting, and DB backups.
Do this once, in order, after `docs/DEPLOY_VPS.md` steps 1–9 are live.

Nothing here touches the production DB or VPS directly when you read
it — every script below prompts/reads from env files at run time and
is meant to be run manually, once, by you.

## 1. SMTP for Supabase Auth emails

Supabase's built-in mailer is rate-limited to a few emails/hour — fine
for the dev project, not for real invites/password resets. Point it
at a real SMTP provider.

**Supabase Dashboard → Authentication → Emails → SMTP Settings:**
- Enable Custom SMTP.
- Host / Port / Username / Password: from whichever provider below you
  pick.
- Sender email: `no-reply@homebutton.tech`
- Sender name: `Watnest`
- Also check **Authentication → Rate Limits** (naming varies slightly
  by dashboard version) for:
  - the email-sending rate limit — raise it from the default
    (2–4/hour) to something like 30/hour now that a real provider is
    behind it;
  - the minimum interval between emails to the same address — a
    short default (often 60s) is fine, just confirm it's not longer
    than that.

### Option A — Zoho Mail

| Field | Value |
|---|---|
| Host | `smtp.zoho.in` (India-hosted Zoho accounts) or `smtp.zoho.com` (global) — check which your Zoho org is on under Zoho Mail → Settings → Mail Accounts |
| Port | `587` (STARTTLS) |
| Username | `no-reply@homebutton.tech` |
| Password | a Zoho **app-specific password** (Zoho Mail → My Account → Security → App Passwords) — not your normal login password |

DNS (GoDaddy → `homebutton.tech` → DNS Records) — Zoho's own
**Email Configuration → Email Authentication (SPF/DKIM)** page gives
you the exact TXT values for your domain; add them as new records,
don't edit or remove anything already there:
- SPF: a TXT record on the root (`@`), typically
  `v=spf1 include:zoho.in ~all` or `include:zoho.com ~all` — use
  Zoho's own page for the exact `include:` host for your account.
- DKIM: a TXT record at the exact host Zoho's page gives you (looks
  like `zmail._domainkey.homebutton.tech` or similar) with the value
  Zoho generates — copy it exactly, it's long.

### Option B — Brevo (formerly Sendinblue)

| Field | Value |
|---|---|
| Host | `smtp-relay.brevo.com` |
| Port | `587` (STARTTLS) |
| Username | the SMTP login shown on Brevo → **SMTP & API** → SMTP tab (usually your account's login email) |
| Password | a Brevo **SMTP key**, not your account password — generate one on the same SMTP & API page |

DNS — Brevo → **Senders, Domains & Dedicated IPs** → your domain →
**Authenticate this domain** gives you the exact records (don't guess
these, they're per-account):
- SPF: a TXT record on the root, Brevo's page shows the exact
  `include:` value to add (merge into the existing SPF record if
  `homebutton.tech` already has one — a domain can only have one SPF
  TXT record, so append `include:...` inside the existing one rather
  than adding a second).
- DKIM: 1–2 CNAME records at the hosts Brevo's page specifies.

**Either way**: add records, don't touch GoDaddy's existing MX/TXT
records for `homebutton.tech` — breaking the domain's existing mail
flow to fix Watnest's outbound mail would be a bad trade.

### Email templates

Final HTML for copy-paste is in `supabase/email-templates/`:

| File | Paste into | Subject to set |
|---|---|---|
| `invite.html` | Authentication → Emails → **Invite user** | You're invited to Watnest |
| `reset-password.html` | Authentication → Emails → **Reset password** | Reset your Watnest password |
| `confirm-signup.html` | Authentication → Emails → **Confirm signup** | Confirm your Watnest account |

Each keeps `{{ .ConfirmationURL }}` exactly as Supabase requires —
don't rename or remove it, that's what gets replaced with the real
link. Each has a short Tamil line under the English body. Paste just
the `<div>...</div>` body (Supabase's editor wants template content,
not a full `<html>` document).

**Verify**: Admin → invite a test email you control (use an incognito
window so you're not already signed in as that user) → confirm the
mail arrives from `no-reply@homebutton.tech` → click through → lands
on `watnest.homebutton.tech/accept-invite` → set a password
successfully.

## 2. Vault secret + cron schedules

Moves `supabase/bootstrap.md` step 5 (hand-pasted SQL) into a script
you can re-run safely after rotating `CRON_SECRET` or changing a
schedule, instead of re-pasting SQL by hand each time.

**Step 1 — one-time local setup on the VPS, as the `watnest` user:**

Get the DB connection string: Supabase Dashboard → **Connect** →
**Session pooler** → copy the URI (it already has the password baked
in — that's expected for this one, unlike the app's own env vars).

```bash
cat > ~/.watnest-ops.env <<'EOF'
SUPABASE_DB_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
EOF
chmod 600 ~/.watnest-ops.env
```

Install `psql` matching Supabase's Postgres 17 (Ubuntu, via the
official PGDG repo — the version shipped in Ubuntu's own default repo
is usually older and warns/fails on some `pg_dump`/`psql` version
checks against a Postgres 17 server):

```bash
sudo apt install -y postgresql-common
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
sudo apt install -y postgresql-client-17
psql --version   # confirm 17.x
```

**Step 2 — run it:**

```bash
cd ~/wacrm
scripts/ops/run-setup-cron.sh
```

Reads `SUPABASE_DB_URL` from `~/.watnest-ops.env` and `CRON_SECRET`
from the app's own `.env.production` (already set per
`docs/DEPLOY_VPS.md` step 3) — never typed or pasted separately.
Creates or rotates the `cron_secret` Vault entry, then
unschedules+reschedules `watnest-reports`, `watnest-automations`,
`watnest-flows`, `watnest-coupon-expiry` (the fifth job,
`watnest-broadcast-worker`, stays PM2-only — see the comment in
`scripts/ops/setup-cron.sql`). Re-run this same command any time you
rotate `CRON_SECRET` or edit `scripts/ops/setup-cron.sql`.

**Verify**: the script's own output already prints `cron.job` and the
last 5 `cron.job_run_details` rows. To trigger one job on demand
instead of waiting for its schedule:

```sql
select net.http_post(
  url := 'https://watnest.homebutton.tech/api/cron/reports',
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
  ),
  body := '{}'::jsonb
);
```
then check `pm2 logs watnest-app` on the VPS for the request, and
`cron.job_run_details` for `status = 'succeeded'`.

## 3. Uptime monitoring

**UptimeRobot** (free tier is enough):
1. [uptimerobot.com](https://uptimerobot.com) → Add New Monitor.
2. Type: HTTP(s). URL: `https://watnest.homebutton.tech/api/health`.
3. Interval: 5 minutes.
4. `/api/health` returns HTTP `503` (not `200`) when the DB is
   unreachable, so the default "expect 200" check is already
   sufficient — no keyword match needed, but you can additionally add
   a keyword check for `"ok":true` if you want belt-and-suspenders.
5. Alert contacts: add your email, and Telegram or WhatsApp if you
   want a faster-than-email ping (UptimeRobot's Telegram integration
   is the quicker one to set up).

**`scripts/ops/healthcheck.sh`** — a local backstop between
UptimeRobot's 5-min external check and PM2's own autorestart (which
only fires on an actual crash, not a process that's up but hanging).
Checks both the local (`127.0.0.1:3100`) and public health endpoint;
on failure, restarts `watnest-app` once via PM2 and logs it to
`~/logs/health.log`. Wired into cron in section 5 below.

**Verify**: `pm2 stop watnest-app` → within ~5 min UptimeRobot's alert
arrives (and/or the next `healthcheck.sh` cron tick restarts it
automatically — check `~/logs/health.log`) → `pm2 start watnest-app`
if it doesn't come back on its own.

## 4. Backups

**`scripts/ops/backup-db.sh`** — daily `pg_dump` (custom format,
`--no-owner`) to `~/backups/watnest-<timestamp>.dump`, plus a gzipped
schema-only `.sql` for a quick diff of schema drift. Keeps 14 days,
logs size + duration to `~/logs/backup.log`, exits non-zero on
failure. Needs the same `~/.watnest-ops.env` from section 2.

Run once by hand first to confirm it works:
```bash
scripts/ops/backup-db.sh
ls -lh ~/backups
cat ~/logs/backup.log
```

**`scripts/ops/restore-test.sh`** — proves a dump is actually
restorable by restoring the newest one into a throwaway **local**
Docker `postgres:17` container (never production), then tearing it
down. Run manually, e.g. weekly — needs Docker, which this VPS may or
may not have installed; running it from your own machine instead
(copy the latest `.dump` down first) works just as well since it
never touches anything but the local throwaway container.

**Off-server copy (optional but recommended)** — `~/backups` living
only on the same VPS as the database connection means a VPS-level
disaster loses both. `rclone` can mirror the folder to Google Drive
weekly once configured:
```bash
# one-time: rclone config  →  name the remote (e.g. "gdrive")
rclone sync ~/backups gdrive:watnest-backups --min-age 1h
```
(`--min-age 1h` skips a backup still being written). Add as a weekly
cron line in section 5 once you've actually run `rclone config` —
there's no point scheduling it against a remote name that doesn't
exist yet.

**Supabase's own Pro-plan daily backups** (Dashboard → Database →
Backups) are the primary copy — this is a deliberate second,
independent copy, not a replacement.

**Verify**: run `backup-db.sh` once, confirm the `.dump` file size is
non-zero and `~/backups` lists it; then run `restore-test.sh` and
confirm the row counts it prints look right (roughly matching what
you see in the app, not zero).

## 5. Crontab for `watnest`

All of the above, together — `crontab -e` as the `watnest` user:

```cron
# Watnest ops — times in IST unless noted
*/5 * * * * ~/wacrm/scripts/ops/healthcheck.sh
30 21 * * * ~/wacrm/scripts/ops/backup-db.sh   # 21:30 UTC = 02:30 IST daily
# Weekly reminder — run scripts/ops/restore-test.sh by hand (needs Docker; not auto-run)
# 0 21 * * 0 echo "reminder: run scripts/ops/restore-test.sh" | wall
```

The commented weekly line is left as a plain reminder rather than an
automated job — `restore-test.sh` needs Docker, which this VPS may
not have, and a restore test is worth actually watching run, not
firing silently into a log once a week.

**Verify**: `crontab -l` shows both active lines; check
`~/logs/health.log` and `~/logs/backup.log` exist and pick up entries
on their respective schedules (or immediately after the manual runs
in sections 3 and 4).

---

See `docs/DEPLOY_VPS.md` for the deploy itself and
`supabase/bootstrap.md` for the one-time Supabase project bootstrap —
this doc assumes both are already done.
