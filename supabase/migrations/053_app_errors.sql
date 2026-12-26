-- ============================================================
-- 053_app_errors.sql — P0 admin/client management Part E item 3:
-- a table for errors admins (and, for actionable ones, owners)
-- should see in-app — send failures, template rejects, webhook
-- signature failures, sync failures — distinct from audit_log
-- (Part F), which records actions taken, not failures that happened.
--
-- business_id is nullable on purpose: some errors (a bad webhook
-- signature, a missing META_APP_SECRET) happen before any business
-- can be resolved at all.
--
-- RLS mirrors the is_platform_admin()/is_business_member() pattern
-- from migrations 024/023: a business's own members read their own
-- rows directly (used by the owner-facing banner/Settings tab);
-- platform-admin reads go through a service-role API route instead,
-- per migration 024's established "don't loosen RLS for the admin
-- UI's cross-business queries" convention — no admin SELECT policy
-- is added here.
--
-- Writes only ever happen through src/lib/errors/report.ts's
-- service-role client, so there is no INSERT policy for
-- anon/authenticated roles.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS app_errors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID REFERENCES businesses(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('api', 'worker', 'webhook', 'cron')),
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  context JSONB,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_app_errors_business_id ON app_errors(business_id);
CREATE INDEX IF NOT EXISTS idx_app_errors_occurred_at ON app_errors(occurred_at DESC);

ALTER TABLE app_errors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Business members can view their own app_errors" ON app_errors;
CREATE POLICY "Business members can view their own app_errors" ON app_errors
  FOR SELECT USING (business_id IS NOT NULL AND is_business_member(business_id));

COMMIT;
