-- ============================================================
-- 036_strict_business_id_trigger.sql — the business_id fallback
-- trigger (set_business_id_from_user_id, restored by migration 035)
-- silently picked "the earliest business_users row" when a user_id
-- mapped to more than one business, and silently left business_id
-- NULL (then relied on the table's own NOT NULL constraint to fail)
-- when it mapped to none. Both are guesses this trigger has no
-- business making — a 2+ case means the caller genuinely needs to
-- say which business, not have one picked for it; today that case
-- can't happen in the Phase 0 pilot (one business per user), but
-- M1-2 already lets a user belong to more than one, and silently
-- guessing wrong would misfile the row into the wrong tenant with no
-- error at all.
--
-- Now RAISEs a clear exception in both cases instead of guessing —
-- 0 businesses, or 2+. The parent-row-derived functions
-- (set_business_id_from_contact etc.) are untouched: their source
-- row's business_id is itself NOT NULL by constraint, so there's no
-- equivalent ambiguity to guess around.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION set_business_id_from_user_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INT;
  v_business_id UUID;
BEGIN
  IF NEW.business_id IS NULL AND NEW.user_id IS NOT NULL THEN
    SELECT COUNT(*), MIN(bu.business_id) INTO v_count, v_business_id
    FROM business_users bu
    WHERE bu.user_id = NEW.user_id;

    IF v_count = 1 THEN
      NEW.business_id := v_business_id;
    ELSIF v_count = 0 THEN
      RAISE EXCEPTION
        'set_business_id_from_user_id: user_id % belongs to no business — cannot infer business_id for %.% (pass it explicitly)',
        NEW.user_id, TG_TABLE_NAME, TG_OP;
    ELSE
      RAISE EXCEPTION
        'set_business_id_from_user_id: user_id % belongs to % businesses — business_id must be set explicitly for %.%, not inferred',
        NEW.user_id, v_count, TG_TABLE_NAME, TG_OP;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
