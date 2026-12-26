-- ============================================================
-- 049_business_lifecycle.sql — P0 admin/client management Part B:
-- business lifecycle (active/suspended/archived).
--
-- 'paused' (026) is renamed to 'suspended' and 'archived' is added —
-- same concept, clearer names, plus a true soft-delete state. 'trial'
-- keeps identical access to 'active' (enforced in app code via
-- assertBusinessActive, src/lib/business/access.ts) — this migration
-- only touches storage, not behavior.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

UPDATE businesses SET status = 'suspended' WHERE status = 'paused';

ALTER TABLE businesses DROP CONSTRAINT IF EXISTS businesses_status_check;
ALTER TABLE businesses ADD CONSTRAINT businesses_status_check
  CHECK (status IN ('trial', 'active', 'suspended', 'archived'));

ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT,
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS plan_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

COMMIT;
