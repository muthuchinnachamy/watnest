-- ============================================================
-- 025_failure_detail.sql — capture Meta's error detail on a failed
-- message/broadcast-recipient status, instead of just the bare
-- 'failed' string.
--
-- error_code is TEXT here (not INT) on both tables, matching
-- broadcast_recipients.error_code's existing type (migration 018,
-- already populated by the worker's synchronous send-time failures)
-- — this migration only ADDS error_title/error_detail/error_raw there,
-- and reuses the existing column for the new async-webhook-status
-- failure path too, so both failure sources (sync send rejection,
-- async 'failed' status callback) write into the same fields.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS error_code TEXT,
  ADD COLUMN IF NOT EXISTS error_title TEXT,
  ADD COLUMN IF NOT EXISTS error_detail TEXT,
  ADD COLUMN IF NOT EXISTS error_raw JSONB;

ALTER TABLE broadcast_recipients
  ADD COLUMN IF NOT EXISTS error_title TEXT,
  ADD COLUMN IF NOT EXISTS error_detail TEXT,
  ADD COLUMN IF NOT EXISTS error_raw JSONB;
