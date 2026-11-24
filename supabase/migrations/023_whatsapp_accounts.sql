-- ============================================================
-- 023_whatsapp_accounts.sql — Phase 1: multi-business WhatsApp
-- accounts.
--
-- Introduces `businesses` + `business_users` (a business can have
-- multiple member users) and `whatsapp_accounts` (a business can own
-- multiple WhatsApp numbers). From here on, every send path resolves
-- credentials through src/lib/whatsapp/account-resolver.ts's
-- getWhatsAppClient() — never a single global `whatsapp_config` row.
--
-- Scope boundary: contacts/conversations/broadcasts/automations/flows
-- stay user_id-scoped exactly as before. This migration does not
-- touch their RLS or add business_id to them — that is the separate,
-- much larger tenant migration tracked in
-- docs/wacrm-readiness-audit.md's Phase 1 sizing.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- BUSINESSES
-- ============================================================
CREATE TABLE IF NOT EXISTS businesses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- BUSINESS_USERS (join: a business can have multiple member users)
-- ============================================================
CREATE TABLE IF NOT EXISTS business_users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'admin', 'member')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_business_users_business ON business_users(business_id);
CREATE INDEX IF NOT EXISTS idx_business_users_user ON business_users(user_id);

ALTER TABLE business_users ENABLE ROW LEVEL SECURITY;

-- Membership check as a SECURITY DEFINER function, not an inline
-- EXISTS-subquery-on-business_users — a policy on business_users that
-- queries business_users directly recurses into itself (Postgres
-- raises "infinite recursion detected in policy for relation
-- business_users"). Running the lookup as the function owner bypasses
-- RLS for just this internal check, breaking the cycle. This is the
-- standard pattern for a "membership in a table whose own policy
-- needs that membership" — every other EXISTS-subquery policy in this
-- codebase (contact_tags -> contacts, messages -> conversations, etc.)
-- is safe because it queries a DIFFERENT table than the one the
-- policy is on; business_users is the first to self-reference.
CREATE OR REPLACE FUNCTION is_business_member(p_business_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM business_users
    WHERE business_id = p_business_id AND user_id = auth.uid()
  );
$$;

-- businesses: a member can see any business they belong to.
DROP POLICY IF EXISTS "Members can view their businesses" ON businesses;
CREATE POLICY "Members can view their businesses" ON businesses
  FOR SELECT USING (is_business_member(businesses.id));
-- No INSERT/UPDATE/DELETE policy for `authenticated` — service role only.

-- business_users: a member can see their own row, or any row in a
-- business they already belong to (lets a member see their team roster).
DROP POLICY IF EXISTS "Members can view their business roster" ON business_users;
CREATE POLICY "Members can view their business roster" ON business_users
  FOR SELECT USING (
    user_id = auth.uid()
    OR is_business_member(business_users.business_id)
  );
-- No INSERT/UPDATE/DELETE policy for `authenticated` — service role only.

-- ============================================================
-- WHATSAPP_ACCOUNTS (a business can own multiple WhatsApp numbers)
-- ============================================================
CREATE TABLE IF NOT EXISTS whatsapp_accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  waba_id TEXT,
  phone_number_id TEXT NOT NULL UNIQUE,
  display_phone TEXT,
  display_name TEXT,
  token_source TEXT NOT NULL CHECK (token_source IN ('platform_system_user', 'business')),
  -- Only populated when token_source='business'. Encrypted with the
  -- same ENCRYPTION_KEY helper as whatsapp_config.access_token
  -- (src/lib/whatsapp/encryption.ts) — never store plaintext.
  access_token_encrypted TEXT,
  register_pin_encrypted TEXT,
  onboarding_type TEXT NOT NULL CHECK (onboarding_type IN ('manual', 'partner_shared', 'embedded', 'coexistence')),
  status TEXT NOT NULL DEFAULT 'disconnected',
  quality_rating TEXT,
  messaging_limit TEXT,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_accounts_business ON whatsapp_accounts(business_id);

-- At most one default account per business — getWhatsAppClient({businessId})
-- relies on this to safely assume a single row.
CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_accounts_one_default
  ON whatsapp_accounts(business_id) WHERE is_default;

ALTER TABLE whatsapp_accounts ENABLE ROW LEVEL SECURITY;

-- Row-level: members of the business can SELECT. No INSERT/UPDATE/
-- DELETE policy for `authenticated` — writes go through the service
-- role only (src/lib/whatsapp/account-resolver.ts and onboarding
-- scripts), never a user-facing API route.
DROP POLICY IF EXISTS "Business members can view whatsapp_accounts" ON whatsapp_accounts;
CREATE POLICY "Business members can view whatsapp_accounts" ON whatsapp_accounts
  FOR SELECT USING (is_business_member(whatsapp_accounts.business_id));

-- Column-level: RLS only filters ROWS, not columns — a member's
-- SELECT * against this base table would still return the token
-- columns unless explicitly revoked. This is the real secrecy
-- boundary; the view below is just the ergonomic, safe way to query
-- the rest of the row.
--
-- A column-level REVOKE alone does NOT work here: Supabase grants
-- `authenticated` blanket table-level SELECT on every public table by
-- default, and a table-level grant covers all columns regardless of
-- any narrower column-level REVOKE (verified live — the column
-- REVOKE alone left the token columns readable). The working pattern
-- is REVOKE the whole-table grant, then GRANT SELECT back on only the
-- safe columns.
REVOKE SELECT ON whatsapp_accounts FROM authenticated;
GRANT SELECT (
  id, business_id, waba_id, phone_number_id, display_phone, display_name,
  token_source, onboarding_type, status, quality_rating, messaging_limit,
  is_default, created_at, updated_at
) ON whatsapp_accounts TO authenticated;

-- security_invoker=true (PG15+) makes this view enforce the CALLER's
-- RLS, not the view-creator's — without it, the view would silently
-- bypass whatsapp_accounts' own row filtering.
CREATE OR REPLACE VIEW whatsapp_accounts_public
  WITH (security_invoker = true) AS
  SELECT
    id, business_id, waba_id, phone_number_id, display_phone, display_name,
    token_source, onboarding_type, status, quality_rating, messaging_limit,
    is_default, created_at, updated_at
  FROM whatsapp_accounts;

GRANT SELECT ON whatsapp_accounts_public TO authenticated;

-- ============================================================
-- WEBHOOK_EVENTS — "never drop silently" when phone_number_id can't
-- be routed to any whatsapp_accounts row.
-- ============================================================
ALTER TABLE webhook_events
  ADD COLUMN IF NOT EXISTS status TEXT,
  ADD COLUMN IF NOT EXISTS raw_payload JSONB;

-- ============================================================
-- APP_MEDIA — a Meta media id is tied to the specific phone number it
-- was uploaded through, so the demo-video cache must be keyed by
-- phone_number_id, not just user_id, once a business can have more
-- than one number.
-- ============================================================
ALTER TABLE app_media ADD COLUMN IF NOT EXISTS phone_number_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_media_phone_key
  ON app_media(phone_number_id, key) WHERE phone_number_id IS NOT NULL;

-- ============================================================
-- MESSAGE_TEMPLATES — templates are approved per-WABA in Meta (every
-- phone number under one WABA shares the same template catalog), so
-- this is the right scoping key, not phone_number_id.
-- ============================================================
ALTER TABLE message_templates ADD COLUMN IF NOT EXISTS waba_id TEXT;

-- ============================================================
-- SEED — one business/owner/default-account per existing
-- whatsapp_config row (today: one pilot row). Skipped per-user if
-- already migrated, so re-running this migration is a no-op the
-- second time. token_source is deliberately 'platform_system_user'
-- here, NOT a copy of whatsapp_config's encrypted token — see the
-- migration's accompanying operational note: the real send-path token
-- for this seeded account comes from the WHATSAPP_SYSTEM_TOKEN env
-- var after this migration, not from whatsapp_config.access_token.
-- ============================================================
DO $$
DECLARE
  wc RECORD;
  biz_id UUID;
BEGIN
  FOR wc IN SELECT * FROM whatsapp_config LOOP
    IF EXISTS (SELECT 1 FROM business_users WHERE user_id = wc.user_id) THEN
      CONTINUE;
    END IF;

    INSERT INTO businesses (name)
      VALUES (COALESCE(NULLIF(wc.business_name, ''), 'Watnest Demo'))
      RETURNING id INTO biz_id;

    INSERT INTO business_users (business_id, user_id, role)
      VALUES (biz_id, wc.user_id, 'owner');

    INSERT INTO whatsapp_accounts (
      business_id, waba_id, phone_number_id, display_name,
      token_source, onboarding_type, status, is_default
    ) VALUES (
      biz_id, wc.waba_id, wc.phone_number_id, wc.business_name,
      'platform_system_user', 'manual', wc.status, TRUE
    )
    ON CONFLICT (phone_number_id) DO NOTHING;
  END LOOP;
END $$;
