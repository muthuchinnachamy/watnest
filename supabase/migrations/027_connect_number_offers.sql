-- ============================================================
-- 027_connect_number_offers.sql — M1-4: connect a shop number
-- (partner-shared WABA) + minimal per-business Offers settings.
--
-- 1. whatsapp_accounts gains name_status (display name approval,
--    distinct from the existing `status` which is the Cloud API
--    connection state) and health_checked_at, so Settings → WhatsApp
--    can cache the name_status/quality_rating/messaging_limit refresh
--    for an hour instead of hitting Meta on every page load. Both are
--    added to the same column-level GRANT/view as migration 023's
--    other non-secret columns — REVOKE+GRANT is re-run in full since
--    Postgres has no "GRANT ... ADD COLUMN" shortcut for an existing
--    column-level grant.
--
--    CREATE OR REPLACE VIEW can only APPEND columns, never reorder or
--    rename existing ones — a first attempt at this migration put
--    name_status/quality_rating out of migration 023's original
--    order and failed in Supabase with "cannot change name of view
--    column quality_rating to name_status". Fixed here: every column
--    migration 023 already exposed stays in its exact original
--    position; name_status and health_checked_at are appended at the
--    END of the select list instead. security_invoker and the
--    REVOKE/GRANT pair are unchanged from 023.
--
--    No app code selects these views positionally — both known
--    readers (src/app/(dashboard)/inbox/page.tsx and
--    src/app/api/business/whatsapp-accounts/route.ts) select by
--    explicit column name via the Supabase client, so the appended
--    columns are safe either way.
--
-- 2. consent_settings gains the minimal Offers form fields (M1-3's
--    full redemption flow is postponed — this is settings persistence
--    only). qr_tag is unique ACROSS businesses (a customer-facing
--    "OFFERS #<tag>" keyword must not collide between two shops), so
--    its uniqueness has to be a DB constraint, not an app-level check
--    alone — a partial unique index (WHERE qr_tag IS NOT NULL) so
--    leaving it unset never collides with another unset row.
--
-- Idempotent — every statement below is safe to re-run, including
-- after a prior attempt failed partway through (ADD COLUMN IF NOT
-- EXISTS, CREATE INDEX IF NOT EXISTS, guarded ADD CONSTRAINT, and
-- REVOKE/GRANT — re-granting or re-revoking an unchanged privilege is
-- a no-op, not an error). Wrapped in BEGIN/COMMIT so a failure
-- partway through this run rolls back atomically instead of leaving
-- a half-applied state for the next attempt to reconcile.
-- ============================================================

BEGIN;

-- ============================================================
-- 1. whatsapp_accounts — name_status + health cache timestamp
-- ============================================================
ALTER TABLE whatsapp_accounts
  ADD COLUMN IF NOT EXISTS name_status TEXT,
  ADD COLUMN IF NOT EXISTS health_checked_at TIMESTAMPTZ;

REVOKE SELECT ON whatsapp_accounts FROM authenticated;
GRANT SELECT (
  id, business_id, waba_id, phone_number_id, display_phone, display_name,
  token_source, onboarding_type, status, quality_rating, messaging_limit,
  is_default, created_at, updated_at, name_status, health_checked_at
) ON whatsapp_accounts TO authenticated;

-- Column order below MUST match migration 023's view exactly through
-- `updated_at` — only append after it. Never reorder/rename an
-- existing position; CREATE OR REPLACE VIEW rejects that.
CREATE OR REPLACE VIEW whatsapp_accounts_public
  WITH (security_invoker = true) AS
  SELECT
    id, business_id, waba_id, phone_number_id, display_phone, display_name,
    token_source, onboarding_type, status, quality_rating, messaging_limit,
    is_default, created_at, updated_at, name_status, health_checked_at
  FROM whatsapp_accounts;

GRANT SELECT ON whatsapp_accounts_public TO authenticated;

-- ============================================================
-- 2. consent_settings — minimal Offers form
-- ============================================================
ALTER TABLE consent_settings
  ADD COLUMN IF NOT EXISTS welcome_offer_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS welcome_offer_type TEXT,
  ADD COLUMN IF NOT EXISTS welcome_offer_value INTEGER,
  ADD COLUMN IF NOT EXISTS coupon_prefix TEXT,
  ADD COLUMN IF NOT EXISTS coupon_validity_days INTEGER,
  ADD COLUMN IF NOT EXISTS qr_tag TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'consent_settings_welcome_offer_type_check' AND conrelid = 'consent_settings'::regclass
  ) THEN
    ALTER TABLE consent_settings
      ADD CONSTRAINT consent_settings_welcome_offer_type_check
      CHECK (welcome_offer_type IS NULL OR welcome_offer_type IN ('amount_off', 'percent_off'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'consent_settings_coupon_prefix_check' AND conrelid = 'consent_settings'::regclass
  ) THEN
    ALTER TABLE consent_settings
      ADD CONSTRAINT consent_settings_coupon_prefix_check
      CHECK (coupon_prefix IS NULL OR coupon_prefix ~ '^[A-Z0-9]{1,8}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'consent_settings_qr_tag_check' AND conrelid = 'consent_settings'::regclass
  ) THEN
    ALTER TABLE consent_settings
      ADD CONSTRAINT consent_settings_qr_tag_check
      CHECK (qr_tag IS NULL OR qr_tag ~ '^[a-z0-9]{3,20}$');
  END IF;
END $$;

-- qr_tag is a customer-facing keyword ("OFFERS #<tag>") shared across
-- the whole platform's WhatsApp number space conceptually — enforce
-- global uniqueness here rather than trusting the app layer alone.
CREATE UNIQUE INDEX IF NOT EXISTS idx_consent_settings_qr_tag
  ON consent_settings(qr_tag) WHERE qr_tag IS NOT NULL;

COMMIT;
