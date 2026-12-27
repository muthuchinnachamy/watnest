# Watnest status — what's done, what's next

Living doc. Update it at the end of every task — don't let it drift.

## Current state

Watnest (by homebutton.tech) is **live in production** at
https://watnest.homebutton.tech on a Hostinger VPS (Mumbai), serving
real clients. Core product (multi-business WhatsApp CRM: inbox,
broadcasts, templates, contacts, reports, admin/client management,
plans) is built and deployed. Admin onboarding today is API-only
(no in-app Embedded Signup yet). Open items 1 (webhook diagnostics)
and 2 ("Finish setup" for API-only clients) are now both built, but
migration 057 isn't applied to any DB yet — see "Migrations" under
Prod facts. Current focus: open item 3, in-app Embedded Signup +
Coexistence.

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

- [x] **1. Webhook diagnostics** — built, `a6490dc`. **Migration 057
      (adds `whatsapp_accounts.last_webhook_at`) is written but not
      yet applied to dev or prod — apply before relying on it.**
  - [x] Invalid-signature hits logged to `app_errors` with
        `entry[0].id` + "signed by a different Meta app" hint,
        rate-limited 1/5min, no payload body (webhook `route.ts` POST).
  - [x] Debug panel (`debug-panel.tsx`): "Check subscribed apps" button
        (new `getSubscribedApps()` in meta-api.ts, warns on any app id
        other than `META_APP_ID`, or none); "Phone webhook config" free
        via `getPhoneNumberStatus()`'s new `platform_type`/
        `webhook_configuration` fields on the existing health-check
        button; "last webhook received" per account from the new
        `whatsapp_accounts.last_webhook_at` column.
- [x] **2. Admin "Finish setup" button** for API-only clients — reused
      M1-4's `connectWhatsAppNumber()` (already did fetch-status →
      register-if-needed → subscribe → save, idempotent, audit-logged,
      with the exact-fix hint for "system user not assigned to this
      WABA") instead of a parallel flow. Added its one real gap: a
      caller-supplied `pin` (an Embedded-Signup number may already have
      WhatsApp's 2-step PIN set, so an auto-generated one fails
      registration) — threaded through `/api/business/whatsapp-
      accounts/connect` to a new field on `ConnectNumberPanel`
      (`connect-number-panel.tsx`), which already lived on the admin
      business page and now reads "Finish setup" for
      `connection_type === 'api_only'` businesses (migration 056).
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
  linked. Dev: Tokyo region project (`.env.local`). **Latest file:
  057 (`057_whatsapp_accounts_last_webhook.sql`) — written/committed,
  not yet applied anywhere (confirmed missing from the dev DB's
  schema cache this session).**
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
4. For open item 3: `docs/phase0/COEXISTENCE_EMBEDDED_SIGNUP.md` Part 2,
   and `src/lib/whatsapp/connect-number.ts` for the manual flow it
   will eventually replace for API-only/coexistence clients.
5. `docs/ADMIN_GUIDE.md` for how the admin-facing features above are
   meant to be used operationally.
