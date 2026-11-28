# M1-4: Connect a shop number (partner-shared WABA) + minimal Offers form

Do not commit or push. Keep the report short.

## Context
Until homebutton.tech is approved as a Tech Provider, each shop creates its own Meta business portfolio + WhatsApp account, adds a new SIM number, and shares the WhatsApp account with homebutton.tech as a partner (full control). We assign that WABA to our system user, so WHATSAPP_SYSTEM_TOKEN can access it. Option 2 roles (owner/staff, platform admin) are already in place.

## 1. Business settings → WhatsApp → "Connect number (manual)" (owner + platform admin only)
Inputs: waba_id and phone_number_id. Show each step's result live in the UI:
a. Validate: GET /{phone_number_id}?fields=display_phone_number,verified_name,name_status,quality_rating,status,code_verification_status
   using the platform token. On a permission error (code 100/200/10), show:
   "Share this WhatsApp account with homebutton.tech as a partner (Full control) and assign it to our system user, then retry."
b. If status is not CONNECTED: POST /{phone_number_id}/register {messaging_product:'whatsapp', pin:<random 6 digits>}; store the pin encrypted (existing ENCRYPTION_KEY helper).
c. POST /{waba_id}/subscribed_apps.
d. Upsert the whatsapp_accounts row: business_id, waba_id, phone_number_id, display_phone, display_name,
   token_source 'platform_system_user', onboarding_type 'partner_shared', status, quality_rating, is_default true.
   Reject a phone_number_id that is already linked to a different business.
e. Idempotent: re-running on an already-connected number skips register and just refreshes the fields.

## 2. Templates per business
- Refactor scripts/create-templates.ts into a shared lib (keep the CLI working, with --business <id>).
- Settings → Templates: a "Create standard templates" button runs it for this business's waba_id
  (offer_image_v2, offer_image_ta_v2, new_arrivals_v2, site_visit_v2), using a sample image uploaded in the form or the default asset.
  Skip templates that already exist. Then "Sync templates". The template list and statuses are per business.

## 3. Number health on the WhatsApp settings page
Show name_status (display name approval), quality rating and messaging limit (whatsapp_business_manager_messaging_limit),
refreshed on page load with a 1-hour cache.

## 4. Minimal Offers form (M1-3 is postponed; build only this)
Business settings → Offers (owner + platform admin):
- welcome offer on/off
- type (amount_off / percent_off) and value
- coupon prefix (A–Z0–9, max 8)
- validity in days
- QR tag (lowercase a–z0–9, 3–20 chars, unique across all businesses)
Save into the existing per-business settings that the coupon flow already reads (consent_settings or equivalent).
Below the form, show the QR link https://wa.me/<display_phone digits>?text=OFFERS%20%23<tag> with a Copy button.

## 5. Tests (mocked Graph API)
- happy path
- permission error message
- register skipped when already connected
- a phone_number_id linked to another business is rejected
- idempotent re-run
- offer form validation and QR tag uniqueness
- staff cannot open the Connect or Offers pages

## 6. Report
Migration number (if any), files changed (one line each), and the exact manual test steps for a real shop.

---

## Manual steps at the shop (before using "Connect number", in the shop owner's Meta login)
1. business.facebook.com → create a business portfolio for the shop
2. WhatsApp Manager → create a WhatsApp account → add the new SIM number → OTP → display name = shop name
3. Billing & payments → add the owner's card
4. Settings → Partners → add homebutton.tech's Business ID → share the WhatsApp account with Full control
5. In the homebutton.tech portfolio → System users → assign that WhatsApp account to our system user
6. In WACRM → Connect number: enter the waba_id + phone_number_id (WhatsApp Manager → Phone numbers)
