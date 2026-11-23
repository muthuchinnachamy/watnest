-- ============================================================
-- 017_broadcast_consent_guard.sql — T5: opted-in only + frequency cap
--
-- Backend-enforced guard so a marketing broadcast can never reach a
-- pending/opted-out contact, even via a direct API call:
--   1. broadcast_recipients.status gains 'skipped_no_consent' — set
--      by the send-time guard in src/app/api/whatsapp/broadcast/route.ts
--      when a contact's opt_in_status isn't 'yes' at send time (covers
--      a mid-broadcast STOP). No trigger change needed —
--      _bcast_cols_for_status (migration 005) already returns
--      ARRAY[]::TEXT[] for any status it doesn't list, so this status
--      contributes to zero aggregate columns for free.
--   2. consent_settings.broadcast_frequency_cap — max marketing
--      broadcasts a contact may receive in a rolling 7 days before
--      the creation-time resolver excludes them. Default 2.
--   3. consent_settings.marketing_rate — per-message Meta marketing
--      rate (INR) used for the review-step cost estimate. Default
--      0.86 (approx., excl. GST).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. broadcast_recipients.status CHECK — add 'skipped_no_consent'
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
  CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'replied', 'failed', 'skipped_no_consent'));

-- ============================================================
-- 2. consent_settings — frequency cap + marketing rate
-- ============================================================
ALTER TABLE consent_settings
  ADD COLUMN IF NOT EXISTS broadcast_frequency_cap INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS marketing_rate NUMERIC(6,4) NOT NULL DEFAULT 0.86;
