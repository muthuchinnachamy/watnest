-- 041_prospect_flow_mandatory_details.sql — inserts a mandatory-details
-- block (name confirm/change, business name, area/city) between the
-- business-type step and "See a demo" in the Step 5->6 guided prospect
-- flow (migration 040). `leads.name` and `leads.area` already exist
-- (migration 031) and are reused directly; this adds the shop/business
-- name column, a re-ask counter, and the four new capture_step states.

ALTER TABLE leads ADD COLUMN IF NOT EXISTS business_name TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS reask_count INTEGER NOT NULL DEFAULT 0;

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
    'done'
  ));
