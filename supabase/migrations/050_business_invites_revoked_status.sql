-- ============================================================
-- 050_business_invites_revoked_status.sql — P0 admin/client
-- management Part C: team management.
--
-- Adds 'revoked' to business_invites.status so revoking a pending
-- invite (DELETE /api/business/staff/[userId] on a not-yet-accepted
-- member) has somewhere to record that, distinct from 'pending' and
-- 'accepted' (026).
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

ALTER TABLE business_invites DROP CONSTRAINT IF EXISTS business_invites_status_check;
ALTER TABLE business_invites ADD CONSTRAINT business_invites_status_check
  CHECK (status IN ('pending', 'accepted', 'revoked'));

COMMIT;
