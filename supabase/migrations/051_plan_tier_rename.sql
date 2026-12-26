-- ============================================================
-- 051_plan_tier_rename.sql — P0 admin/client management Part D:
-- plan setup.
--
-- Renames businesses.plan's tiers (026) from starter/growth/pro to
-- broadcast/smart/business/pro, per src/lib/plans/features.ts:
--   starter -> smart
--   growth  -> business
--   pro     -> pro (unchanged)
--   NULL    -> business (shouldn't occur — plan is NOT NULL since
--              026 — but the existing-businesses default call was
--              explicitly 'business', so this is belt-and-suspenders)
--
-- 'broadcast' is a brand-new entry tier below all three previous
-- ones; no existing row maps to it.
--
-- Idempotent — safe to re-run (the UPDATEs are no-ops once applied;
-- old values no longer exist for the CHECK to reject).
-- ============================================================

BEGIN;

UPDATE businesses SET plan = 'smart' WHERE plan = 'starter';
UPDATE businesses SET plan = 'business' WHERE plan = 'growth';
UPDATE businesses SET plan = 'business' WHERE plan IS NULL;

ALTER TABLE businesses ALTER COLUMN plan SET DEFAULT 'business';

ALTER TABLE businesses DROP CONSTRAINT IF EXISTS businesses_plan_check;
ALTER TABLE businesses ADD CONSTRAINT businesses_plan_check
  CHECK (plan IN ('broadcast', 'smart', 'business', 'pro'));

COMMIT;
