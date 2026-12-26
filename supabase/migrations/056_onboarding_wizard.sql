-- ============================================================
-- 056_onboarding_wizard.sql — P0 admin/client management Part H:
-- fields the "New client" wizard collects, plus manual overrides for
-- onboarding-checklist items an admin ticks by hand (e.g. "payment
-- method added in Meta" — nothing in this app can observe that).
--
-- `type`'s CHECK is widened, never narrowed or remapped — existing
-- rows keep their value, the wizard just offers Part H's industry
-- list going forward (migrations never edit old data).
--
-- connection_type records the admin's intent at onboarding time,
-- before any WhatsApp account exists — distinct from
-- whatsapp_accounts.onboarding_type (023), which only exists once a
-- number is actually connected and already has its own, differently
-- shaped enum.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

ALTER TABLE businesses DROP CONSTRAINT IF EXISTS businesses_type_check;
ALTER TABLE businesses ADD CONSTRAINT businesses_type_check
  CHECK (type IN ('dress', 'grocery', 'restaurant', 'builder', 'other',
                   'dress_shop', 'real_estate', 'restaurant_catering', 'digital_marketing_agency'));

ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS language TEXT CHECK (language IN ('ta', 'en', 'both')),
  ADD COLUMN IF NOT EXISTS billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'yearly')),
  ADD COLUMN IF NOT EXISTS setup_fee_paid BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS setup_fee_reference TEXT,
  ADD COLUMN IF NOT EXISTS connection_type TEXT CHECK (connection_type IN ('coexistence', 'api_only')),
  ADD COLUMN IF NOT EXISTS qr_downloaded_at TIMESTAMPTZ;

-- Per-(business,user) "has this owner seen the first-login welcome
-- screen" flag — scoped to the membership row since it's about one
-- person's first login into one business, not the business itself.
ALTER TABLE business_users
  ADD COLUMN IF NOT EXISTS welcome_seen_at TIMESTAMPTZ;

-- Manual ticks for checklist items this app has no signal for
-- (payment method added in Meta) or where the admin wants to
-- override an auto-computed one, each with an optional note.
-- Service-role only, like audit_log/support_sessions — reads for the
-- owner's own dashboard go through /api/business/checklist, which
-- already uses the service-role client (checklist.ts).
CREATE TABLE IF NOT EXISTS business_checklist_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  done BOOLEAN NOT NULL,
  note TEXT,
  set_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  set_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, item_key)
);

ALTER TABLE business_checklist_overrides ENABLE ROW LEVEL SECURITY;
-- No policies for `authenticated` — service role only.

COMMIT;
