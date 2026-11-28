-- ============================================================
-- 028_offers_single_source_of_truth.sql — M1-4 follow-up: make the
-- live coupon flow read exactly what the Offers form (migration 027)
-- writes.
--
-- Audit (see the accompanying report): the QR standee opt-in flow
-- (src/lib/contacts/qr-optin-webhook.ts via
-- src/lib/contacts/consent-settings.ts's resolveConsentSettings) read
-- consent_settings.coupon_amount (migration 022) for the welcome
-- coupon's rupee value, and had NO concept at all of a coupon prefix,
-- a validity period, or an enabled/disabled toggle — the welcome
-- coupon was unconditionally on, with a hardcoded "WELCOME-" prefix
-- baked into the reply template text, not a column. The Offers form
-- (027) instead wrote welcome_offer_enabled/welcome_offer_type/
-- welcome_offer_value/coupon_prefix, which nothing read yet — two
-- disconnected sources of truth. There was also no prior single
-- "the shop's QR tag" value anywhere (qr-optin-panel.tsx's source
-- picker is unsaved per-render UI state, not a persisted column), so
-- there is nothing to backfill qr_tag FROM — it stays NULL until an
-- owner explicitly sets it via the Offers form; this migration does
-- not invent a value for it.
--
-- This migration backfills welcome_offer_value/welcome_offer_type/
-- welcome_offer_enabled from the old coupon_amount for every account
-- that hasn't explicitly used the new Offers form yet (welcome_offer_value
-- IS NULL), so existing pilot behavior (coupon always on, amount from
-- coupon_amount) continues unchanged the moment the app code switches
-- to reading the new columns. coupon_amount itself is left in place
-- (per instructions, not dropped) — it is simply no longer read by
-- application code after this ships.
--
-- MUST be applied before (or together with) the app code change that
-- stops reading coupon_amount — src/lib/contacts/consent-settings.ts's
-- resolveConsentSettings now defaults welcome_offer_enabled to FALSE
-- for an existing-but-unconfigured row (027's column default), which
-- would otherwise silently turn off every pilot shop's welcome coupon
-- until this backfill runs.
--
-- Idempotent — the WHERE welcome_offer_value IS NULL guard means a
-- second run is a no-op (every row it could touch was already fixed
-- up by the first run); safe to re-run after a partial failure.
-- ============================================================

BEGIN;

UPDATE consent_settings
SET
  welcome_offer_enabled = TRUE,
  welcome_offer_type = 'amount_off',
  welcome_offer_value = coupon_amount
WHERE welcome_offer_value IS NULL;

COMMIT;
