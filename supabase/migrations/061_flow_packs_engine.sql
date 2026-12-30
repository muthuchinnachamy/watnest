-- ============================================================
-- 061_flow_packs_engine.sql — Industry Flow Packs, Part B schema.
--
-- Extends the existing Flows (BETA) engine (migration 010) rather than
-- building a second engine — see docs/Phase0/INDUSTRY_FLOW_PACKS.md's
-- ADDENDUM. `flows` + `flow_nodes` stay the one executable graph;
-- `business_flows` below is pack *provenance* (which pack/version
-- produced a given `flows` row, plus the owner's text overrides), not
-- a second copy of the graph. `flow_runs`/`flow_run_events` already
-- are the per-contact session the original spec called
-- `flow_sessions` — extended with nothing here, their existing
-- columns (status, vars, current_node_key, reprompt_count) cover it.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

BEGIN;

-- ============================================================
-- 1. flows.trigger_type — widen for pack triggers.
-- ============================================================
ALTER TABLE flows DROP CONSTRAINT IF EXISTS flows_trigger_type_check;
ALTER TABLE flows ADD CONSTRAINT flows_trigger_type_check
  CHECK (trigger_type IN (
    'keyword', 'first_inbound_message', 'manual',
    'button_id', 'qr_tag', 'ad_referral', 'inactivity'
  ));

-- ============================================================
-- 2. flow_nodes.node_type — widen for pack step types.
--
-- tag_contact/handover_to_staff from the original spec map 1:1 onto
-- the existing set_tag/handoff node types — not duplicated here.
-- `goto` is just another node pointing its `next_node_key` at an
-- existing node — no distinct node_type needed.
-- ============================================================
ALTER TABLE flow_nodes DROP CONSTRAINT IF EXISTS flow_nodes_node_type_check;
ALTER TABLE flow_nodes ADD CONSTRAINT flow_nodes_node_type_check
  CHECK (node_type IN (
    'start', 'send_buttons', 'send_list', 'send_message',
    'collect_input', 'condition', 'set_tag', 'handoff', 'http_fetch', 'end',
    'send_media', 'show_catalog', 'send_offer', 'set_lead', 'wait',
    'notify_owner', 'schedule_template'
  ));

-- ============================================================
-- 3. business_flows — pack provenance for a `flows` row.
--
-- Not the executable graph (that stays `flows`/`flow_nodes`); this is
-- "which pack + version produced flows.id, and what text has the
-- owner overridden since". `edited_texts` is keyed by
-- "<node_key>.<field>" -> override string, consulted by apply-pack.ts
-- when re-applying a pack so a re-apply updates structure without
-- clobbering an owner's wording.
-- ============================================================
CREATE TABLE IF NOT EXISTS business_flows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  pack_key TEXT NOT NULL,
  flow_key TEXT NOT NULL,
  flow_id UUID REFERENCES flows(id) ON DELETE SET NULL,
  definition_version INTEGER NOT NULL DEFAULT 1,
  edited_texts JSONB NOT NULL DEFAULT '{}'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, flow_key)
);

CREATE INDEX IF NOT EXISTS idx_business_flows_business_id ON business_flows(business_id);
CREATE INDEX IF NOT EXISTS idx_business_flows_flow_id ON business_flows(flow_id) WHERE flow_id IS NOT NULL;

ALTER TABLE business_flows ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members manage their business flows" ON business_flows;
CREATE POLICY "Members manage their business flows" ON business_flows FOR ALL
  USING (is_business_member(business_id));

DROP TRIGGER IF EXISTS set_updated_at ON business_flows;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON business_flows
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- 4. flow_scheduled_jobs — delayed `wait` / `schedule_template` jobs.
--
-- Drained by a cron-hit API route (not a new long-running process —
-- see docs/Phase0/INDUSTRY_FLOW_PACKS.md ADDENDUM point 7) using
-- SELECT ... FOR UPDATE SKIP LOCKED on the partial index below.
-- `flow_run_id` cascades on delete so a run that ends for any reason
-- (completed/handed_off/failed, or the test-data cleanup path)
-- can never leave an orphaned job behind; "cancel pending wait jobs
-- when the contact replies" (B4) is an UPDATE to status='cancelled'
-- keyed on this same column, done by the engine, not a delete.
--
-- Service-role only, same posture as automation_pending_executions —
-- no user ever reads/writes this table directly.
-- ============================================================
CREATE TABLE IF NOT EXISTS flow_scheduled_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  flow_run_id UUID NOT NULL REFERENCES flow_runs(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('wait', 'schedule_template')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  run_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'done', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_flow_scheduled_jobs_due
  ON flow_scheduled_jobs(run_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_flow_scheduled_jobs_run
  ON flow_scheduled_jobs(flow_run_id) WHERE status = 'pending';

ALTER TABLE flow_scheduled_jobs ENABLE ROW LEVEL SECURITY;
-- No SELECT/INSERT/UPDATE/DELETE policy for authenticated users — all
-- access is server-side via the service-role key.

-- ============================================================
-- 5. conversations.last_customer_message_at — the 24h WhatsApp
-- customer-service window has no proactive tracker today (Part A
-- finding A3: the app only reacts to Meta's 131047 error after a
-- failed send). `last_message_at` updates on every message in either
-- direction, so it can't answer "when did the customer last write to
-- us". A trigger keeps this column correct regardless of which insert
-- path writes the row (insert_inbound_message, insert_synced_message,
-- or any future one) rather than threading an extra UPDATE through
-- every call site.
-- ============================================================
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS last_customer_message_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION touch_last_customer_message_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.sender_type = 'customer' THEN
    UPDATE conversations
      SET last_customer_message_at = NEW.created_at
      WHERE id = NEW.conversation_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_touch_last_customer_message_at ON messages;
CREATE TRIGGER trg_touch_last_customer_message_at
  AFTER INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION touch_last_customer_message_at();

-- One-time backfill from existing history.
UPDATE conversations c
  SET last_customer_message_at = m.max_created_at
  FROM (
    SELECT conversation_id, MAX(created_at) AS max_created_at
    FROM messages
    WHERE sender_type = 'customer'
    GROUP BY conversation_id
  ) m
  WHERE m.conversation_id = c.id
    AND c.last_customer_message_at IS NULL;

-- ============================================================
-- 6. contacts — pack runtime fields.
--
-- `bot_paused_until` (migration 038) already is the generic
-- "automation is paused until this time" column the ADDENDUM asks to
-- reuse for the coexistence owner-reply-echo pause — not duplicated
-- as a second column. `language` (038) already is the sticky
-- preferred-language choice; its CHECK is widened here from the
-- hardcoded ('en','ta') to a format check so adding kn/te/hi later
-- (ADDENDUM point 9) needs no migration, only an entry in
-- src/lib/i18n/languages.ts.
-- ============================================================
ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_language_check;
ALTER TABLE contacts ADD CONSTRAINT contacts_language_check
  CHECK (language IS NULL OR language ~ '^[a-z]{2,3}$');

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS ad_referral JSONB NOT NULL DEFAULT '{}'::jsonb;

-- ============================================================
-- 7. businesses — pack configuration.
-- ============================================================
ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS industry TEXT,
  ADD COLUMN IF NOT EXISTS languages TEXT[] NOT NULL DEFAULT ARRAY['en'],
  ADD COLUMN IF NOT EXISTS owner_notify_phone TEXT,
  ADD COLUMN IF NOT EXISTS pack_settings JSONB NOT NULL DEFAULT '{}'::jsonb;

-- ============================================================
-- 8. leads — widen for client-business lead capture.
--
-- The existing business_type/stage/capture_step CHECKs stay exactly
-- as they are — they're Watnest's own sales-pipeline vocabulary
-- (migration 031/040) and must not acquire client-pack values.
-- Client-pack leads instead use the new columns below, left NULL/
-- default for every pre-existing (Watnest-sales) row. `pack_stage` is
-- deliberately free text, not a DB CHECK enum — each pack defines its
-- own small stage list in its TS config, validated at the app layer,
-- so a new industry pack's stage names need no migration (the
-- product goal: "one config file, no engine code changes").
-- `assignee_user_id` (031) already references `profiles`, which every
-- business member has a row in — reused as-is for client-pack lead
-- assignment, nothing pack-specific needed there.
-- ============================================================
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS pack_key TEXT,
  ADD COLUMN IF NOT EXISTS pack_stage TEXT,
  ADD COLUMN IF NOT EXISTS lead_source TEXT
    CHECK (lead_source IS NULL OR lead_source IN ('flow', 'ad', 'qr', 'manual')),
  ADD COLUMN IF NOT EXISTS qualification JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS flow_run_id UUID REFERENCES flow_runs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_leads_pack_key ON leads(business_id, pack_key) WHERE pack_key IS NOT NULL;

COMMIT;
