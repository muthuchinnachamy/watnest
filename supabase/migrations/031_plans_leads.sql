-- ============================================================
-- 031_plans_leads.sql — M1-5: Watnest's own sales lead pipeline.
--
-- Plans/feature-flags (M1-5 item 1) are pure application logic
-- (src/lib/plans/features.ts) against the businesses.plan/status/
-- trial_ends_at columns migration 026 already added — no schema
-- change needed for that half of M1-5.
--
-- This migration adds `leads`: one row per contact who went through
-- the demo/greeting flow on the Watnest Demo business number
-- (src/lib/leads/demo-business.ts's DEMO_BUSINESS_ID), captured via
-- the quick-reply "Your business?" + free-text "Which area?"
-- sequence (src/lib/leads/lead-capture-webhook.ts). Sales users are
-- staff of that one business, so leads are scoped like
-- whatsapp_accounts: members can SELECT, writes go through the
-- service-role admin API only (/api/admin/leads).
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS leads (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  tenant_id UUID,
  name TEXT,
  phone TEXT NOT NULL,
  business_type TEXT CHECK (business_type IN ('dress', 'grocery', 'restaurant', 'builder', 'other')),
  area TEXT,
  -- The QR standee/flyer/expo-badge text that brought this lead in
  -- ("OFFERS #expo" etc.) — distinct from a shop's own coupon qr_tag.
  source_tag TEXT CHECK (source_tag IN ('expo', 'paper', 'web', 'demo')),
  stage TEXT NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new', 'called', 'demo_done', 'trial_started', 'paid', 'lost')),
  -- Where the inbound button/free-text sequence currently is —
  -- lets the webhook tell "customer is answering the area question"
  -- apart from an unrelated later message from the same contact.
  capture_step TEXT NOT NULL DEFAULT 'awaiting_business_type'
    CHECK (capture_step IN ('awaiting_business_type', 'awaiting_area', 'done')),
  assignee_user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  next_follow_up_date DATE,
  notes TEXT,
  converted_business_id UUID REFERENCES businesses(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contact_id)
);

CREATE INDEX IF NOT EXISTS idx_leads_business_stage ON leads(business_id, stage);

ALTER TABLE leads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Business members can view their leads" ON leads;
CREATE POLICY "Business members can view their leads" ON leads
  FOR SELECT USING (is_business_member(business_id));

COMMIT;
