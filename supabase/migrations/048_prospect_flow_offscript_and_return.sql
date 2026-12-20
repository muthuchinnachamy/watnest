-- 048_prospect_flow_offscript_and_return.sql — two additions to the
-- guided prospect flow (migrations 040/041):
--
-- 1. 'off_script' outcome: when a reply doesn't match anything the
--    current step expects (after one re-ask), the flow now hands off
--    to the team and closes out instead of silently accepting a
--    nonsense reply as the literal answer, or just going silent at a
--    button-only step.
-- 2. 'awaiting_return_choice' capture_step: a lead that's already
--    'done' and messages again no longer jumps straight back into the
--    catalog — it gets a "welcome back / see the demo again or talk
--    to our team?" prompt first (src/lib/leads/lead-capture-webhook.ts).
--
-- Idempotent — safe to re-run.

BEGIN;

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_capture_step_check;
ALTER TABLE leads ADD CONSTRAINT leads_capture_step_check
  CHECK (capture_step IN (
    'awaiting_language',
    'awaiting_role',
    'awaiting_business_type',
    'awaiting_business_type_other',
    'awaiting_name_confirm',
    'awaiting_name_other',
    'awaiting_business_name',
    'awaiting_area',
    'awaiting_demo_or_talk',
    'in_catalog',
    'awaiting_post_catalog_choice',
    'awaiting_return_choice',
    'done'
  ));

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_outcome_check;
ALTER TABLE leads ADD CONSTRAINT leads_outcome_check
  CHECK (outcome IN ('see_demo', 'talk_to_us', 'book_call', 'pricing', 'off_script'));

COMMIT;
