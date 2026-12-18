-- ============================================================
-- 044_coupon_expiry_marker.sql — audit item: a "coupon expiry" cron
-- job needs idempotent state to act on.
--
-- contact_coupons.expires_at (migration 029) is already checked
-- live at read time (isCouponExpired, src/lib/contacts/contact-coupons.ts)
-- — that's unaffected by this migration. What's missing is a durable
-- marker for which expired, unredeemed coupons the expiry sweep has
-- already seen, so a scheduled run (src/app/api/cron/coupon-expiry)
-- can be idempotent: "WHERE expires_at < now() AND expired_marked_at
-- IS NULL" means running it twice in the same minute (or being
-- retried after a timeout) never double-counts or double-notifies
-- the same coupon. NULL for every row until the sweep first touches
-- it.
--
-- Idempotent — safe to re-run, including after a partial failure.
-- ============================================================

ALTER TABLE contact_coupons
  ADD COLUMN IF NOT EXISTS expired_marked_at TIMESTAMPTZ;
