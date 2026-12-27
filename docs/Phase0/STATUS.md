# Watnest status — what's done, what's next

Living doc. Update it at the end of every task — don't let it drift.

## Current state

Watnest (by homebutton.tech) is **live in production** at
https://watnest.homebutton.tech on a Hostinger VPS (Mumbai), serving
real clients. Core product (multi-business WhatsApp CRM: inbox,
broadcasts, templates, contacts, reports, admin/client management,
plans) is built and deployed. Admin onboarding today is API-only
(no in-app Embedded Signup yet). Current focus: webhook diagnostics
for API-only client setups, then an admin "Finish setup" button to
make that onboarding path self-service for admins.

## Done (recent → older)

- **Prod deploy kit + ops kit** — `docs/DEPLOY_VPS.md`, `docs/OPS_SETUP.md`,
  `scripts/ops/{backup-db,healthcheck,restore-test,setup-cron}.sh`,
  `deploy/update.sh`, `deploy/ecosystem.config.js` (PM2: `watnest-app`,
  `watnest-worker`).
- **SMTP + email templates** — real SMTP for Supabase Auth emails
  (was rate-limited built-in mailer); invite/reset-password templates
  fixed (logo, `{{ .SiteURL }}/auth/confirm?token_hash=...` instead of
  `{{ .ConfirmationURL }}` to avoid the PKCE-cookie/redirect-allow-list
  issue on cross-device opens).
- **Template status webhook** — `message_template_status_update` /
  `message_template_quality_update` handled.
- **Quick fixes** — `tsx` runner, `scripts/check-env.ts`, legacy
  `whatsapp_config` tab gated behind `LEGACY_WHATSAPP_CONFIG`, signup
  gate, `npm audit` runtime fixes, `deploy/update.sh`.
- **Opt-in QR** now reads `whatsapp_accounts` (was reading the legacy
  single-config table).
- **ADMIN_CLIENT_MANAGEMENT_P0** (Parts A–H, spec in
  `ADMIN_CLIENT_MANAGEMENT_P0.md`): business lifecycle (trial/active/
  suspended/archived), team management (remove/role-change/resend-
  invite/revoke, last-owner guard), plans (broadcast/smart/business/pro,
  `plan_overrides`, enforcement) + Settings→Plan, Sentry + `app_errors`
  + Admin→Errors page, audit log coverage + admin dashboard, read-only
  "Open as support" view + debug panel, new-client wizard + onboarding
  checklist + first-login welcome screen + copy-paste WhatsApp share
  message.
- **Share-with-client onboarding message fixed** — correct wording,
  varies by `connection_type`, Copy + "Open in WhatsApp" actions.
- **Invite link → set-password flow fixed** — `/auth/confirm` and
  `/auth/callback` no longer redirect to the proxy's internal origin;
  clear message on `/login` for an already-used invite/reset link.
- **Platform-admin delete business + edit member** added to admin UI.
- Full product build-out through Phase 1 multi-business (see git log
  `352df45`..`969bfab` and prior — T1–T9 single-number pilot, M1-0…M1-8
  multi-business/tenant-scoping, catalog demo flow, guided prospect
  flow, production number cutover, mobile/PWA readiness). Not re-listed
  here in full; `git log --oneline` is authoritative for history.

## Known issue (context only — don't fix blindly)

Test number **+91 89256 57072** (WABA `1030157753491654`, phone id
`1162336830290815`, created earlier through a separate "WACRM" dev
Meta app, not the production "Watnest" app):
- only Watnest is subscribed to it, and `webhook_configuration` points
  to our URL;
- outbound/delivery works (double tick), but **no inbound webhooks
  arrive at all** — nothing in Nginx/app logs;
- its templates are stuck `PENDING`.

Treat as a Meta-side issue tied to this legacy dev WABA, not a bug in
our code. Real clients are tested with a fresh number and work fine.
A second real client's WABA is also not receiving webhooks — suspected
wrong Meta App's `META_APP_SECRET` assigned; under separate
investigation, don't conflate with the above.

## Open items (in this order unless told otherwise)

- [ ] **1. Webhook diagnostics** (in progress)
  - [ ] Log invalid-signature hits to `app_errors`: include `entry[0].id`
        + hint "signed by a different Meta app"; rate-limited, no
        payload body logged.
  - [ ] Admin debug panel additions:
    - [ ] "Check subscribed apps" — `GET /{waba}/subscribed_apps`,
          warn if any app other than `META_APP_ID` is subscribed.
    - [ ] "Phone webhook config" — `GET /{phone_id}?fields=status,
          platform_type,webhook_configuration`.
    - [ ] "Last webhook received" per WhatsApp account.
- [ ] **2. Admin "Finish setup" button** for API-only clients
      (Admin → Business → WhatsApp), using `WHATSAPP_SYSTEM_TOKEN`
      server-side:
  - [ ] Fetch phone status.
  - [ ] Register if not registered (admin enters a 6-digit PIN, stored
        encrypted).
  - [ ] `POST /{waba}/subscribed_apps`.
  - [ ] Verify.
  - [ ] Save the `whatsapp_accounts` row.
  - Idempotent, audit-logged, clear errors (e.g. "system user not
    assigned to this WABA" → show the exact fix).
- [ ] **3. Coexistence + in-app Embedded Signup** — follow
      `docs/phase0/COEXISTENCE_EMBEDDED_SIGNUP.md` Part 2, behind
      `ES_ENABLED=false` until ready.
- [ ] **4. Later**: Razorpay subscriptions (shared Razorpay account
      with another product → filter by `notes.product='watnest'`),
      mobile PWA polish, flow engine + industry packs
      (`docs/phase0/INDUSTRY_FLOW_PACKS.md`).

## Prod facts (no secrets)

- Host: Hostinger VPS, Mumbai. Domain: `watnest.homebutton.tech`.
- OS user: `watnest`, app at `/home/watnest/app`.
- PM2 apps: `watnest-app` (`next start -p 3100`), `watnest-worker`
  (broadcast-queue poller). `deploy/ecosystem.config.js` defines both.
- Nginx + Let's Encrypt (certbot) in front, proxying to port 3100.
- Deploy: push to `watnest/main` → on the VPS, `bash deploy/update.sh`
  (git pull, `npm ci`, build, `pm2 reload`).
- Migrations: `npx supabase db push` from the Mac (CLI pinned to
  `2.122.1` — never upgrade it). Prod Supabase project: Mumbai region,
  linked. Dev: Tokyo region project (`.env.local`).
- Meta: app "Watnest" (`2957486041318142`), Verified Tech Provider;
  platform system user "Praveen" token in `WHATSAPP_SYSTEM_TOKEN`.
  Webhook route: `/api/whatsapp/webhook`
  (fields: `messages`, `message_template_status_update`,
  `message_template_quality_update`).
- Cron jobs beyond the worker (`watnest-reports`, `watnest-automations`,
  `watnest-flows`, `watnest-coupon-expiry`, `watnest-error-cleanup`):
  scheduled via `scripts/ops/setup-cron.sql` / `run-setup-cron.sh`.
- Client onboarding today (API-only): admin creates business → owner
  invite → client completes the Meta-hosted Embedded Signup link →
  we assign the system user to the WABA → register the number
  (api_only) → `POST /{waba}/subscribed_apps` → Connect Number in
  Watnest UI.

## How to resume

1. Read this file top to bottom.
2. `CLAUDE.md` for working rules (never touch prod Supabase directly,
   migration conventions, RLS pattern, test/lint/build gate before
   commit).
3. `src/lib/whatsapp/account-resolver.ts` (`getWhatsAppClient`) and
   `src/lib/whatsapp/meta-api.ts` — all Graph API calls go through these.
4. For open item 1: `src/app/api/whatsapp/webhook/route.ts` (signature
   check + routing) and the admin debug panel component (support/debug
   mode, Part G of `ADMIN_CLIENT_MANAGEMENT_P0.md`).
5. `docs/ADMIN_GUIDE.md` for how the admin-facing features above are
   meant to be used operationally.
