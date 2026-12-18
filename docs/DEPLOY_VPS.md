# Deploying WACRM to a shared VPS (self-hosted alternative to Vercel)

Use this instead of `docs/DEPLOY.md` when hosting on your own VPS
(e.g. Hostinger) rather than Vercel — most teams pick one, not both.
`supabase/bootstrap.md` (Supabase Mumbai setup) is a **prerequisite
either way** and is not repeated here.

This VPS is shared with other apps — every step below is written to
only touch WACRM's own slice (its own OS user, its own nginx server
block, its own PM2 process list, additive UFW rules), never global
config that could affect another app on the same box.

## 1. OS user, Node, PM2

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

## 2. Firewall (UFW)

**Check existing rules first** — this box runs other apps; don't
reset anything they depend on:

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

## 3. Nginx + TLS

Install the server block (`deploy/nginx-app.homebutton.tech.conf` in
this repo — proxies to `127.0.0.1:3100`, sets `client_max_body_size
20m` for header-image/video uploads, gzip, and security headers):

```bash
sudo cp ~/wacrm/deploy/nginx-app.homebutton.tech.conf /etc/nginx/sites-available/app.homebutton.tech
sudo ln -s /etc/nginx/sites-available/app.homebutton.tech /etc/nginx/sites-enabled/
sudo nginx -t      # validate before touching anything live
sudo systemctl reload nginx
```

Then issue the certificate — do this **after** DNS (step 5) has
propagated, or certbot's HTTP-01 challenge will fail:

```bash
sudo apt install -y certbot python3-certbot-nginx   # if not already installed
sudo certbot --nginx -d app.homebutton.tech
```

Certbot edits the 443 block in place (fills in the real cert paths,
adds the HTTP→HTTPS redirect) and sets up its own renewal timer
(`certbot renew` via systemd timer, already installed with the
package) — nothing further to configure for renewal.

## 4. Environment variables

```bash
cp ~/wacrm/.env.production.example ~/wacrm/.env.production
chmod 600 ~/wacrm/.env.production
```

Fill in every value — same table as `docs/DEPLOY.md` step 2
(`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
`ENCRYPTION_KEY`, `META_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`,
`WHATSAPP_SYSTEM_TOKEN`, `META_APP_ID`, `CRON_SECRET`,
`NEXT_PUBLIC_SITE_URL=https://app.homebutton.tech`,
`PLATFORM_ADMIN_EMAILS`), plus `PORT=3100` to match the nginx proxy
target and `deploy/ecosystem.config.js`.

Never `cat`/log this file. Validate it without printing any value:

```bash
cd ~/wacrm
cp .env.production .env.local   # every scripts/*.ts reads .env.local (loadEnvLocal()), never .env.production directly — copy, don't symlink, so nothing in .env.production itself needs to change
npm run check:env
rm .env.local
```

(`npm run check:env` / `scripts/check-env.ts` already does exactly
what a `check-prod-env.ts` would — names only, ✓/✗ per variable, no
values ever printed — no second script needed.)

Every `npx tsx scripts/*.ts` command later in this doc (seed-template-assets,
set-user-password, seed-demo-catalog) needs this same temporary
`.env.production` → `.env.local` copy first, removed right after —
not repeated below each time.

## 5. DNS (GoDaddy)

GoDaddy DNS → `homebutton.tech` → **DNS Records** → **Add**:

```
Type: A
Name: app
Value: <this VPS's public IP>
TTL:  1 hour (or GoDaddy's default)
```

Wait for propagation (`dig app.homebutton.tech +short` should return
the VPS IP) before running certbot in step 3.

## 6. Supabase (Mumbai)

Full steps are in `supabase/bootstrap.md`. Summary, now that the CLI
is pinned (`package.json` devDependencies, `2.122.1`):

```bash
npx supabase link --project-ref <your-project-ref>
npx supabase db push   # applies every migration in supabase/migrations/, in order — same effect as bootstrap.md step 2's manual SQL-Editor method, scriptable for repeat/CI use
```

Then bootstrap.md's remaining steps, unchanged regardless of
Vercel vs. VPS: Auth Site URL + redirect URLs (`/accept-invite` and
`/auth/callback` — `/auth/callback` also covers the forgot-password
flow, which redirects to `/auth/callback?next=/reset-password` and
only reaches `/reset-password` client-side afterward, so no separate
allowlist entry is needed for it), custom SMTP, storage
buckets (created by migrations, nothing to click), and step 5's Vault
`cron_secret` + job schedules — on a VPS, skip scheduling
`watnest-broadcast-worker` via pg_cron (step 5c's note) since PM2
(step 1 above, `deploy/ecosystem.config.js`) runs it instead; still
schedule the other four jobs (`watnest-reports`, `watnest-automations`,
`watnest-flows`, `watnest-coupon-expiry`) via pg_cron exactly as
written there — those don't need a persistent process.

## 7. Meta (WhatsApp Cloud API)

**Webhook** — Meta for Developers → your app → WhatsApp →
Configuration → Webhook → **Edit**:
- Callback URL: `https://app.homebutton.tech/api/whatsapp/webhook`
- Verify token: the exact value you set as `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
- **Verify and Save**, then subscribe to all three:
  - `messages` (inbound messages/replies)
  - `message_template_status_update` (template approved/rejected/
    paused/disabled/pending-deletion — updates `message_templates.status`
    + `rejection_reason`; see `src/lib/whatsapp/template-status-webhook.ts`)
  - `message_template_quality_update` (updates `message_templates.quality_score`)

**System user token**: already an env var (`WHATSAPP_SYSTEM_TOKEN`,
step 4) — nothing additional in Meta's dashboard beyond generating it
(Business Settings → Users → System Users → your system user →
Generate Token, `whatsapp_business_messaging` +
`whatsapp_business_management` permissions).

**Embedded Signup allowed domain**: **not applicable yet** — Embedded
Signup/Coexistence is explicitly out of scope for this phase
(`docs/Phase0/STATUS.md` item 9, blocked on Meta Tech Provider
approval). There is no Embedded Signup flow in the app to configure a
domain for. Revisit this step when that feature ships.

## 8. First deploy + post-deploy steps

```bash
cd ~/wacrm
npm ci
npm run build
pm2 start deploy/ecosystem.config.js
pm2 save
pm2 startup   # follow its printed instructions once, so both processes survive a reboot
```

Verify: `curl http://127.0.0.1:3100/api/health` locally on the VPS,
then `curl https://app.homebutton.tech/api/health` from outside once
nginx+TLS (step 3) are live.

**Post-deploy, once:**
- **Seed template assets**: `npx tsx scripts/seed-template-assets.ts`
  — idempotent; without it, "Create standard templates" 500s on a
  fresh project (no header image uploaded yet).
- **Create the platform admin**: sign up normally at
  `https://app.homebutton.tech/signup` with your own email, then make
  sure that email is in the `PLATFORM_ADMIN_EMAILS` env var (step 4) —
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

## 9. Ongoing operations

**Deploy an update:**
```bash
cd ~/wacrm
git pull
npm ci
npm run build
pm2 reload ecosystem.config.js   # zero-downtime reload of watnest-app + watnest-worker
```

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
New Monitor → HTTP(s) → `https://app.homebutton.tech/api/health` →
interval 5 min → alert contact of your choice. `/api/health` returns
`503` (not `200`) when the DB is unreachable, so UptimeRobot's
default "look for 200" check is sufficient — no keyword match needed.

## 10. Smoke tests

- [ ] `curl https://app.homebutton.tech/api/health` → `{"ok":true,"db":"connected",...}`
- [ ] Log in at `/login` with an existing account.
- [ ] Send "Hi" from a real WhatsApp number to the connected business
      number → appears in Inbox within seconds (webhook + signature
      verification live).
- [ ] Reply to that conversation from the Inbox → delivered on the
      customer's WhatsApp.
- [ ] Queue a broadcast to one opted-in test contact → sent within
      ~1 minute (confirms `watnest-worker` PM2 process, or pg_cron on
      Vercel, is actually draining the queue).
- [ ] Settings → Templates → **Sync** → pulls current template
      statuses from Meta without error.
- [ ] Redeem a coupon for a test contact → `contact_coupons` row
      flips to redeemed, second redemption attempt is rejected.
- [ ] Reports page loads this month's numbers without error.
- [ ] `select * from cron.job_run_details order by start_time desc limit 10;`
      in Supabase SQL Editor shows recent `succeeded` rows for the
      four pg_cron-scheduled jobs (reports/automations/flows/coupon-expiry).
