-- ============================================================
-- 018_broadcast_worker_queue.sql — T6: queued, throttled worker
--
-- Replaces the synchronous per-request send loop
-- (src/app/api/whatsapp/broadcast/route.ts) with a durable queue
-- drained by a scheduled worker (POST /api/whatsapp/broadcast/worker):
--
--   1. broadcasts gains 'queued' / 'paused' / 'cancelled' statuses,
--      plus rate_per_second (snapshotted from consent_settings at
--      creation so changing the default later doesn't move the
--      goalposts for an in-flight broadcast).
--   2. broadcast_recipients gains 'queued' / 'sending' / 'cancelled'
--      statuses, plus run_at (when this row becomes claimable —
--      "now" for an immediate send, or the retry backoff target),
--      attempt_count, error_code (Meta's numeric error/subcode, for
--      the recipients table UI), and updated_at (crash-recovery
--      staleness check).
--   3. claim_broadcast_recipients(limit) — the atomic claim. Uses
--      FOR UPDATE SKIP LOCKED in a subquery so concurrent worker
--      invocations never claim the same row twice, then flips the
--      claimed rows to 'sending' in the same statement so the lock
--      release at COMMIT can't cause a second invocation to re-claim
--      them (SKIP LOCKED only protects against concurrent lock
--      contention, not against a row that's unlocked-but-still-queued).
--   4. reap_stale_broadcast_sends(stale_minutes) — crash recovery.
--      A worker that claims a row (status→'sending') and then dies
--      before writing a final status would otherwise orphan that row
--      forever; this resets anything stuck in 'sending' past the
--      staleness window back to 'queued' so the next invocation picks
--      it up again.
--
-- No change needed to _bcast_cols_for_status (migration 005) — it
-- already returns ARRAY[]::TEXT[] for any status it doesn't
-- explicitly list, so 'queued'/'sending'/'cancelled' contribute to
-- zero aggregate columns for free, same reasoning as migration 017's
-- 'skipped_no_consent'.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. broadcasts — new statuses + per-broadcast send rate
-- ============================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'broadcasts_status_check' AND conrelid = 'broadcasts'::regclass
  ) THEN
    ALTER TABLE broadcasts DROP CONSTRAINT broadcasts_status_check;
  END IF;
END $$;

ALTER TABLE broadcasts
  ADD CONSTRAINT broadcasts_status_check
  CHECK (status IN ('draft', 'scheduled', 'queued', 'sending', 'paused', 'cancelled', 'sent', 'failed'));

ALTER TABLE broadcasts
  ADD COLUMN IF NOT EXISTS rate_per_second INTEGER NOT NULL DEFAULT 10
    CHECK (rate_per_second BETWEEN 1 AND 20);

-- ============================================================
-- 2. broadcast_recipients — queue columns + new statuses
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
    'failed', 'skipped_no_consent', 'cancelled'
  ));

ALTER TABLE broadcast_recipients
  ALTER COLUMN status SET DEFAULT 'queued';

ALTER TABLE broadcast_recipients
  ADD COLUMN IF NOT EXISTS run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS error_code TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Partial index — the claim query only ever looks at queued rows
-- ordered by run_at, so index exactly that slice.
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_queue
  ON broadcast_recipients (run_at)
  WHERE status = 'queued';

DROP TRIGGER IF EXISTS set_updated_at ON broadcast_recipients;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON broadcast_recipients
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- 3. consent_settings — default send rate for new broadcasts
-- ============================================================
ALTER TABLE consent_settings
  ADD COLUMN IF NOT EXISTS send_rate_per_second INTEGER NOT NULL DEFAULT 10
    CHECK (send_rate_per_second BETWEEN 1 AND 20);

-- ============================================================
-- 4. claim_broadcast_recipients — atomic batch claim
--
-- Only rows whose parent broadcast is actually due to send
-- ('queued'/'sending' — already started, or 'scheduled' and its
-- run_at has arrived; run_at is what actually encodes the
-- scheduled_at delay, set at creation time) and whose own run_at
-- has arrived (covers both "send now" and a retry backoff target).
-- ============================================================
CREATE OR REPLACE FUNCTION public.claim_broadcast_recipients(p_limit INT DEFAULT 50)
RETURNS SETOF broadcast_recipients AS $$
  UPDATE broadcast_recipients br
  SET status = 'sending',
      attempt_count = br.attempt_count + 1
  FROM (
    SELECT br2.id
    FROM broadcast_recipients br2
    JOIN broadcasts b ON b.id = br2.broadcast_id
    WHERE br2.status = 'queued'
      AND br2.run_at <= NOW()
      AND b.status IN ('queued', 'sending', 'scheduled')
    ORDER BY br2.run_at
    LIMIT p_limit
    FOR UPDATE OF br2 SKIP LOCKED
  ) claimed
  WHERE br.id = claimed.id
  RETURNING br.*;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.claim_broadcast_recipients(INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_broadcast_recipients(INT) FROM anon;
GRANT EXECUTE ON FUNCTION public.claim_broadcast_recipients(INT) TO authenticated, service_role;

-- ============================================================
-- 5. reap_stale_broadcast_sends — crash recovery
-- ============================================================
CREATE OR REPLACE FUNCTION public.reap_stale_broadcast_sends(p_stale_minutes INT DEFAULT 5)
RETURNS INT AS $$
DECLARE
  n INT;
BEGIN
  UPDATE broadcast_recipients
  SET status = 'queued'
  WHERE status = 'sending'
    AND updated_at < NOW() - (p_stale_minutes || ' minutes')::INTERVAL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.reap_stale_broadcast_sends(INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reap_stale_broadcast_sends(INT) FROM anon;
GRANT EXECUTE ON FUNCTION public.reap_stale_broadcast_sends(INT) TO authenticated, service_role;

-- ============================================================
-- 6. Realtime — the detail page now shows live progress (counts,
-- status, pause/resume/cancel) as the worker drains the queue,
-- instead of a one-time fetch.
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'broadcasts'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE broadcasts;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'broadcast_recipients'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE broadcast_recipients;
  END IF;
END $$;
