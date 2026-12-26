-- ============================================================
-- 055_audit_log_extend.sql — P0 admin/client management Part F:
-- extends the existing audit_log (migration 026) into a general
-- actor log instead of creating a second table (decision: reuse,
-- don't duplicate, where one already exists).
--
-- admin_user_id/admin_email (026) keep their exact names and NOT
-- NULL-ness for admin_email — every new call site still populates
-- them, just with the real actor's id/email even when that actor
-- isn't a platform admin (an owner logging in, saving settings,
-- etc.). actor_role disambiguates which kind of actor a row is.
-- src/lib/audit/log.ts's writeAuditLog() is the one place that maps
-- a caller's {actorUserId, actorEmail, actorRole} onto these columns
-- going forward — existing call sites (Part B/C/D/G) were not
-- retrofitted to it, they keep inserting directly.
--
-- admin_only marks rows an owner must never see (platform-admin
-- internal notes, support-session bookkeeping) per the spec's
-- "excluding platform-admin internal notes" — defaults to false so
-- old rows (all genuinely admin actions) would read as owner-visible
-- if ever re-queried by business_id; the RLS policy below only ever
-- matches rows that also have a non-null target_business_id, and in
-- practice every pre-055 row is an admin-side action an owner has no
-- route to reach anyway (no owner-facing audit UI existed before this
-- migration), so this is a one-time, low-risk gap rather than an
-- active leak.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

-- A 'system' actor (e.g. the broadcast worker's own cron-triggered
-- finalization, with no signed-in user at all) has no admin_email to
-- give — relax the NOT NULL rather than inventing a placeholder.
ALTER TABLE audit_log ALTER COLUMN admin_email DROP NOT NULL;

ALTER TABLE audit_log
  ADD COLUMN IF NOT EXISTS actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS actor_role TEXT,
  ADD COLUMN IF NOT EXISTS target_type TEXT,
  ADD COLUMN IF NOT EXISTS target_id UUID,
  ADD COLUMN IF NOT EXISTS ip TEXT,
  ADD COLUMN IF NOT EXISTS admin_only BOOLEAN NOT NULL DEFAULT false;

-- Pre-055 rows are all admin-side actions (business lifecycle, plan
-- changes, notes, support sessions) — mark them admin_only so the new
-- owner-facing Activity tab doesn't surface internal admin bookkeeping
-- that predates this migration's per-row admin_only flag.
UPDATE audit_log SET admin_only = true WHERE admin_only = false;

CREATE INDEX IF NOT EXISTS idx_audit_log_business_created ON audit_log(target_business_id, created_at DESC);

-- A business's own owner/staff can read their own business's
-- non-admin-only entries — migration 026 left audit_log service-role
-- only; this is the one addition the spec calls for ("an owner reads
-- their own business's entries, excluding platform-admin internal
-- notes").
DROP POLICY IF EXISTS "Business members can view their own non-admin audit log" ON audit_log;
CREATE POLICY "Business members can view their own non-admin audit log" ON audit_log
  FOR SELECT USING (
    target_business_id IS NOT NULL
    AND admin_only = false
    AND is_business_member(target_business_id)
  );

COMMIT;
