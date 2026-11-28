-- ============================================================
-- 030_coupon_redemption.sql — M1-4 gap-close, part 2:
--
-- 1. /redeem gains "Mark redeemed" for the welcome coupon
--    (contact_coupons), mirroring button_responses' redeemed_at/
--    redeemed_by (migration 020) exactly — redeemed_by references
--    profiles(id), not auth.users(id), same convention.
--
-- 2. contact_coupons moves from "one row per contact, overwritten on
--    every rescan" to "one row per issued code, history kept" — an
--    expired coupon's rescan now INSERTs a new row instead of
--    UPDATEing the old one in place (src/lib/contacts/qr-optin-webhook.ts),
--    so the expired coupon stays visible in /redeem's history instead
--    of being silently replaced. This requires dropping migration
--    022's UNIQUE (contact_id) constraint, which assumed exactly one
--    row per contact ever — the "current" coupon for a contact is now
--    whichever row has the latest created_at, not "the only row".
--
-- Idempotent — safe to re-run, including after a partial failure.
-- ============================================================

BEGIN;

ALTER TABLE contact_coupons
  DROP CONSTRAINT IF EXISTS contact_coupons_contact_id_key;

ALTER TABLE contact_coupons
  ADD COLUMN IF NOT EXISTS redeemed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS redeemed_by UUID REFERENCES profiles(id) ON DELETE SET NULL;

-- Supports "latest row per contact" lookups (getOrCreateCoupon) now
-- that contact_id is no longer unique.
CREATE INDEX IF NOT EXISTS idx_contact_coupons_contact_created
  ON contact_coupons(contact_id, created_at DESC);

COMMIT;
