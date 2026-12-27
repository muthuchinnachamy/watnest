# Watnest: Coexistence + In-app Embedded Signup

Save this file as `docs/phase0/COEXISTENCE_EMBEDDED_SIGNUP.md`.

Parts:
- **Part 1** (you, in Meta, ~15 min): do this first.
- **Part 2**: the Claude Code prompt.
- **Part 3**: test plan.
- **Part 4**: client checklist (EN + TA), to send to clients before onboarding.

## Corrections (2026-12-27, before build — see STATUS.md open item 3)

Checked against Meta's current docs (fetched directly) and this codebase. The hard
technical details below (`FB.login` extras, event names, `smb_app_data` calls,
code exchange) were all confirmed correct as originally written and are unchanged.
These corrections replace the affected lines in Parts B/C/D/F/G/3/4 below — the
build follows this section, not the original text where they conflict:

1. **No new `whatsapp_accounts.connection_type` column.** It collides in name with
   `businesses.connection_type` (migration 056, same two values, different meaning —
   that one is the admin's upfront intent at onboarding-wizard time, before any
   number exists). Reuse `onboarding_type` (migration 023 already pre-declares
   `'embedded'` and `'coexistence'` in its CHECK, unused until now): write
   `'embedded'` for API-only-via-signup, `'coexistence'` for coexistence.
2. **No new `business_token_enc` column.** Duplicates `access_token_encrypted`
   (exists since migration 023, read by `getWhatsAppClient` whenever
   `token_source='business'`). Store the exchanged business token there;
   `getWhatsAppClient`'s existing fallback-to-`WHATSAPP_SYSTEM_TOKEN` logic needs
   no change.
3. **`status` stays untouched, no CHECK added.** It holds Meta's raw phone-health
   string verbatim (whatever casing Meta returns), compared via `isConnectedStatus()`.
   "Is this number still linked to us" is a different concept: new column
   `link_status TEXT CHECK (link_status IN ('linked','disconnected')) DEFAULT 'linked'`,
   plus `disconnected_reason`, `disconnected_at`. `account_update` writes
   `link_status` only, never `status`. Broadcast pre-checks and the owner banner
   read `link_status`.
4. **No new `(business_id, wamid)` unique index.** The column is `message_id`, and
   migration 014 already has a global partial-unique index on it
   (`idx_messages_message_id_unique`) — `insert_inbound_message()`'s `ON CONFLICT`
   depends on it. Skip this item.
5. **No new `pin_enc` column.** `register_pin_encrypted` already exists (migration
   023) and is what `connect-number.ts` already writes to.
6. **Echoes/history need a new, separate insert function**, not a widened
   `insert_inbound_message()` — that function is intentionally hard-coded to
   `sender_type='customer'`/`status='delivered'` (migration 014's own comment: "not
   a generic messages-upsert"). An echo's sender is the owner (`'agent'`); history
   is mixed-direction with original timestamps/arbitrary status. New function:
   `insert_synced_message(...)`, same `ON CONFLICT (message_id) DO NOTHING` dedup.
7. **`FB.init`: `xfbml: true`** (Meta's own example), not `false`. Graph version
   follows whatever `meta-api.ts` already standardizes on; `v27.0` otherwise, not
   the originally-drafted `v21.0` (several versions behind as of this writing).
8. **Reminder banner: Meta's real figure is 14 days** (`PRIMARY_INACTIVITY`,
   confirmed verbatim on Meta's `account_update` reference), not 13. Show the
   banner from day 12 as a buffer; word it as "about every 14 days (Meta's limit)".
9. **Drop "number used on the Business app for 7+ days" everywhere** (spec,
   connect pre-check, client checklist, admin share-with-client message) — not
   found in any Meta doc or third-party source; likely a conflation with the
   14-day inactivity rule. Replace with "Number active on the WhatsApp Business
   app (latest version)".
10. **"Turn off the Two-step verification PIN" stays as a practical tip**
    ("recommended to avoid signup issues"), not a stated Meta requirement — Meta's
    own 2FA page says there's no endpoint to disable it and describes a PIN
    *deprecation* rollout instead; the recommendation is corroborated only by
    third-party ISV guides.
11. **`account_update` handling adds a third branch: `ACCOUNT_RECONNECTED`** →
    `link_status='linked'`, clear `disconnected_reason`/`disconnected_at`. Verified
    against Meta's `account_update` webhook reference: this event (and
    `ACCOUNT_OFFBOARDED`) carry **only** `entry[].id` — never a phone number or
    `waba_info`. `PARTNER_REMOVED` carries `value.waba_info.waba_id` (present) and,
    only when the business used both the Business app and Cloud API,
    `value.disconnection_info.{reason,initiated_by}`. **None of these three events
    ever carry a phone number or `phone_number_id`** — the handler must route by
    `value.waba_info.waba_id` when present, else `entry[].id`, and apply to every
    `whatsapp_accounts` row with that `waba_id` (there's no finer-grained id to
    route by). Any top-level `value.phone_number` seen on *other* account_update
    events (e.g. `CALLING_TIER_UPDATE`) is a **display phone number string**, not a
    `phone_number_id` — never match it against `phone_number_id`.
12. **Broadcast worker: no separate per-`phone_number_id` token bucket.** The
    worker already throttles per-broadcast (`nextAllowedAt` keyed by `broadcastId`,
    already clamped to `Math.min(20, ...)`) and processes broadcasts sequentially,
    not concurrently, within a cycle — two broadcasts can't currently exceed a
    combined rate on one number. Meta's 20 mps coexistence limit is confirmed
    verbatim ("numbers in use with both the WhatsApp Business app and Cloud API
    have a fixed throughput of 20 mps") — same number already hard-clamped here.
    Fix: resolve the account's `onboarding_type`/`link_status` and use
    `Math.min(onboardingType === 'coexistence' ? COEX_MPS : 20, ...)` in the
    existing clamp, not new token-bucket machinery.
13. **Payment-method error code: 131042** ("Business Eligibility Payment Issue") →
    `blocked_payment`.
14. `assigned_users` endpoint/params confirmed correct; the assigned system-user id
    (from `GET /me` with `WHATSAPP_SYSTEM_TOKEN`) is low-confidence vs. pulling it
    from the WABA's own `/system_users` edge — verify with one real call before
    relying on it. Non-blocking.

---

## PART 1: Meta setup (do this before running the prompt)

1. **developers.facebook.com → Watnest app → Facebook Login for Business → Configurations** → open (or create) a
   configuration with **Login variation = "WhatsApp Embedded Signup"**, Products = **WhatsApp Cloud API**
   (+ Marketing Messages API for WhatsApp, if you want that too — unrelated to Coexistence either way):
   - **Correction (verified against Meta's own docs, 2026-12-27): there is no separate Coexistence toggle
     or product checkbox in this dashboard screen.** Coexistence is enabled entirely in code — the
     `featureType: 'whatsapp_business_app_onboarding'` value in `FB.login()`'s `extras` (already in
     `embedded-signup-panel.tsx`) is what makes it Coexistence instead of API-only; one configuration here
     covers both. Verification per Meta's docs: enter a number already on the WhatsApp Business app —
     if the flow continues into the "connect that WhatsApp Business app account" steps, it's working.
   - **Allowed domains:** add `watnest.homebutton.tech` (same configuration, or under the app's own
     Facebook Login for Business settings — Meta's docs don't pin down which exact sub-screen).
   - The **config_id** is captured "when you complete the configuration flow" (Meta's own wording) —
     exact dashboard location not confirmed from docs alone; check the configuration's own summary/list
     entry, or any "view code"/sample snippet it offers (it appears there as `config_id: '<...>'`).
2. **WhatsApp → Configuration → Webhook fields**: subscribe to these, on top of the 3 existing fields:
   - `smb_message_echoes`: messages the owner sends from the phone app.
   - `smb_app_state_sync`: contacts sync.
   - `history`: up to 6 months of old chats.
   - `account_update`: disconnects, offboarding, and reconnects.
3. **Facebook Login for Business → Settings → Allowed domains for the JavaScript SDK**: add `https://watnest.homebutton.tech`.
4. Add to `.env.production` on the VPS (see `.env.production.example` for the full block):
   `ES_ENABLED=true`, `NEXT_PUBLIC_ES_ENABLED=true`, `NEXT_PUBLIC_META_APP_ID=<same numeric id as META_APP_ID>`,
   `NEXT_PUBLIC_META_ES_CONFIG_ID=<full config id>`. All four are the client-side
   `embedded-signup-panel.tsx` + the server route's actual env vars — `META_ES_CONFIG_ID`
   (no `NEXT_PUBLIC_` prefix) would never reach the browser, so it's not what the build
   reads. Keep both `ES_ENABLED` flags `false`/unset until the test in Part 3 passes.

---

## PART 2: Claude Code prompt

```text
Task: IN-APP EMBEDDED SIGNUP v4 + COEXISTENCE (+ API-only via the same button).
Rules:
- Do not push until green.
- Never print tokens/secrets; logs show ids only.
- New migration numbered after the latest one: idempotent, BEGIN/COMMIT, RLS by business_id.
- Keep everything existing working; full regression at the end.

CONTEXT
- Home Button is a Verified Tech Provider.
- Env: META_APP_ID, META_APP_SECRET, META_ES_CONFIG_ID, WHATSAPP_SYSTEM_TOKEN (platform system user "Praveen", Full control on the app + Home Button WABAs), ENCRYPTION_KEY (existing encrypt/decrypt helpers).
- Numbers live in whatsapp_accounts; tokens resolve via getWhatsAppClient.
- Production host: https://watnest.homebutton.tech.

PART A: AUDIT FIRST (report, then continue unless something blocks)
A1. whatsapp_accounts columns, and how getWhatsAppClient chooses a token (per-account encrypted token vs the platform token).
A2. Where Connect Number (manual WABA ID + phone ID) writes, and the webhook routing by phone_number_id.
A3. How the broadcast worker throttles sends (per account? global?).
A4. Whether businesses has plan/connection fields already.

PART B: MIGRATION
- whatsapp_accounts:
  - connection_type text check in ('coexistence','api_only') default 'api_only';
  - onboarded_via text check in ('embedded_signup','manual') default 'manual';
  - business_token_enc text null (token from the ES code exchange, encrypted);
  - status text check in ('connected','disconnected','pending') default 'connected';
  - disconnected_reason text;
  - history_sync_status text default 'not_started';
  - contacts_sync_status text default 'not_started';
  - connected_at timestamptz.
- businesses: mode text check in ('full','broadcast_only') default 'full' (if missing).
- messages: source text default 'api' with values 'api'|'automation'|'phone_app'|'history' (if missing); index on (business_id, wamid) unique if not already.
- Backfill existing rows: connection_type 'api_only', onboarded_via 'manual'.

PART C: FRONTEND (Settings → WhatsApp → "Connect WhatsApp")
1. Shown only when ES_ENABLED=true (env; read server-side and passed to the page). The owner or a platform admin of the business can launch it.
2. Pre-check card before launch, EN + TA (the language follows the business setting):
   - WhatsApp Business app (not regular WhatsApp), latest version;
   - number used on the Business app for 7+ days;
   - turn OFF two-step verification PIN before starting;
   - log in with the Facebook account that manages the business;
   - after connecting, open the WhatsApp Business app at least once every 13 days;
   - linked devices (WhatsApp Web etc.) may get logged out and need re-linking.
   Checkbox "I've done these" → enables the button.
3. Load the FB JS SDK once (https://connect.facebook.net/en_US/sdk.js); FB.init({ appId: META_APP_ID, autoLogAppEvents: true, xfbml: false, version: META_GRAPH_VERSION || 'v21.0' }).
4. Button "Connect WhatsApp" → FB.login(cb, { config_id: META_ES_CONFIG_ID, response_type: 'code', override_default_response_type: true, extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' } }).
   - Check the extras against Meta's current "Onboard WhatsApp Business app users" docs and adjust if needed.
   - v4 auto-detects Business-app numbers; numbers that aren't on the app go through normal Cloud API onboarding with the same button.
5. window 'message' listener: accept only origins ending in facebook.com; parse JSON with type === 'WA_EMBEDDED_SIGNUP'.
   - On FINISH → connection_type 'api_only'.
   - On FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING → connection_type 'coexistence'.
   - Capture waba_id and phone_number_id.
   - On CANCEL: show the current_step ("Cancelled at <step>, try again") and log it.
   - On ERROR: show error_message.
6. When BOTH the session event and the FB.login code have arrived (either order; 2-minute timeout), POST to /api/whatsapp/embedded-signup { code, waba_id, phone_number_id, connection_type }. Show a progress UI: Connecting → Subscribing → Syncing contacts → Importing chat history → Done.

PART D: SERVER /api/whatsapp/embedded-signup (POST, owner of the current business or platform admin; business_id from the session, never from the body)
1. Validate the input (digits-only ids, connection_type enum). Rate limit 5/min per business.
2. Exchange the code: GET https://graph.facebook.com/{v}/oauth/access_token?client_id=META_APP_ID&client_secret=META_APP_SECRET&code=… → business token. Never return it, never log it.
3. Verify ownership: GET /{phone_number_id}?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status with the business token. It must belong to waba_id (GET /{waba_id}/phone_numbers contains it).
4. Reject if this phone_number_id is already linked to a DIFFERENT business (409 with a clear message). The same business → update (idempotent).
5. POST /{waba_id}/subscribed_apps with the business token. Fail → abort with a clear error.
6. api_only only: POST /{phone_number_id}/register { messaging_product:'whatsapp', pin: <random 6 digits> }. Store the pin encrypted (new column pin_enc, if needed). NEVER call register for coexistence.
7. coexistence only (must happen within 24h of onboarding):
   - POST /{phone_number_id}/smb_app_data { messaging_product:'whatsapp', sync_type:'smb_app_state_sync' } → contacts_sync_status 'requested';
   - then POST the same with sync_type:'history' → history_sync_status 'requested'.
   - Errors are non-fatal: store them and show "Sync pending, retry" with a retry button (allowed only within 24h of connected_at).
8. Optional, non-blocking: give the platform system user access, so support/admin tools work even if the business token is revoked: POST /{waba_id}/assigned_users?user=<platform system user id from GET /me with WHATSAPP_SYSTEM_TOKEN>&tasks=['MANAGE'] using the business token. Log the result only.
9. Upsert whatsapp_accounts for the business:
   - waba_id, phone_number_id, display number, verified name, quality;
   - connection_type, onboarded_via 'embedded_signup', business_token_enc, status 'connected', connected_at now().
   If connection_type = 'coexistence' and the admin hasn't set mode yet, set businesses.mode = 'broadcast_only' as a suggestion (the admin/owner can change it).
10. getWhatsAppClient: prefer this account's business_token_enc. Fall back to WHATSAPP_SYSTEM_TOKEN (existing manual connects keep working).
11. Return { status, display_phone_number, verified_name, connection_type }.

PART E: WEBHOOKS (existing route, signature verify unchanged; all idempotent by id/wamid; route by phone_number_id/waba_id)
1. smb_message_echoes: store as outbound messages with source 'phone_app' in the right conversation.
   - Do NOT trigger any automation.
   - Update the 24h-window tracking the same way as an outbound message (do not open a window).
2. history:
   - insert old messages with source 'history', original timestamps, deduped by wamid, in batches;
   - mark history_sync_status 'in_progress' → 'done' using the progress/phase fields;
   - errors: store them and set the status to 'error'.
   - Never trigger automation or unread badges for history.
3. smb_app_state_sync: upsert contacts (phone, name) for the business. Never overwrite a name the owner edited in Watnest. Handle removals by marking them, not deleting.
4. account_update:
   - on events meaning the number/WABA was disconnected or the partner was removed (PARTNER_REMOVED, ACCOUNT_OFFBOARDED, or similar): set whatsapp_accounts.status 'disconnected' + reason, show an owner banner "WhatsApp disconnected: reconnect", and stop broadcasts for that account.
   - Log unknown events by type only.
5. messages (inbound) for coexistence numbers:
   - always store them;
   - if businesses.mode = 'broadcast_only', run NO auto-replies/flows EXCEPT the STOP/START opt-out handling, which must always work.

PART F: BROADCASTING FOR COEXISTENCE
1. Per-account throttle in the broadcast worker: coexistence max 20 msgs/sec (config COEX_MPS=20), api_only as today. Use a token bucket per phone_number_id.
2. Before sending templates, if Meta returns the payment-method error (map the error codes), mark the broadcast 'blocked_payment' and show "Add a payment method in WhatsApp Manager → Payment settings" with a deep link. No retries until fixed.
3. Pre-send checks: account status connected; opted-out contacts excluded.

PART G: UI
- Settings → WhatsApp shows:
  - number, verified name, quality rating;
  - connection type badge (Coexistence / API);
  - sync status (contacts, history) with a retry button inside 24h;
  - a "Disconnect" (admin only) that marks it disconnected locally.
- Inbox:
  - a "Sent from phone" badge on source 'phone_app';
  - history messages rendered normally with a subtle "imported" divider.
- Business mode toggle: Full / Broadcast-only (owner + admin), with a one-line explanation in EN + TA.
- Admin → Businesses list: connection_type, status, mode columns.
- Reminder banner for coexistence: "Open the WhatsApp Business app at least once every 13 days to stay connected" (dismissible, reappears every 10 days).

PART H: TESTS (Graph mocked)
- Code exchange success/failure; the token is never in a response or log.
- Ownership check: phone not in the WABA → 400.
- Cross-business duplicate → 409. Same-business re-run → update, no duplicate.
- api_only calls register; coexistence never calls register and does call both smb_app_data syncs.
- Webhooks:
  - echo stored with source phone_app and no automation;
  - history batch dedupe;
  - contacts sync upsert keeps edited names;
  - account_update → disconnected and broadcasts stop.
- broadcast_only mode: inbound "Hi" → no auto-reply; "STOP" → opt-out works.
- Throttle: the coexistence account never exceeds 20/sec in the worker simulation.
- Payment-method error → blocked_payment state.
- The ES_ENABLED=false hides the button and the API returns 404.
- Then npm test, npm run test:regression, lint, typecheck, build.

PART I: DOCS
- docs/COEXISTENCE.md:
  - the flow diagram in text;
  - the Meta setup checklist (Part 1 of this file);
  - support FAQ: 2FA PIN, 7-day rule, 13-day rule, linked devices, how to reconnect, what the client sees.
- Update DEPLOY_VPS.md: the new env vars (META_ES_CONFIG_ID, ES_ENABLED, COEX_MPS, META_GRAPH_VERSION) and the webhook fields list.
- Update .env.production.example + check-env.ts (names only).

Report:
- audit findings;
- files;
- migration number;
- tests;
- anything you couldn't verify against Meta docs (list it clearly).
Then a local commit "coexistence + in-app embedded signup" and push when green.
```

---

## PART 3: Test plan (after deploy)

1. VPS: `bash deploy/update.sh` (or git pull → npm ci → build → pm2 reload).
2. Run Supabase `db push` from your Mac for migration 058 (dev project first, then prod).
3. Set `ES_ENABLED=true`, `NEXT_PUBLIC_ES_ENABLED=true`, `NEXT_PUBLIC_META_APP_ID`,
   `NEXT_PUBLIC_META_ES_CONFIG_ID` in `.env.production`, then
   `pm2 reload deploy/ecosystem.config.js --update-env`.
4. **Test number:** a number actively used on the WhatsApp Business app (latest
   version) — a friend's or relative's shop is fine. Recommended: turn off its
   2-step verification PIN first to avoid signup issues (not a confirmed Meta
   requirement, just a practical precaution).
5. In Watnest: Admin → create a test business → log in as its owner → Settings →
   **Connect Number** tab → **Connect WhatsApp (self-service)** card → tick the
   pre-check box → **Connect WhatsApp** → complete Meta's popup on the phone
   (QR / code), choosing the WhatsApp Business app option for Coexistence.
6. Check:
   - status Connected, badge Coexistence;
   - contacts imported;
   - old chats appear (they can take minutes);
   - send a message from the phone app → it shows in the Watnest inbox with "Sent from phone";
   - a customer sends "Hi" → it shows in both the phone app and the Watnest inbox (with the business in broadcast_only mode: no auto-reply);
   - broadcast a template to 2 test contacts → delivered;
   - the customer replies "STOP" → opted out.
7. If anything fails: `pm2 logs watnest-app --lines 50 --nostream` (mask any tokens) and paste the output.

---

## PART 4: Client checklist (send before onboarding)

**English**
Before we connect your WhatsApp to Watnest (10 minutes):
1. Use the **WhatsApp Business** app (not regular WhatsApp) and update it to the latest version.
2. Recommended: turn **OFF two-step verification** first, to avoid signup issues —
   WhatsApp Business → Settings → Account → Two-step verification → Turn off.
3. Keep your **Facebook login** ready (the account that manages your business page).
4. Add a **payment card** in WhatsApp Manager. Meta charges about ₹1 per promotional message directly to your card.
5. After connecting, keep using your phone app as usual. Open it about **once every 14 days**
   (Meta's limit) — Watnest will remind you from day 12.
6. WhatsApp Web / linked devices may log out once. Just link them again.

**தமிழ்**
Watnest-ல் உங்கள் WhatsApp-ஐ இணைப்பதற்கு முன் (10 நிமிடம்):
1. **WhatsApp Business** app பயன்படுத்துங்கள் (சாதாரண WhatsApp அல்ல). அதை சமீபத்திய version-க்கு update செய்யுங்கள்.
2. பரிந்துரை: **Two-step verification-ஐ OFF செய்யுங்கள்** முதலில், signup சிக்கல்களைத் தவிர்க்க —
   Settings → Account → Two-step verification → Turn off.
3. உங்கள் business page-ஐ நிர்வகிக்கும் **Facebook login** தயாராக வைத்திருங்கள்.
4. WhatsApp Manager-ல் **payment card** சேர்க்கவும். ஒவ்வொரு promotional message-க்கும் சுமார் ₹1-ஐ Meta நேரடியாக உங்கள் card-ல் வசூலிக்கும்.
5. இணைத்த பிறகும் உங்கள் phone app-ஐ வழக்கம் போல் பயன்படுத்தலாம். சுமார் **14 நாட்களுக்கு ஒருமுறை**
   (Meta-வின் வரம்பு) app-ஐ திறக்கவும் — 12வது நாளில் இருந்து Watnest நினைவூட்டும்.
6. WhatsApp Web / linked devices ஒருமுறை logout ஆகலாம். மீண்டும் link செய்தால் போதும்.
