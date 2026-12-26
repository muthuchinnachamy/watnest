-- ============================================================
-- 052_contacts_limit_trigger.sql — P0 admin/client management Part D:
-- "contacts create/import limit" (item 2), enforced server-side.
--
-- Contact rows are inserted directly from the client via RLS
-- (contact-form.tsx, import-modal.tsx) — there is no Next.js API
-- route in front of them to gate in application code the way the
-- staff seat limit is gated in src/app/api/business/staff/route.ts.
-- A BEFORE INSERT trigger is therefore the only place this can
-- actually be enforced; it mirrors src/lib/plans/features.ts's
-- maxContacts() in SQL (plan rank, trial bump to 'business' tier,
-- plan_overrides.contacts_limit) — keep the two in sync if either
-- changes.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION enforce_contacts_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan TEXT;
  v_status TEXT;
  v_trial_ends_at TIMESTAMPTZ;
  v_overrides JSONB;
  v_rank INT;
  v_limit INT;
  v_count INT;
BEGIN
  SELECT plan, status, trial_ends_at, plan_overrides
    INTO v_plan, v_status, v_trial_ends_at, v_overrides
  FROM businesses WHERE id = NEW.business_id;

  -- No matching business: let the FK constraint reject it, not this trigger.
  IF v_plan IS NULL THEN
    RETURN NEW;
  END IF;

  v_rank := CASE v_plan
    WHEN 'broadcast' THEN 0
    WHEN 'smart' THEN 1
    WHEN 'business' THEN 2
    WHEN 'pro' THEN 3
    ELSE 2
  END;

  -- Trial bump: mirrors features.ts's effectiveRank — an active trial
  -- is treated as at least 'business' tier.
  IF v_status = 'trial' AND (v_trial_ends_at IS NULL OR v_trial_ends_at >= now()) THEN
    v_rank := GREATEST(v_rank, 2);
  END IF;

  v_limit := CASE v_rank
    WHEN 0 THEN 2000
    WHEN 1 THEN 5000
    WHEN 2 THEN 10000
    ELSE 25000
  END;

  IF v_overrides ? 'contacts_limit' THEN
    v_limit := (v_overrides->>'contacts_limit')::INT;
  END IF;

  SELECT COUNT(*) INTO v_count FROM contacts WHERE business_id = NEW.business_id;

  IF v_count >= v_limit THEN
    RAISE EXCEPTION 'CONTACTS_LIMIT_REACHED: the % plan allows up to % contacts. Upgrade to add more.', v_plan, v_limit;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_contacts_limit ON contacts;
CREATE TRIGGER trg_enforce_contacts_limit
  BEFORE INSERT ON contacts
  FOR EACH ROW
  EXECUTE FUNCTION enforce_contacts_limit();

COMMIT;
