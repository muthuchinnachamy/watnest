-- ============================================================
-- 013_contact_consent.sql — Opt-in consent model for contacts
--
-- Phase 0 pilot requirement: marketing broadcasts may only go to
-- contacts with opt_in_status = 'yes' (Meta policy + India DPDP Act).
-- Today `contacts` has no consent concept at all (see
-- 001_initial_schema.sql:36-46) — this migration adds it.
--
-- Two parts:
--
--   1. Consent columns on `contacts` — the current state. Every
--      existing row defaults to 'pending' (safe: pending contacts are
--      never eligible for marketing sends, enforced at the broadcast
--      send path, not here).
--
--   2. `contact_consent_events` — append-only audit trail. DPDP
--      requires being able to show *when* and *how* consent was
--      given/withdrawn; a single mutable status column can't answer
--      that after the fact. No UPDATE/DELETE policies are defined —
--      rows are immutable once written, same idiom as
--      `flow_run_events` (010_flows.sql) and `automation_logs`.
--
-- `tenant_id UUID` is added (nullable, unenforced) on both per the
-- project's forward-compatibility convention for the future
-- multi-tenant migration.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. Consent columns on contacts
-- ============================================================
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS opt_in_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS opt_in_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS opt_out_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS opt_in_source TEXT,
  ADD COLUMN IF NOT EXISTS consent_text TEXT,
  ADD COLUMN IF NOT EXISTS tenant_id UUID;

-- CHECK constraints can't use ADD COLUMN ... CHECK with IF NOT EXISTS
-- semantics, so add them separately, idempotently.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'contacts_opt_in_status_check' AND conrelid = 'contacts'::regclass
  ) THEN
    ALTER TABLE contacts
      ADD CONSTRAINT contacts_opt_in_status_check
      CHECK (opt_in_status IN ('pending', 'yes', 'no'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'contacts_opt_in_source_check' AND conrelid = 'contacts'::regclass
  ) THEN
    ALTER TABLE contacts
      ADD CONSTRAINT contacts_opt_in_source_check
      CHECK (
        opt_in_source IS NULL OR opt_in_source IN (
          'qr', 'link', 'keyword', 'broadcast_yes', 'import', 'manual', 'bill', 'referral'
        )
      );
  END IF;
END $$;

-- Broadcast audience queries filter by (user_id, opt_in_status) on
-- every send — this is the hot path the opt-in-only guard runs on.
CREATE INDEX IF NOT EXISTS idx_contacts_user_opt_in
  ON contacts(user_id, opt_in_status);

-- ============================================================
-- 2. contact_consent_events — append-only audit trail
-- ============================================================
CREATE TABLE IF NOT EXISTS contact_consent_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id UUID,
  -- SET NULL (not CASCADE) — a deleted contact must not erase the
  -- consent audit trail. Matches the pattern in migration 004.
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  event TEXT NOT NULL CHECK (event IN ('opt_in', 'opt_out', 'reset')),
  -- Same allowed-value set as contacts_opt_in_source_check above, so
  -- the audit log can never drift from what the live column accepts.
  -- 'qr' is reserved for the wa.me prefilled-text opt-in path
  -- ("OFFERS #<source>"); 'keyword' covers a plain STOP/START-style
  -- keyword match — both are self-service, from different entry
  -- points.
  source TEXT CHECK (
    source IS NULL OR source IN (
      'qr', 'link', 'keyword', 'broadcast_yes', 'import', 'manual', 'bill', 'referral'
    )
  ),
  consent_text TEXT,
  -- Meta message_id when the event was triggered by an inbound
  -- message (e.g. a "YES"/"STOP" reply). NULL for manual/UI-triggered
  -- events. No FK — messages.message_id isn't unique across numbers
  -- and this is a point-in-time record, not a live reference.
  raw_message_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contact_consent_events_contact
  ON contact_consent_events(contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_consent_events_user
  ON contact_consent_events(user_id);

ALTER TABLE contact_consent_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own consent events" ON contact_consent_events;
CREATE POLICY "Users view own consent events" ON contact_consent_events FOR SELECT
  USING (auth.uid() = user_id);

-- INSERT-only — no UPDATE/DELETE policy is defined for any role, so
-- authenticated users can append (via record_consent_event below,
-- which runs SECURITY INVOKER and therefore still honours this
-- policy) but can never edit or remove a past entry.
DROP POLICY IF EXISTS "Users append own consent events" ON contact_consent_events;
CREATE POLICY "Users append own consent events" ON contact_consent_events FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- ============================================================
-- 3. record_consent_event(...) — atomic status update + audit insert
--
-- SECURITY INVOKER (the default — listed explicitly for clarity):
--   - Called by an authenticated user: both the UPDATE on `contacts`
--     and the INSERT into `contact_consent_events` run under RLS, so
--     ownership is enforced for free by the existing
--     "Users can manage own contacts" policy and the INSERT policy
--     above. A caller can never touch another account's contact.
--   - Called by the service role (the webhook's STOP/START keyword
--     handling — src/lib/contacts/consent-webhook.ts): service_role
--     bypasses RLS entirely regardless of SECURITY INVOKER/DEFINER,
--     so this works unchanged for both callers.
--
-- Returns the updated contact row so callers avoid a second query.
-- ============================================================
CREATE OR REPLACE FUNCTION record_consent_event(
  p_contact_id UUID,
  p_event TEXT,
  p_source TEXT DEFAULT NULL,
  p_consent_text TEXT DEFAULT NULL,
  p_raw_message_id TEXT DEFAULT NULL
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
    user_id, tenant_id, contact_id, event, source, consent_text, raw_message_id
  ) VALUES (
    v_contact.user_id, v_contact.tenant_id, v_contact.id, p_event, p_source, p_consent_text, p_raw_message_id
  );

  RETURN v_contact;
END;
$$;

REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;
