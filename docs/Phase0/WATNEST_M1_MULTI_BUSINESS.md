# Watnest M1: Multi-business build (Claude Code prompts)

Save this file in the repo as `docs/phase0/M1_MULTI_BUSINESS.md`.
Run the prompts **in order**, one per Claude Code session. Each prompt ends with tests and a commit.
Embedded Signup is **not** part of M1. It comes in M2, after homebutton.tech is approved as a Tech Provider.

---

## M1-0: Status check + finish the open items from T1–T8

```text
PART A: Status check (read-only first). Report in a table (item | done/partial/missing | evidence: file, migration or commit):

1. T1–T8 from docs/phase0/BUILD_PROMPTS.md: one row per task. Confirm migrations 013–020 are applied and the test suite passes (currently 458 tests).
2. T7 follow-ups: (a) template language fallback: if a template is not found in the requested language, fall back to the same name in 'en', and when no variant exists, fail with a clear error; (b) media re-upload when a stored media_id is expired or rejected.
3. scripts/create-templates.ts + the "templates:create" npm script (offer_image_v1, offer_image_ta_v1, new_arrivals_v1, site_visit_v1).
4. Greeting auto-reply with the demo video (spec in PART B, item 2).
5. Keyword routing: #demo vs shop tags (spec in PART B, item 3).
6. How business/tenant is modelled today (tables, RLS, how the current user's business is resolved).
7. Every place that reads WHATSAPP_ACCESS_TOKEN / PHONE_NUMBER_ID / WABA_ID from env.
8. How the webhook decides which business an inbound message belongs to.
9. The latest migration number and the test count.
Then list the gaps for M1-1 to M1-5 (later sections of this file). Do not start M1-1 to M1-5.

PART B: Build ONLY the items reported as missing or partial in rows 2, 4 and 5 (rows 1 and 3: just report). Show me the PART A table first and wait for my OK.

1. T7 follow-ups (if missing): implement 2(a) and 2(b) with tests.

2. Greeting auto-reply with the demo video (if missing):
   - Extend the existing inbound handler; do not create a second handler.
   - Triggers (case-insensitive, trimmed, emojis/punctuation ignored): hi, hii, hello, hai, hey, vanakkam, வணக்கம், demo. Keep them in one config constant.
   - Reply a) text: "Hi {{name or 'there'}} 👋 Welcome to Watnest!\nWe help shops turn every customer (new, old and regular) into a regular buyer, with offers, new arrivals and reminders sent on WhatsApp.\nWatch this 30-second demo 👇"
     then b) a video (public/demo/watnest-demo.mp4) with caption "Reply YES to try it free for your shop. Reply STOP to unsubscribe." Send b only after a succeeds.
   - Media: upload once with POST /{PHONE_NUMBER_ID}/media and store media_id + uploaded_at (app_media table: key, phone_number_id, media_id, uploaded_at). Re-upload when it is older than 25 days or a send fails with a media error (retry once).
     Fallback: send by link from the public Supabase Storage bucket "public-assets" (demo/watnest-demo.mp4); add an upload script.
   - Throttle: the video goes at most once per contact per 24h. A repeat greeting gets "Hi again 👋 How can we help you?"
   - "YES" → tag the contact demo_interested, reply "Thank you! Our team will call you shortly to set it up for your shop.", and create an inbox notification/task.
   - Opted-out (STOP) contacts get nothing. All outbound messages are saved and visible in the inbox.

3. Keyword routing (if missing):
   - "OFFERS #demo" → demo flow only (item 2): no coupon; tag demo_prospect; consent source 'keyword'.
   - "OFFERS #<shop tag>" → the existing coupon opt-in flow. Message: "Thanks for joining {{business_name}} offers! 🎉 Your ₹{{amount}} off code: {{code}}. Show this at the counter. Reply STOP anytime." The amount and code come from business settings (no hard-coded ₹50).
   - Rescan by an already subscribed contact → "You're already subscribed 🎉 Your code: {{existing_code}}" (no new code).
   - A plain greeting with no tag → demo flow (configurable default, because this number is the demo number for now).

Tests (no network) for everything built: trigger matching, 24h throttle, opted-out contacts blocked, 25-day re-upload, YES tagging, #demo without coupon, shop tag with the business name, no duplicate coupon, language fallback.
Security: never log or print the access token or the app secret.
Commits, one per item:
"fix(templates): language fallback and media re-upload"
"feat(inbox): greeting auto-reply with demo video"
"fix(optin): route #demo to demo flow, shop-branded coupon message"
```

**Before PART B:** put the demo video in the repo at `public/demo/watnest-demo.mp4` (the file watnest-demo-whatsapp.mp4 I sent earlier).

---

## M1-1: WhatsApp accounts per business + webhook routing

```text
Goal: each business has its own WhatsApp number(s). There is no global WhatsApp config in the send paths.

1. Migration: table whatsapp_accounts
   id uuid pk, business_id fk → businesses, waba_id text, phone_number_id text UNIQUE, display_phone text,
   display_name text, token_source text check in ('platform_system_user','business'),
   access_token_encrypted text null (only when token_source='business'; use the existing ENCRYPTION_KEY helper),
   register_pin_encrypted text null, onboarding_type text check in ('manual','partner_shared','embedded','coexistence'),
   status text, quality_rating text, messaging_limit text, is_default bool, created_at, updated_at.
   RLS: members of the business can select (never the token columns; expose them through a view without those columns). Writes go through the service role only.
2. Token resolver: getWhatsAppClient(businessId | phoneNumberId) returns { phoneNumberId, wabaId, token }.
   token = env WHATSAPP_SYSTEM_TOKEN when token_source='platform_system_user', otherwise the decrypted column.
   This is the only place a token is read. Never log or return a token to the client.
3. Seed: a migration/script creates the business "Watnest Demo" (if missing) with the current env number as its default account (token_source 'platform_system_user').
4. Webhook: resolve the account by entry[].changes[].value.metadata.phone_number_id → business_id.
   Unknown id → save in webhook_events with status 'unrouted' and log a warning. Never drop events silently.
   Status updates (sent/delivered/read/failed) are routed the same way.
5. Replace every env-based send (greeting, demo video, coupon, broadcast, template sync, media upload, button replies) with getWhatsAppClient.
   Keep the env values only as a dev fallback behind ALLOW_ENV_WHATSAPP_FALLBACK=true.
6. The media cache (demo video etc.) and templates are scoped per waba_id / phone_number_id.
7. scripts/whatsapp-check.ts: add --business <id> and --all; check each account.
8. Tests: routing by phone_number_id, unrouted events are stored, two businesses send with their own phone_number_id, tokens never appear in API responses or logs, RLS isolation between two businesses.
Commit: "feat(multi-business): whatsapp_accounts, token resolver, webhook routing"
```

---

## M1-2: Super-admin, business creation, owner invite

```text
1. Role platform_admin (a flag on the profile or an allow-list of emails in env PLATFORM_ADMIN_EMAILS). Only platform admins see /admin.
2. /admin/businesses: a list with name, type, city, plan, number status, opt-ins, last broadcast, trial end date.
3. Create business: name, type (dress/grocery/restaurant/builder/other), city, owner name, owner phone, owner email, logo upload,
   plan (starter/growth/pro), trial_ends_at (default: today + 14 days).
4. Owner invite: use our existing auth (magic link or OTP). The owner gets role 'owner', scoped to that business only.
   Owner can invite staff (role 'staff': inbox, contacts, redeem; no settings or billing).
5. Business switcher in the header for platform admins only (impersonate view; every admin action is logged to an audit_log table).
6. Business dashboard onboarding checklist: number connected, templates approved, offer set, QR downloaded, 50 opt-ins, first broadcast.
7. Tests: an owner cannot read another business; staff cannot open settings; a non-admin gets 404 on /admin.
Commit: "feat(admin): business creation, owner invite, roles, checklist"
```

---

## M1-3: Offers, QR tag and keyword routing per business

```text
1. Business settings → Offers: welcome offer type (amount_off / percent_off), value, coupon prefix (e.g. SRIX), validity in days, on/off.
2. QR tag: unique, lowercase, a–z0–9 only (e.g. "srix"). "OFFERS #srix" sent to ANY of our numbers → that business's opt-in + coupon flow.
   A tag that belongs to a business but is sent to another business's number → reply with a link to the correct number (wa.me) and do not opt in.
3. "Download QR": PNG (1024px) and SVG of https://wa.me/<display_phone>?text=OFFERS%20%23<tag>, with the business name under it.
4. Coupon message uses the business name, amount and code from settings (no hard-coded values). Rescan → "You're already subscribed 🎉 Your code: <code>".
5. The #demo and plain-greeting demo flow stays only on the Watnest Demo business number (config: demo_business_id).
6. Tests: tag uniqueness, correct routing, wrong-number tag, settings-driven coupon text, no duplicate coupon.
Commit: "feat(offers): per-business welcome offer, QR tag routing, QR download"
```

---

## M1-4: Connect a shop number (partner-shared WABA, manual)

```text
Context: until Tech Provider approval, each shop creates its own Meta business portfolio + WhatsApp account and shares the WhatsApp account with homebutton.tech as a partner (full control). Our system user is then assigned that WABA, so WHATSAPP_SYSTEM_TOKEN can access it.

1. Business settings → WhatsApp → "Connect number (manual)": inputs waba_id and phone_number_id. Steps shown live in the UI:
   a. Validate: GET /{phone_number_id}?fields=display_phone_number,verified_name,name_status,quality_rating,status,code_verification_status
      using the platform token. If 403/100, show: "Share the WhatsApp account with homebutton.tech as a partner and assign it to our system user."
   b. If the number status is not CONNECTED: POST /{phone_number_id}/register {messaging_product:'whatsapp', pin:<6 digits>}; save the pin encrypted.
   c. POST /{waba_id}/subscribed_apps.
   d. Save the whatsapp_accounts row (token_source 'platform_system_user', onboarding_type 'partner_shared').
2. "Create standard templates" button: runs the create-templates logic for this business's waba_id (refactor scripts/create-templates.ts into a shared lib).
   Then "Sync templates". The template list and status are per business.
3. Show name_status (display name approval), quality rating and messaging limit on the page, refreshed daily by a cron or on page load.
4. Tests (mocked Graph API): the happy path, a permission error message, register skipped when already connected, idempotent re-run.
Commit: "feat(whatsapp): connect partner-shared number, register, per-WABA templates"
```

---

## M1-5: Plans, feature flags and Watnest's own lead pipeline

```text
1. Plans: businesses.plan in ('starter','growth','pro'), plus trial_ends_at and status in ('trial','active','paused').
   Feature map in one config file:
   starter: inbox, contacts, broadcasts, stop_handling, monthly_report
   growth: + claim_codes, redemption, weekly_whatsapp_report
   pro: + multiple_staff_logins (starter/growth = owner + 1 staff), priority_support flag
   A helper can(business, feature) is used in the UI (hide/lock with an "Upgrade" badge) AND in the API (403). During a trial, every growth feature is enabled.
2. Trial ending: 3 days before trial_ends_at, notify the platform admin (admin list badge). Do not auto-message the shop yet.
3. Lead pipeline for Watnest itself (on the Watnest Demo business):
   - After the demo video, ask with quick-reply buttons: "Your business?" → Dress / Grocery / Restaurant / Builder / Other, then free text "Which area?"
   - YES or any button reply creates/updates a lead: name, phone, business type, area, source tag (#expo, #paper, #web, #demo), stage.
   - Stages: New → Called → Demo done → Trial started → Paid / Lost. /admin/leads: a kanban or table with assignee (sales users), next follow-up date and notes.
   - "Convert to business": creates the business from the lead (M1-2 form pre-filled).
4. Tests: feature gating in the API, trial override, lead creation from button replies, source tag capture, convert-to-business.
Commit: "feat(plans,leads): plan feature flags, trial handling, sales lead pipeline"
```

---

## After M1
- **Manual test:** create "Test Shop" → connect a second test number (partner-shared) → create templates → QR → opt-in from a phone → coupon → broadcast → Claim → /redeem → STOP. Then the real shops.
- **T9:** monthly results report per business (Starter promises a monthly report).
- **M2 (after Tech Provider approval):** Embedded Signup v4 + Coexistence ("Connect WhatsApp" button for owners).
