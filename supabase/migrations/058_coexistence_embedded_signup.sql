-- ============================================================
-- 058_coexistence_embedded_signup.sql — Coexistence + in-app
-- Embedded Signup v4 (STATUS.md open item 3,
-- docs/Phase0/COEXISTENCE_EMBEDDED_SIGNUP.md).
--
-- Deliberately does NOT add a `whatsapp_accounts.connection_type` or
-- `business_token_enc` or `pin_enc` column — see the spec's
-- "Corrections" section. `onboarding_type` (migration 023) already
-- pre-declares 'embedded'/'coexistence' in its CHECK; the exchanged
-- business token reuses `access_token_encrypted` (token_source
-- 'business'); the registration PIN reuses `register_pin_encrypted`.
--
-- link_status is deliberately separate from `status`: `status` stays
-- Meta's raw, uncontrolled phone-health string (compared via
-- isConnectedStatus()); link_status is our own "is this number still
-- linked to us" fact, written only by the account_update webhook
-- handler (PARTNER_REMOVED/ACCOUNT_OFFBOARDED -> 'disconnected',
-- ACCOUNT_RECONNECTED -> 'linked').
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

ALTER TABLE whatsapp_accounts
  ADD COLUMN IF NOT EXISTS link_status TEXT NOT NULL DEFAULT 'linked'
    CHECK (link_status IN ('linked', 'disconnected')),
  ADD COLUMN IF NOT EXISTS disconnected_reason TEXT,
  ADD COLUMN IF NOT EXISTS disconnected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS connected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS history_sync_status TEXT NOT NULL DEFAULT 'not_started'
    CHECK (history_sync_status IN ('not_started', 'requested', 'in_progress', 'done', 'error')),
  ADD COLUMN IF NOT EXISTS contacts_sync_status TEXT NOT NULL DEFAULT 'not_started'
    CHECK (contacts_sync_status IN ('not_started', 'requested', 'done', 'error'));

-- Column-level grant (migration 023's convention: RLS alone doesn't
-- hide columns on this table) — the new columns are safe for an
-- owner to read (no secrets), unlike access_token_encrypted.
REVOKE SELECT ON whatsapp_accounts FROM authenticated;
GRANT SELECT (
  id, business_id, waba_id, phone_number_id, display_phone, display_name,
  token_source, onboarding_type, status, quality_rating, messaging_limit,
  is_default, created_at, updated_at, name_status, health_checked_at,
  last_webhook_at, link_status, disconnected_reason, disconnected_at,
  connected_at, history_sync_status, contacts_sync_status
) ON whatsapp_accounts TO authenticated;

DROP VIEW IF EXISTS whatsapp_accounts_public;
CREATE VIEW whatsapp_accounts_public
  WITH (security_invoker = true) AS
  SELECT
    id, business_id, waba_id, phone_number_id, display_phone, display_name,
    token_source, onboarding_type, status, quality_rating, messaging_limit,
    is_default, created_at, updated_at, name_status, health_checked_at,
    last_webhook_at, link_status, disconnected_reason, disconnected_at,
    connected_at, history_sync_status, contacts_sync_status
  FROM whatsapp_accounts;

GRANT SELECT ON whatsapp_accounts_public TO authenticated;

-- ============================================================
-- businesses.mode — Full (default) vs Broadcast-only. A coexistence
-- business defaults to Full; the "Finish setup"/embedded-signup
-- route suggests 'broadcast_only' for a fresh coexistence connect,
-- but never overrides a mode the owner/admin already chose.
-- ============================================================
ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'full'
    CHECK (mode IN ('full', 'broadcast_only'));

-- ============================================================
-- messages.source — distinguishes a phone-app echo or a synced
-- history message from a normal API-sent/received one. Existing
-- rows backfill to 'api' via the column default.
-- ============================================================
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'api'
    CHECK (source IN ('api', 'automation', 'phone_app', 'history'));

-- ============================================================
-- insert_synced_message — the only write path for a Coexistence
-- phone-app echo or a synced history message. Deliberately NOT a
-- widening of insert_inbound_message() (migration 014), which is
-- intentionally hard-coded to sender_type='customer'/status='delivered'
-- ("not a generic messages-upsert" — see its own comment): an echo's
-- sender is the owner ('agent'), and history is mixed-direction with
-- an original timestamp and caller-supplied status, neither of which
-- insert_inbound_message's fixed shape can express.
--
-- Same dedup mechanism as insert_inbound_message: relies on the
-- existing global partial-unique index on messages.message_id
-- (migration 014's idx_messages_message_id_unique) — no new index.
-- ============================================================
CREATE OR REPLACE FUNCTION insert_synced_message(
  p_conversation_id UUID,
  p_business_id UUID,
  p_sender_type TEXT,
  p_content_type TEXT,
  p_content_text TEXT,
  p_media_url TEXT,
  p_message_id TEXT,
  p_status TEXT,
  p_created_at TIMESTAMPTZ,
  p_source TEXT
)
RETURNS messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row messages;
BEGIN
  INSERT INTO messages (
    conversation_id, business_id, sender_type, content_type, content_text,
    media_url, message_id, status, created_at, source
  ) VALUES (
    p_conversation_id, p_business_id, p_sender_type, p_content_type, p_content_text,
    p_media_url, p_message_id, p_status, p_created_at, p_source
  )
  ON CONFLICT (message_id) WHERE message_id IS NOT NULL DO NOTHING
  RETURNING * INTO v_row;

  -- v_row stays NULL (every field) when the ON CONFLICT branch fired
  -- (zero rows affected) — callers check `data?.id` to tell a fresh
  -- insert from a duplicate, same convention as insert_inbound_message.
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION insert_synced_message(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION insert_synced_message(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT) FROM anon;
REVOKE ALL ON FUNCTION insert_synced_message(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION insert_synced_message(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT) TO service_role;

-- ============================================================
-- broadcast_recipients — 'blocked_payment' (Part F point 2): Meta's
-- 131042 "Business Eligibility Payment Issue" is a billing problem,
-- not a retryable send failure or a bad number — a distinct terminal
-- status so the owner's broadcast report tells them to fix billing
-- in Business Manager instead of "failed, try again".
-- ============================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'broadcast_recipients_status_check' AND conrelid = 'broadcast_recipients'::regclass
  ) THEN
    ALTER TABLE broadcast_recipients DROP CONSTRAINT broadcast_recipients_status_check;
  END IF;
END $$;

ALTER TABLE broadcast_recipients
  ADD CONSTRAINT broadcast_recipients_status_check
  CHECK (status IN (
    'pending', 'queued', 'sending', 'sent', 'delivered', 'read', 'replied',
    'failed', 'skipped_no_consent', 'cancelled', 'blocked_payment'
  ));

COMMIT;
