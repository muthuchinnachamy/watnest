-- ============================================================
-- 029_coupon_validity.sql — M1-4 gap-close: coupon validity + offer
-- type on the persisted welcome coupon itself.
--
-- contact_coupons (migration 022) only ever stored a flat `amount`,
-- with no record of whether that was an amount_off or percent_off
-- value, and no expiry at all — the welcome coupon never expired.
-- This adds:
--
-- - type: the offer type the coupon was issued under (mirrors
--   consent_settings.welcome_offer_type at issuance time), read by
--   src/lib/business/offers.ts's formatOffer() wherever the coupon is
--   rendered (the WhatsApp reply, /redeem). Existing rows backfill to
--   'amount_off' — pre-M1-4 welcome coupons were unconditionally a
--   rupee amount, never a percentage.
-- - expires_at: issued_at (contact_coupons.created_at) + the
--   business's coupon_validity_days at issuance, computed in
--   application code (src/lib/contacts/qr-optin-webhook.ts), not here
--   — this migration only adds the column. NULL means "no expiry";
--   existing rows are left NULL rather than guessing a validity
--   period retroactively.
--
-- Idempotent — safe to re-run, including after a partial failure.
-- ============================================================

BEGIN;

ALTER TABLE contact_coupons
  ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'amount_off',
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'contact_coupons_type_check' AND conrelid = 'contact_coupons'::regclass
  ) THEN
    ALTER TABLE contact_coupons
      ADD CONSTRAINT contact_coupons_type_check
      CHECK (type IN ('amount_off', 'percent_off'));
  END IF;
END $$;

COMMIT;
