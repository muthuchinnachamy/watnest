-- ============================================================
-- 040_prospect_flow.sql — replaces the ad-hoc "business type + area"
-- lead capture (migrations 031, 039) with the single guided 8-step
-- prospect flow for the Watnest Demo business (see
-- src/lib/leads/lead-capture.ts / lead-capture-webhook.ts):
--   1 demo video -> 2 language -> 3 intro line -> 4 role ->
--   5 business type (role-dependent list) -> 6 demo-or-talk ->
--   7 catalog (intro line + main menu) -> 8 post-catalog-action CTA
--
-- New capture_step vocabulary entirely replaces the old one — this is
-- pre-launch pilot data, nothing to migrate row-by-row.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

ALTER TABLE leads ALTER COLUMN capture_step SET DEFAULT 'awaiting_language';

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_capture_step_check;
ALTER TABLE leads ADD CONSTRAINT leads_capture_step_check
  CHECK (capture_step IN (
    'awaiting_language',
    'awaiting_role',
    'awaiting_business_type',
    'awaiting_business_type_other',
    'awaiting_demo_or_talk',
    'in_catalog',
    'awaiting_post_catalog_choice',
    'done'
  ));

-- Step 4: Business owner / Agent or individual / Other.
ALTER TABLE leads ADD COLUMN IF NOT EXISTS role TEXT
  CHECK (role IN ('owner', 'individual', 'other'));

-- Step 5's business-type list is role-dependent — owner gets the
-- original dress/grocery/restaurant/builder/other set (businesses.type,
-- migration 026, is a subset of this on purpose: a lead converted to a
-- business always has a valid business.type), individual gets agent
-- types. 'other' is shared by both branches and by role='other'
-- itself (which skips the list and asks the free-text question
-- directly — business_type_other below).
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_business_type_check;
ALTER TABLE leads ADD CONSTRAINT leads_business_type_check
  CHECK (business_type IN ('dress', 'grocery', 'restaurant', 'builder', 'other', 'insurance_agent', 'real_estate_agent'));

ALTER TABLE leads ADD COLUMN IF NOT EXISTS business_type_other TEXT;

-- Which terminal CTA the prospect picked — step 6's "See a demo" /
-- "Talk to us", or step 8's "Book a call" / "See pricing" / "Talk to
-- us" (whichever came last overwrites; sales only needs the latest).
ALTER TABLE leads ADD COLUMN IF NOT EXISTS outcome TEXT
  CHECK (outcome IN ('see_demo', 'talk_to_us', 'book_call', 'pricing'));

COMMIT;
