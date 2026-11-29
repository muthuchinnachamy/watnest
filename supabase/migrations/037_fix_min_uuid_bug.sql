-- ============================================================
-- 037_fix_min_uuid_bug.sql — fixes a bug in migration 036 itself.
--
-- 036's set_business_id_from_user_id used `MIN(bu.business_id)` to
-- pick a value when exactly one business_users row matched. Postgres
-- has no MIN/MAX aggregate for `uuid` ("function min(uuid) does not
-- exist") — so the SELECT threw on every single row it touched, not
-- just the 2+-businesses ambiguous case 036 was actually trying to
-- guard. In other words: 036 broke the fallback trigger entirely,
-- for the normal one-business case too, and only looked correct in
-- the regression script because the SAFETY check's assertion was
-- just "does it error" — any error, for any reason, read as a pass.
--
-- Fixed by collecting into an array and taking the first element
-- instead — works for any column type, no ordering operator needed
-- (with exactly one row, "first element" is unambiguous).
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
  v_business_ids UUID[];
BEGIN
  IF NEW.business_id IS NULL AND NEW.user_id IS NOT NULL THEN
    SELECT COUNT(*), array_agg(bu.business_id) INTO v_count, v_business_ids
    FROM business_users bu
    WHERE bu.user_id = NEW.user_id;

    IF v_count = 1 THEN
      NEW.business_id := v_business_ids[1];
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
