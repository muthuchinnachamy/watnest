-- ============================================================
-- 022_qr_coupons.sql — shop-tag coupon persistence + business-level
-- coupon amount (fixes the keyword-routing gaps: hardcoded "₹50" in
-- the QR welcome reply, and the welcome code being regenerated on
-- every scan instead of persisted).
--
-- - consent_settings.coupon_amount: per-account discount amount,
--   substituted into qr_welcome_en/ta's {amount} placeholder instead
--   of a hardcoded value.
-- - contact_coupons: one coupon per contact (not per QR source — a
--   shop has one pilot-phase discount, however many standees/sources
--   a contact scans). Lets a rescan show the SAME code instead of
--   minting a new one.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE consent_settings
  ADD COLUMN IF NOT EXISTS coupon_amount INTEGER NOT NULL DEFAULT 50;

CREATE TABLE IF NOT EXISTS contact_coupons (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id UUID,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  code TEXT NOT NULL,
  amount INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contact_id)
);

CREATE INDEX IF NOT EXISTS idx_contact_coupons_user ON contact_coupons(user_id);

ALTER TABLE contact_coupons ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own contact coupons" ON contact_coupons;
CREATE POLICY "Users can manage own contact coupons" ON contact_coupons
  FOR ALL USING (auth.uid() = user_id);
