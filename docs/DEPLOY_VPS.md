# Deploying WACRM to a shared VPS (self-hosted alternative to Vercel)

Use this instead of `docs/DEPLOY.md` when hosting on your own VPS
(e.g. Hostinger) rather than Vercel — most teams pick one, not both.
This is the single master runbook for a first VPS deploy, in order:
push → Supabase → VPS → DNS → SSL → PM2 → post-deploy → smoke test →
Meta webhook switch. One-time Supabase/Meta-app setup lives in
`supabase/bootstrap.md`, linked at the step that needs it — not
repeated here, so the two docs can't drift out of sync.

This VPS is shared with other apps — every step below is written to
only touch WACRM's own slice (its own OS user, its own nginx server
block, its own PM2 process list, additive UFW rules), never global
config that could affect another app on the same box.

## 1. Push your code

Everything from step 3 onward pulls code from a git remote — make
sure your work is committed and pushed there first (`watnest/main`,
or whatever remote/branch you deploy from). Nothing to run on the VPS
yet; this is just "don't start provisioning with uncommitted local
changes you'll forget to push later."

## 2. Supabase (Mumbai)

Follow `supabase/bootstrap.md` in full now — project creation, every
migration (`supabase link && supabase db push`), static assets, Auth
Site URL + redirect URLs, custom SMTP, the Vault `cron_secret` +
pg_cron job schedules, and the Meta webhook field subscriptions. All
of that is one-time, deploy-target-independent setup; nothing here
repeats it.

One VPS-specific note for bootstrap.md's cron step: skip scheduling
`watnest-broadcast-worker` via pg_cron (that file's step 5c already
flags it as Vercel-only) — step 6 below runs it via PM2 instead. Still
schedule the other four jobs (`watnest-reports`, `watnest-automations`,
`watnest-flows`, `watnest-coupon-expiry`) via pg_cron exactly as
written there; those don't need a persistent process either way.

## 3. VPS: OS user, Node, PM2, firewall, nginx

```bash
# As a sudo-capable user, once:
sudo adduser --disabled-password --gecos "" watnest
sudo usermod -aG www-data watnest   # so nginx (www-data) can be given read access if ever needed

# Everything else as the watnest user — isolates this app's Node
# version from whatever other apps on this box already use:
sudo -iu watnest
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc
nvm install 22
nvm alias default 22
node -v   # confirm v22.x

npm install -g pm2
pm2 --version

git clone <this-repo-url> ~/wacrm
cd ~/wacrm
npm ci
```

`package.json`'s `engines.node` is `>=20.0.0` (works with 22); pin to
22 specifically here because that's what's validated against for this
deploy, and to stay consistent across every app on a shared box using
nvm per-user rather than a system-wide Node that other apps would
also be forced onto.

**Firewall (UFW)** — check existing rules first, this box runs other
apps; don't reset anything they depend on:

```bash
sudo ufw status numbered
```

Add only what's missing (UFW no-ops safely on a rule that already
exists):

```bash
sudo ufw allow 22/tcp    # SSH — confirm this is already allowed before enabling UFW if it's currently inactive, or you'll lock yourself out
sudo ufw allow 80/tcp    # HTTP (certbot's challenge + redirect to 443)
sudo ufw allow 443/tcp   # HTTPS
sudo ufw status numbered  # re-check after
```

Do **not** open 3100 (the app's internal port) — nginx is the only
thing that should reach it, over `127.0.0.1`, never a public interface.

**Nginx** — install the server block (`deploy/nginx-watnest.homebutton.tech.conf`
in this repo — proxies to `127.0.0.1:3100`, sets `client_max_body_size
20m` for header-image/video uploads, gzip, and security headers). Its
443 block has placeholder cert paths that don't exist yet — that's
fixed in step 5, after DNS:

```bash
sudo cp ~/wacrm/deploy/nginx-watnest.homebutton.tech.conf /etc/nginx/sites-available/watnest.homebutton.tech
sudo ln -s /etc/nginx/sites-available/watnest.homebutton.tech /etc/nginx/sites-enabled/
sudo nginx -t      # validate before touching anything live
sudo systemctl reload nginx
```

**Environment variables**:

```bash
cp ~/wacrm/.env.production.example ~/wacrm/.env.production
chmod 600 ~/wacrm/.env.production
```

Fill in every value — same set as `docs/DEPLOY.md` step 2
(`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY`, `META_APP_SECRET`,
`WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_SYSTEM_TOKEN`, `META_APP_ID`,
`CRON_SECRET`, `NEXT_PUBLIC_SITE_URL=https://watnest.homebutton.tech`,
`PLATFORM_ADMIN_EMAILS`), plus `PORT=3100` to match the nginx proxy
target and `deploy/ecosystem.config.js`.

Never `cat`/log this file. Validate it without printing any value:

```bash
cd ~/wacrm
NODE_ENV=production npm run check:env   # loads .env.production directly, no copy needed
```

(`npm run check:env` / `scripts/check-env.ts` already does exactly
what a `check-prod-env.ts` would — names only, ✓/✗ per variable, no
values ever printed — no second script needed. It loads `.env.local`
by default, `.env.production` when `NODE_ENV=production`, or an
explicit file via `npm run check:env -- --file <path>`.)

Every other `npx tsx scripts/*.ts` command later in this doc (seed-template-assets,
set-user-password, seed-demo-catalog) still reads `.env.local`
unconditionally (via `loadEnvLocal()`), so it still needs the temporary
`.env.production` → `.env.local` copy first, removed right after —
not repeated below each time.

## 4. DNS (GoDaddy)

GoDaddy DNS → `homebutton.tech` → **DNS Records** → **Add**:

```
Type: A
Name: watnest
Value: <this VPS's public IP>
TTL:  1 hour (or GoDaddy's default)
```

Wait for propagation (`dig watnest.homebutton.tech +short` should return
the VPS IP) before running certbot in step 5.

## 5. SSL

```bash
sudo apt install -y certbot python3-certbot-nginx   # if not already installed
sudo certbot --nginx -d watnest.homebutton.tech
```

Certbot edits the 443 block nginx already has (step 3) in place
(fills in the real cert paths, adds the HTTP→HTTPS redirect) and sets
up its own renewal timer (`certbot renew` via systemd timer, already
installed with the package) — nothing further to configure for
renewal.

## 6. PM2

```bash
cd ~/wacrm
npm ci
npm run build
pm2 start deploy/ecosystem.config.js
pm2 save
pm2 startup   # follow its printed instructions once, so both processes survive a reboot
```

Starts both `watnest-app` (`next start -p 3100`, matches step 3's
`PORT=3100` and the nginx proxy target) and `watnest-worker` (the
broadcast-queue poller) — see `deploy/ecosystem.config.js` for both.

Verify: `curl http://127.0.0.1:3100/api/health` locally on the VPS,
then `curl https://watnest.homebutton.tech/api/health` from outside now
that nginx+TLS (step 5) are live.

## 7. Post-deploy steps

- **Ops hardening** (real SMTP, cron secret/schedule via script,
  uptime alerting, DB backups): `docs/OPS_SETUP.md` — do this once,
  after step 9's Meta webhook cutover.
- **Seed template assets**: `npx tsx scripts/seed-template-assets.ts`
  — idempotent; without it, "Create standard templates" 500s on a
  fresh project (no header image uploaded yet). Already done once in
  bootstrap.md step 3 — re-run here only if you added a new file to
  `scripts/assets/templates/` since.
- **Create the platform admin**: sign up normally at
  `https://watnest.homebutton.tech/signup` with your own email, then make
  sure that email is in the `PLATFORM_ADMIN_EMAILS` env var (step 3) —
  platform-admin access is an env-var check at request time, not a DB
  row (migration 026's comment), so no SQL/script step is needed
  beyond that.
- **Create a "Meta Reviewer" demo login** (for Meta's App Review team
  to sign in and exercise real flows without touching a real
  customer's data):
  1. As the platform admin, `POST /api/admin/businesses` (or the
     Admin → Businesses UI once it exists) with a `name` like
     `"Meta Reviewer Demo"` and `ownerEmail` set to an inbox you
     control — this creates the business, a default `whatsapp_accounts`
     row, and sends an invite email to that address.
  2. Meta reviewers need fixed credentials to paste into the review
     notes, not an email-click flow — after accepting the invite once
     (or instead of it), run `npx tsx scripts/set-user-password.ts`
     against production env and set a fixed password for that email.
  3. Optionally seed sample catalog data into that business:
     `npx tsx scripts/seed-demo-catalog.ts --business <id> --images docs/demo-products`.

## 8. Smoke tests

Run these **before** step 9 switches Meta's webhook over — until
then, Meta is still sending real events to wherever it was pointed
before (or nowhere, on a genuinely new number), so there's no customer
traffic at risk here yet:

- [ ] `curl https://watnest.homebutton.tech/api/health` → `{"ok":true,"db":"connected",...}`
- [ ] Log in at `/login` with an existing account.
- [ ] Queue a broadcast to one opted-in test contact → sent within
      ~1 minute (confirms the `watnest-worker` PM2 process is actually
      draining the queue).
- [ ] Settings → Templates → **Sync** → pulls current template
      statuses from Meta without error.
- [ ] Redeem a coupon for a test contact → `contact_coupons` row
      flips to redeemed, second redemption attempt is rejected.
- [ ] Reports page loads this month's numbers without error.
- [ ] `select * from cron.job_run_details order by start_time desc limit 10;`
      in Supabase SQL Editor shows recent `succeeded` rows for the
      four pg_cron-scheduled jobs (reports/automations/flows/coupon-expiry).

(Inbound-message and webhook-signature checks move to step 9, since
they need Meta actually pointed at this domain first.)

## 9. Meta webhook switch

This is the cutover — only do this once steps 1–8 are verified. Meta
for Developers → your app → WhatsApp → Configuration → Webhook →
**Edit**:
- Callback URL: `https://watnest.homebutton.tech/api/whatsapp/webhook`
- Verify token: the exact value you set as `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
  (step 3)
- **Verify and Save**, then confirm the three field subscriptions from
  `supabase/bootstrap.md` (`messages`, `message_template_status_update`,
  `message_template_quality_update`) are still checked — switching the
  callback URL doesn't clear them, but double-check after Save.

Then finish the smoke tests that needed live Meta traffic:
- [ ] Send "Hi" from a real WhatsApp number to the connected business
      number → appears in Inbox within seconds (confirms the webhook
      is live and signature-verified against this domain).
- [ ] Reply to that conversation from the Inbox → delivered on the
      customer's WhatsApp.

**Embedded Signup allowed domain**: **not applicable yet** — Embedded
Signup/Coexistence is explicitly out of scope for this phase
(`docs/Phase0/STATUS.md` item 9, blocked on Meta Tech Provider
approval). There is no Embedded Signup flow in the app to configure a
domain for. Revisit this step when that feature ships.

## Ongoing operations

**Deploy an update:**
```bash
cd ~/wacrm
deploy/update.sh
```
`deploy/update.sh` runs `git pull`, `npm ci`, `npm run build`,
`pm2 reload deploy/ecosystem.config.js --update-env` (zero-downtime
reload of watnest-app + watnest-worker), then `curl`s
`http://127.0.0.1:3100/api/health` as a final smoke test — `set -euo
pipefail`, so it stops at the first failing step instead of reloading
on top of a broken build.

**Rollback**: `git checkout <previous-good-commit>`, then repeat
`npm ci && npm run build && pm2 reload deploy/ecosystem.config.js`.
No database rollback for a code-only revert — only touch migrations
by hand (SQL Editor) if a specific migration is itself the problem,
same convention as `docs/DEPLOY.md`'s Rollback section.

**Weekly database backup** (defense-in-depth alongside whatever
Supabase's own plan-level backups already provide) — add to the
`watnest` user's crontab (`crontab -e`):
```cron
0 3 * * 0 PGPASSWORD='<db password from bootstrap.md step 1>' pg_dump -h db.<project-ref>.supabase.co -p 5432 -U postgres -d postgres -Fc -f ~/backups/wacrm-$(date +\%Y\%m\%d).dump && find ~/backups -name 'wacrm-*.dump' -mtime +14 -delete
```
(create `~/backups` first: `mkdir -p ~/backups`). Never put the DB
password directly in a file other than root-only-readable crontab
(`crontab -l` is only readable by that user); for anything stricter,
source it from a `chmod 600` file instead of inlining it.

**Log rotation**: nginx's own logs are already rotated by the OS
package (`/etc/logrotate.d/nginx`, installed automatically with
`nginx` on Debian/Ubuntu) — nothing to add. For PM2's own logs
(`watnest-app`/`watnest-worker` stdout/stderr), install the official
module once instead of hand-rolling a logrotate config:
```bash
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 10M
pm2 set pm2-logrotate:retain 14
```

**Uptime monitoring**: [UptimeRobot](https://uptimerobot.com) → Add
New Monitor → HTTP(s) → `https://watnest.homebutton.tech/api/health` →
interval 5 min → alert contact of your choice. `/api/health` returns
`503` (not `200`) when the DB is unreachable, so UptimeRobot's
default "look for 200" check is sufficient — no keyword match needed.
