-- ============================================================
-- 032_reports.sql — T9: monthly (and weekly) results report per
-- business.
--
-- businesses.owner_phone: E.164 number the results_summary_v1
-- WhatsApp summary is sent to. Nothing in the schema before this
-- (businesses/business_users/profiles) stores the owner's personal
-- phone — profiles only has email/full_name, business_invites.phone
-- is invite-time only and not persisted post-acceptance. For the
-- Phase 0 pilot this is set once by a platform admin (see
-- /api/admin/businesses/[id] PATCH); a self-serve Settings field is
-- future work.
--
-- report_runs: dedupe table so the monthly/weekly cron (see
-- src/app/api/reports/cron/route.ts) never sends the same
-- business+period summary twice, even if the cron fires more than
-- once for the same run. The UNIQUE constraint is the idempotency
-- guard — a row is inserted (status='pending') before any WhatsApp
-- send is attempted, same "claim first" shape as
-- automation_pending_executions.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS owner_phone TEXT;

CREATE TABLE IF NOT EXISTS report_runs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  period_type TEXT NOT NULL CHECK (period_type IN ('monthly', 'weekly')),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  reason TEXT,
  whatsapp_message_id TEXT,
  tenant_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, period_type, period_start)
);

CREATE INDEX IF NOT EXISTS idx_report_runs_business ON report_runs(business_id);

ALTER TABLE report_runs ENABLE ROW LEVEL SECURITY;
-- No policies for `authenticated` — same convention as audit_log /
-- business_invites: written and read only through the service-role
-- client in the cron route and the admin manual-send route, which do
-- their own access checks.

COMMIT;
