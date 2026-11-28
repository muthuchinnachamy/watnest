-- ============================================================
-- 034_business_id_finalize.sql — M1-7 stage 2: lock in business_id as
-- the real tenant boundary. Run only after scripts/check-business-id.ts
-- showed zero nulls on every one of the 29 tables migration 033 added
-- business_id to (confirmed, after deleting 4 stray test rows with no
-- user_id in webhook_events — see migration 033's header for the
-- staged plan this completes).
--
-- 1. Fixes a bug 033 introduced: 033's record_consent_event rewrite
--    re-created it with 013's original 5-argument signature. But
--    migration 016 had already DROPPED that 5-arg version and
--    replaced it with a 6-arg version (added p_channel, for T4's QR
--    channel attribution). CREATE OR REPLACE can't "replace" a
--    function with a different argument list — Postgres matches
--    overloads by name+arg-types, so 033 silently created a SECOND,
--    stale overload sitting next to the real one, missing both the
--    channel logic and (now) still referencing the tenant_id column
--    this migration drops. Every real caller
--    (src/lib/contacts/consent.ts) always passes all 6 named args
--    including p_channel, so Postgres always resolved calls to the
--    correct 6-arg version — this was never actually reachable, but
--    it's dead weight that must not survive into the final schema.
--    Fixed here by dropping the stale 5-arg overload and redefining
--    the real 6-arg one with both the channel logic (016) and
--    business_id (033), and no tenant_id reference (dropped below).
-- 2. business_id NOT NULL + CHECK on all 29 tables.
-- 3. Drop the 9 fallback triggers and their 8 functions — app code
--    sets business_id explicitly now (code cutover, done before this
--    migration was written).
-- 4. Drop the unused tenant_id column from the 8 tables that still
--    have it (contact_consent_events, webhook_events, consent_settings,
--    button_responses, app_media, contact_coupons, leads, report_runs)
--    — confirmed zero non-null values and zero app-code references
--    before writing this.
-- 5. Final RLS: business membership only, no more "OR auth.uid() =
--    user_id" / "OR EXISTS(...)" fallback.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. record_consent_event — drop 033's stale 5-arg overload, redefine
--    the real 6-arg version with business_id, no tenant_id.
-- ============================================================
DROP FUNCTION IF EXISTS record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION record_consent_event(
  p_contact_id UUID,
  p_event TEXT,
  p_source TEXT DEFAULT NULL,
  p_consent_text TEXT DEFAULT NULL,
  p_raw_message_id TEXT DEFAULT NULL,
  p_channel TEXT DEFAULT NULL
)
RETURNS contacts
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_contact contacts;
  v_new_status TEXT;
BEGIN
  IF p_event NOT IN ('opt_in', 'opt_out', 'reset') THEN
    RAISE EXCEPTION 'record_consent_event: invalid event "%"', p_event;
  END IF;

  v_new_status := CASE p_event
    WHEN 'opt_in' THEN 'yes'
    WHEN 'opt_out' THEN 'no'
    ELSE 'pending'
  END;

  UPDATE contacts
  SET
    opt_in_status = v_new_status,
    opt_in_at = CASE WHEN p_event = 'opt_in' THEN NOW() ELSE opt_in_at END,
    opt_out_at = CASE WHEN p_event = 'opt_out' THEN NOW() ELSE opt_out_at END,
    opt_in_source = COALESCE(p_source, opt_in_source),
    opt_in_channel = COALESCE(p_channel, opt_in_channel),
    consent_text = COALESCE(p_consent_text, consent_text),
    updated_at = NOW()
  WHERE id = p_contact_id
  RETURNING * INTO v_contact;

  IF v_contact.id IS NULL THEN
    RAISE EXCEPTION 'record_consent_event: contact % not found or not owned by caller', p_contact_id;
  END IF;

  INSERT INTO contact_consent_events (
    user_id, business_id, contact_id, event, source, consent_text, raw_message_id, channel
  ) VALUES (
    v_contact.user_id, v_contact.business_id, v_contact.id, p_event, p_source, p_consent_text, p_raw_message_id, p_channel
  );

  RETURN v_contact;
END;
$$;

REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- ============================================================
-- 2. business_id NOT NULL on all 29 tables
-- ============================================================
ALTER TABLE contacts ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE tags ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE custom_fields ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE contact_notes ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE conversations ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE message_templates ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE pipelines ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE deals ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE broadcasts ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE automations ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE automation_logs ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE automation_pending_executions ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE flows ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE flow_runs ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE contact_consent_events ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE webhook_events ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE consent_settings ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE button_responses ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE app_media ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE contact_coupons ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE contact_tags ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE contact_custom_values ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE pipeline_stages ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE messages ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE message_reactions ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE broadcast_recipients ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE automation_steps ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE flow_nodes ALTER COLUMN business_id SET NOT NULL;
ALTER TABLE flow_run_events ALTER COLUMN business_id SET NOT NULL;

-- ============================================================
-- 3. Drop the fallback triggers, then the functions they called.
-- ============================================================
DROP TRIGGER IF EXISTS trg_set_business_id ON contacts;
DROP TRIGGER IF EXISTS trg_set_business_id ON tags;
DROP TRIGGER IF EXISTS trg_set_business_id ON custom_fields;
DROP TRIGGER IF EXISTS trg_set_business_id ON contact_notes;
DROP TRIGGER IF EXISTS trg_set_business_id ON conversations;
DROP TRIGGER IF EXISTS trg_set_business_id ON message_templates;
DROP TRIGGER IF EXISTS trg_set_business_id ON pipelines;
DROP TRIGGER IF EXISTS trg_set_business_id ON deals;
DROP TRIGGER IF EXISTS trg_set_business_id ON broadcasts;
DROP TRIGGER IF EXISTS trg_set_business_id ON automations;
DROP TRIGGER IF EXISTS trg_set_business_id ON automation_logs;
DROP TRIGGER IF EXISTS trg_set_business_id ON automation_pending_executions;
DROP TRIGGER IF EXISTS trg_set_business_id ON flows;
DROP TRIGGER IF EXISTS trg_set_business_id ON flow_runs;
DROP TRIGGER IF EXISTS trg_set_business_id ON contact_consent_events;
DROP TRIGGER IF EXISTS trg_set_business_id ON webhook_events;
DROP TRIGGER IF EXISTS trg_set_business_id ON consent_settings;
DROP TRIGGER IF EXISTS trg_set_business_id ON button_responses;
DROP TRIGGER IF EXISTS trg_set_business_id ON app_media;
DROP TRIGGER IF EXISTS trg_set_business_id ON contact_coupons;
DROP TRIGGER IF EXISTS trg_set_business_id ON contact_tags;
DROP TRIGGER IF EXISTS trg_set_business_id ON contact_custom_values;
DROP TRIGGER IF EXISTS trg_set_business_id ON pipeline_stages;
DROP TRIGGER IF EXISTS trg_set_business_id ON messages;
DROP TRIGGER IF EXISTS trg_set_business_id ON message_reactions;
DROP TRIGGER IF EXISTS trg_set_business_id ON broadcast_recipients;
DROP TRIGGER IF EXISTS trg_set_business_id ON automation_steps;
DROP TRIGGER IF EXISTS trg_set_business_id ON flow_nodes;
DROP TRIGGER IF EXISTS trg_set_business_id ON flow_run_events;

DROP FUNCTION IF EXISTS set_business_id_from_user_id();
DROP FUNCTION IF EXISTS set_business_id_from_contact();
DROP FUNCTION IF EXISTS set_business_id_from_conversation();
DROP FUNCTION IF EXISTS set_business_id_from_pipeline();
DROP FUNCTION IF EXISTS set_business_id_from_broadcast();
DROP FUNCTION IF EXISTS set_business_id_from_automation();
DROP FUNCTION IF EXISTS set_business_id_from_flow();
DROP FUNCTION IF EXISTS set_business_id_from_flow_run();

-- ============================================================
-- 4. Drop the unused tenant_id column — zero non-null values and zero
--    app-code references confirmed before writing this migration.
-- ============================================================
ALTER TABLE contact_consent_events DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE webhook_events DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE consent_settings DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE button_responses DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE app_media DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE contact_coupons DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE leads DROP COLUMN IF EXISTS tenant_id;
ALTER TABLE report_runs DROP COLUMN IF EXISTS tenant_id;

-- ============================================================
-- 5. Final RLS — business membership only.
-- ============================================================

DROP POLICY IF EXISTS "Users can manage own contacts" ON contacts;
CREATE POLICY "Users can manage own contacts" ON contacts FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own tags" ON tags;
CREATE POLICY "Users can manage own tags" ON tags FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own custom fields" ON custom_fields;
CREATE POLICY "Users can manage own custom fields" ON custom_fields FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own notes" ON contact_notes;
CREATE POLICY "Users can manage own notes" ON contact_notes FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own conversations" ON conversations;
CREATE POLICY "Users can manage own conversations" ON conversations FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own templates" ON message_templates;
CREATE POLICY "Users can manage own templates" ON message_templates FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own pipelines" ON pipelines;
CREATE POLICY "Users can manage own pipelines" ON pipelines FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own deals" ON deals;
CREATE POLICY "Users can manage own deals" ON deals FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own broadcasts" ON broadcasts;
CREATE POLICY "Users can manage own broadcasts" ON broadcasts FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own automations" ON automations;
CREATE POLICY "Users can manage own automations" ON automations FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can view own automation logs" ON automation_logs;
CREATE POLICY "Users can view own automation logs" ON automation_logs FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own flows" ON flows;
CREATE POLICY "Users can manage own flows" ON flows FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users see own flow runs" ON flow_runs;
CREATE POLICY "Users see own flow runs" ON flow_runs FOR SELECT
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users view own consent events" ON contact_consent_events;
CREATE POLICY "Users view own consent events" ON contact_consent_events FOR SELECT
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users append own consent events" ON contact_consent_events;
CREATE POLICY "Users append own consent events" ON contact_consent_events FOR INSERT
  WITH CHECK (is_business_member(business_id));

DROP POLICY IF EXISTS "Users manage own consent settings" ON consent_settings;
CREATE POLICY "Users manage own consent settings" ON consent_settings FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own button responses" ON button_responses;
CREATE POLICY "Users can manage own button responses" ON button_responses FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own app_media" ON app_media;
CREATE POLICY "Users can manage own app_media" ON app_media FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage own contact coupons" ON contact_coupons;
CREATE POLICY "Users can manage own contact coupons" ON contact_coupons FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage contact tags" ON contact_tags;
CREATE POLICY "Users can manage contact tags" ON contact_tags FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage custom values" ON contact_custom_values;
CREATE POLICY "Users can manage custom values" ON contact_custom_values FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage pipeline stages" ON pipeline_stages;
CREATE POLICY "Users can manage pipeline stages" ON pipeline_stages FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can view own messages" ON messages;
CREATE POLICY "Users can view own messages" ON messages FOR ALL
  USING (is_business_member(business_id));
-- "Service role can insert messages" (migration 001) is untouched.

DROP POLICY IF EXISTS "Users can manage broadcast recipients" ON broadcast_recipients;
CREATE POLICY "Users can manage broadcast recipients" ON broadcast_recipients FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users can manage steps of own automations" ON automation_steps;
CREATE POLICY "Users can manage steps of own automations" ON automation_steps FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users manage nodes on their flows" ON flow_nodes;
CREATE POLICY "Users manage nodes on their flows" ON flow_nodes FOR ALL
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users see events on their runs" ON flow_run_events;
CREATE POLICY "Users see events on their runs" ON flow_run_events FOR SELECT
  USING (is_business_member(business_id));

-- message_reactions: DELETE/UPDATE's actor_type/actor_id check is an
-- in-tenant authorization rule, not tenant isolation — untouched,
-- just AND-ed with membership instead of the old join fallback.
DROP POLICY IF EXISTS "Users see reactions on their conversations" ON message_reactions;
CREATE POLICY "Users see reactions on their conversations" ON message_reactions FOR SELECT
  USING (is_business_member(business_id));

DROP POLICY IF EXISTS "Users insert reactions on their conversations" ON message_reactions;
CREATE POLICY "Users insert reactions on their conversations" ON message_reactions FOR INSERT
  WITH CHECK (is_business_member(business_id));

DROP POLICY IF EXISTS "Users delete their own agent reactions" ON message_reactions;
CREATE POLICY "Users delete their own agent reactions" ON message_reactions FOR DELETE
  USING (
    actor_type = 'agent'
    AND actor_id = auth.uid()
    AND is_business_member(business_id)
  );

DROP POLICY IF EXISTS "Users update their own agent reactions" ON message_reactions;
CREATE POLICY "Users update their own agent reactions" ON message_reactions FOR UPDATE
  USING (
    actor_type = 'agent'
    AND actor_id = auth.uid()
    AND is_business_member(business_id)
  );
