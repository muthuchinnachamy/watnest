-- ============================================================
-- 039_lead_capture_deferred_question.sql — STATUS.md pending item 1:
-- the "what kind of business do you run?" lead question and the
-- catalog's language picker used to fire in the same webhook turn
-- right after the demo video, racing for the prospect's first tap.
--
-- Fix: create the lead record at first contact as `capture_step =
-- 'captured'` (new) instead of jumping straight to
-- 'awaiting_business_type' — the question is no longer sent at the
-- same time as the catalog's first prompt. It's asked later, the
-- first time either of these happens:
--   - the prospect takes a real catalog action (Interested / Ask
--     details / Visit shop / Talk to shop — not Hold, that's a
--     secondary action off of Interested, not a first touch), or
--   - they type MENU for the second time (`menu_tap_count` below).
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

ALTER TABLE leads ALTER COLUMN capture_step SET DEFAULT 'captured';

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_capture_step_check;
ALTER TABLE leads ADD CONSTRAINT leads_capture_step_check
  CHECK (capture_step IN ('captured', 'awaiting_business_type', 'awaiting_area', 'done'));

ALTER TABLE leads ADD COLUMN IF NOT EXISTS menu_tap_count INTEGER NOT NULL DEFAULT 0;

COMMIT;
