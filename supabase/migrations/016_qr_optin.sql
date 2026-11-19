-- ============================================================
-- 016_qr_optin.sql — QR standee opt-in channel attribution (T4)
--
-- A customer scans a QR code (counter/bill/bag/poster/Instagram) and
-- sends a wa.me-prefilled "OFFERS #<source>" message, instantly
-- opting in with a welcome reply + discount code. This is distinct
-- from T3's plain STOP/START/OFFERS keywords — it needs to track
-- WHICH physical/digital placement drove the opt-in, so the shop
-- owner can see what's actually working.
--
-- This migration:
--   1. contacts.opt_in_channel / contact_consent_events.channel —
--      free-text (counter/bill/bag/poster/instagram or a custom
--      slugified label), separate from opt_in_source ('qr' — the
--      *method*; channel is the *placement*).
--   2. consent_settings: six new nullable columns for the QR welcome
--      reply, the "already subscribed" reply (EN/TA each), and the
--      standee headline (EN/TA) — same "NULL means use the platform
--      default" convention as the existing STOP/START reply columns.
--   3. record_consent_event(...) gains an optional p_channel param.
--      Adding a parameter changes the function's signature, so the
--      old 5-arg version is dropped first — otherwise Postgres would
--      keep both as separate overloads and a 5-arg call could become
--      ambiguous once a 6-arg-with-defaults sibling exists.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. Channel attribution columns
-- ============================================================
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS opt_in_channel TEXT;

CREATE INDEX IF NOT EXISTS idx_contacts_user_channel
  ON contacts(user_id, opt_in_channel)
  WHERE opt_in_channel IS NOT NULL;

ALTER TABLE contact_consent_events
  ADD COLUMN IF NOT EXISTS channel TEXT;

-- ============================================================
-- 2. consent_settings — QR reply + standee text overrides
-- ============================================================
ALTER TABLE consent_settings
  ADD COLUMN IF NOT EXISTS qr_welcome_en TEXT,
  ADD COLUMN IF NOT EXISTS qr_welcome_ta TEXT,
  ADD COLUMN IF NOT EXISTS qr_already_subscribed_en TEXT,
  ADD COLUMN IF NOT EXISTS qr_already_subscribed_ta TEXT,
  ADD COLUMN IF NOT EXISTS standee_headline_en TEXT,
  ADD COLUMN IF NOT EXISTS standee_headline_ta TEXT;

-- ============================================================
-- 3. record_consent_event — add p_channel
-- ============================================================
DROP FUNCTION IF EXISTS record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION record_consent_event(
  p_contact_id UUID,
  p_event TEXT,
  p_source TEXT DEFAULT NULL,
  p_consent_text TEXT DEFAULT NULL,
  p_raw_message_id TEXT DEFAULT NULL,
  p_channel TEXT DEFAULT NULL
)
RETURNS contacts
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_contact contacts;
  v_new_status TEXT;
BEGIN
  IF p_event NOT IN ('opt_in', 'opt_out', 'reset') THEN
    RAISE EXCEPTION 'record_consent_event: invalid event "%"', p_event;
  END IF;

  v_new_status := CASE p_event
    WHEN 'opt_in' THEN 'yes'
    WHEN 'opt_out' THEN 'no'
    ELSE 'pending'
  END;

  UPDATE contacts
  SET
    opt_in_status = v_new_status,
    opt_in_at = CASE WHEN p_event = 'opt_in' THEN NOW() ELSE opt_in_at END,
    opt_out_at = CASE WHEN p_event = 'opt_out' THEN NOW() ELSE opt_out_at END,
    opt_in_source = COALESCE(p_source, opt_in_source),
    opt_in_channel = COALESCE(p_channel, opt_in_channel),
    consent_text = COALESCE(p_consent_text, consent_text),
    updated_at = NOW()
  WHERE id = p_contact_id
  RETURNING * INTO v_contact;

  -- RLS on the UPDATE above means a non-owner's call matches zero
  -- rows rather than erroring — surface that as an explicit failure
  -- so callers don't silently insert an orphaned audit event.
  IF v_contact.id IS NULL THEN
    RAISE EXCEPTION 'record_consent_event: contact % not found or not owned by caller', p_contact_id;
  END IF;

  INSERT INTO contact_consent_events (
    user_id, tenant_id, contact_id, event, source, consent_text, raw_message_id, channel
  ) VALUES (
    v_contact.user_id, v_contact.tenant_id, v_contact.id, p_event, p_source, p_consent_text, p_raw_message_id, p_channel
  );

  RETURN v_contact;
END;
$$;

REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;
