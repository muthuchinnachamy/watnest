-- ============================================================
-- 033_business_id_scoping.sql — M1-7 stage 1: add business_id to
-- every tenant table (contacts, conversations, broadcasts,
-- automations, flows, and everything hanging off them), nullable for
-- now. user_id stays on every table unchanged — it now means
-- "created_by", not "owner scope"; business_id is the real tenant
-- boundary going forward.
--
-- Staged rollout (agreed before writing this file):
--   033 (this file)  — add business_id + FK + index on all 29 tables;
--                       a BEFORE INSERT trigger fills it in from
--                       user_id (direct tables) or from the parent row
--                       (tables with no user_id of their own) whenever
--                       app code doesn't set it explicitly; backfill
--                       every existing row; RLS becomes transitional —
--                       "business member OR auth.uid() = user_id" (or
--                       the old join-based check for tables with no
--                       user_id column) — so nothing breaks mid-cutover.
--   (code cutover)    — every insert in app code sets business_id
--                       explicitly; scripts/check-business-id.ts
--                       reports null counts per table.
--   034 (future, only once check-business-id.ts shows zero nulls
--        everywhere) — business_id NOT NULL, drop the fallback
--        triggers, drop the unused tenant_id columns, final RLS
--        (membership only, no more OR auth.uid() = user_id).
--
-- Two kinds of tenant table here:
--   - "direct" tables already carry user_id — the trigger derives
--     business_id from business_users (same deterministic pick as
--     src/lib/whatsapp/account-resolver.ts's getBusinessIdForUser:
--     earliest business_users.created_at — today every user has at
--     most one row anyway, but staff accounts invited to more than
--     one business in the future resolve the same way everywhere).
--   - "derived" tables have no user_id of their own (contact_tags,
--     messages, broadcast_recipients, ...) — their trigger copies
--     business_id straight off the parent row (contacts,
--     conversations, broadcasts, ...), which is cheaper and more
--     reliable than re-deriving from a user_id that isn't even a
--     column on these tables.
--
-- whatsapp_config is deliberately NOT touched — it's the Phase 0
-- single-account table already superseded by whatsapp_accounts
-- (migration 023) and read only by the local-dev env fallback.
-- TODO(M1-7+): remove whatsapp_config once every business has a
-- whatsapp_accounts row and the dev fallback is retired.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. Trigger functions — SECURITY DEFINER so they work the same way
--    whether the inserting role is `authenticated` (business_users'
--    own RLS already lets a member read their own row, but SECURITY
--    DEFINER keeps this robust regardless) or `service_role` (webhook,
--    worker, crons).
-- ============================================================

CREATE OR REPLACE FUNCTION set_business_id_from_user_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.business_id IS NULL AND NEW.user_id IS NOT NULL THEN
    SELECT bu.business_id INTO NEW.business_id
    FROM business_users bu
    WHERE bu.user_id = NEW.user_id
    ORDER BY bu.created_at ASC
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION set_business_id_from_contact()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.business_id IS NULL THEN
    SELECT business_id INTO NEW.business_id FROM contacts WHERE id = NEW.contact_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION set_business_id_from_conversation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.business_id IS NULL THEN
    SELECT business_id INTO NEW.business_id FROM conversations WHERE id = NEW.conversation_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION set_business_id_from_pipeline()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.business_id IS NULL THEN
    SELECT business_id INTO NEW.business_id FROM pipelines WHERE id = NEW.pipeline_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION set_business_id_from_broadcast()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.business_id IS NULL THEN
    SELECT business_id INTO NEW.business_id FROM broadcasts WHERE id = NEW.broadcast_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION set_business_id_from_automation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.business_id IS NULL THEN
    SELECT business_id INTO NEW.business_id FROM automations WHERE id = NEW.automation_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION set_business_id_from_flow()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.business_id IS NULL THEN
    SELECT business_id INTO NEW.business_id FROM flows WHERE id = NEW.flow_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION set_business_id_from_flow_run()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.business_id IS NULL THEN
    SELECT business_id INTO NEW.business_id FROM flow_runs WHERE id = NEW.flow_run_id;
  END IF;
  RETURN NEW;
END;
$$;

-- ============================================================
-- 2. ADD COLUMN + INDEX + TRIGGER — "direct" tables (have user_id)
-- ============================================================

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_contacts_business_id ON contacts(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON contacts;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contacts FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE tags ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_tags_business_id ON tags(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON tags;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON tags FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE custom_fields ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_custom_fields_business_id ON custom_fields(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON custom_fields;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON custom_fields FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE contact_notes ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_contact_notes_business_id ON contact_notes(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON contact_notes;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contact_notes FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE conversations ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_conversations_business_id ON conversations(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON conversations;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON conversations FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE message_templates ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_message_templates_business_id ON message_templates(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON message_templates;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON message_templates FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE pipelines ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_pipelines_business_id ON pipelines(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON pipelines;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON pipelines FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE deals ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_deals_business_id ON deals(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON deals;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON deals FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE broadcasts ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_broadcasts_business_id ON broadcasts(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON broadcasts;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON broadcasts FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE automations ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_automations_business_id ON automations(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON automations;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON automations FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE automation_logs ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_automation_logs_business_id ON automation_logs(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON automation_logs;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON automation_logs FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE automation_pending_executions ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_automation_pending_executions_business_id ON automation_pending_executions(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON automation_pending_executions;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON automation_pending_executions FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE flows ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_flows_business_id ON flows(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON flows;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON flows FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE flow_runs ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_flow_runs_business_id ON flow_runs(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON flow_runs;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON flow_runs FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE contact_consent_events ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_contact_consent_events_business_id ON contact_consent_events(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON contact_consent_events;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contact_consent_events FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_webhook_events_business_id ON webhook_events(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON webhook_events;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON webhook_events FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE consent_settings ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_consent_settings_business_id ON consent_settings(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON consent_settings;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON consent_settings FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE button_responses ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_button_responses_business_id ON button_responses(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON button_responses;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON button_responses FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE app_media ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_app_media_business_id ON app_media(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON app_media;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON app_media FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

ALTER TABLE contact_coupons ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_contact_coupons_business_id ON contact_coupons(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON contact_coupons;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contact_coupons FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

-- ============================================================
-- 3. ADD COLUMN + INDEX + TRIGGER — "derived" tables (no user_id of
--    their own; business_id copied from the parent row)
-- ============================================================

ALTER TABLE contact_tags ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_contact_tags_business_id ON contact_tags(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON contact_tags;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contact_tags FOR EACH ROW EXECUTE FUNCTION set_business_id_from_contact();

ALTER TABLE contact_custom_values ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_contact_custom_values_business_id ON contact_custom_values(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON contact_custom_values;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contact_custom_values FOR EACH ROW EXECUTE FUNCTION set_business_id_from_contact();

ALTER TABLE pipeline_stages ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_pipeline_stages_business_id ON pipeline_stages(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON pipeline_stages;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON pipeline_stages FOR EACH ROW EXECUTE FUNCTION set_business_id_from_pipeline();

ALTER TABLE messages ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_messages_business_id ON messages(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON messages;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON messages FOR EACH ROW EXECUTE FUNCTION set_business_id_from_conversation();

ALTER TABLE message_reactions ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_message_reactions_business_id ON message_reactions(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON message_reactions;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON message_reactions FOR EACH ROW EXECUTE FUNCTION set_business_id_from_conversation();

ALTER TABLE broadcast_recipients ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_business_id ON broadcast_recipients(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON broadcast_recipients;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON broadcast_recipients FOR EACH ROW EXECUTE FUNCTION set_business_id_from_broadcast();

ALTER TABLE automation_steps ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_automation_steps_business_id ON automation_steps(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON automation_steps;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON automation_steps FOR EACH ROW EXECUTE FUNCTION set_business_id_from_automation();

ALTER TABLE flow_nodes ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_flow_nodes_business_id ON flow_nodes(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON flow_nodes;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON flow_nodes FOR EACH ROW EXECUTE FUNCTION set_business_id_from_flow();

ALTER TABLE flow_run_events ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES businesses(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_flow_run_events_business_id ON flow_run_events(business_id);
DROP TRIGGER IF EXISTS trg_set_business_id ON flow_run_events;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON flow_run_events FOR EACH ROW EXECUTE FUNCTION set_business_id_from_flow_run();

-- ============================================================
-- 4. Backfill existing rows — direct tables first (so the derived
--    tables' backfill below can copy an already-populated parent).
--    Ambiguous case (a user_id with more than one business_users row)
--    resolves the same deterministic way as the trigger above; there
--    should be none today (Phase 0 pilot = one business per user) —
--    scripts/check-business-id.ts is how you'd notice if that's wrong.
-- ============================================================

UPDATE contacts t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE tags t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE custom_fields t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE contact_notes t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE conversations t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE message_templates t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE pipelines t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE deals t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE broadcasts t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE automations t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE automation_logs t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE automation_pending_executions t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE flows t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE flow_runs t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE contact_consent_events t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE webhook_events t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL AND t.user_id IS NOT NULL;
UPDATE consent_settings t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE button_responses t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE app_media t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;
UPDATE contact_coupons t SET business_id = (SELECT bu.business_id FROM business_users bu WHERE bu.user_id = t.user_id ORDER BY bu.created_at ASC LIMIT 1) WHERE t.business_id IS NULL;

-- Derived tables — copy off the now-backfilled parent.
UPDATE contact_tags ct SET business_id = c.business_id FROM contacts c WHERE c.id = ct.contact_id AND ct.business_id IS NULL;
UPDATE contact_custom_values ccv SET business_id = c.business_id FROM contacts c WHERE c.id = ccv.contact_id AND ccv.business_id IS NULL;
UPDATE pipeline_stages ps SET business_id = p.business_id FROM pipelines p WHERE p.id = ps.pipeline_id AND ps.business_id IS NULL;
UPDATE messages m SET business_id = c.business_id FROM conversations c WHERE c.id = m.conversation_id AND m.business_id IS NULL;
UPDATE message_reactions mr SET business_id = c.business_id FROM conversations c WHERE c.id = mr.conversation_id AND mr.business_id IS NULL;
UPDATE broadcast_recipients br SET business_id = b.business_id FROM broadcasts b WHERE b.id = br.broadcast_id AND br.business_id IS NULL;
UPDATE automation_steps aps SET business_id = a.business_id FROM automations a WHERE a.id = aps.automation_id AND aps.business_id IS NULL;
UPDATE flow_nodes fn SET business_id = f.business_id FROM flows f WHERE f.id = fn.flow_id AND fn.business_id IS NULL;
UPDATE flow_run_events fre SET business_id = fr.business_id FROM flow_runs fr WHERE fr.id = fre.flow_run_id AND fre.business_id IS NULL;

-- ============================================================
-- 5. record_consent_event — now also stamps the audit row's
--    business_id off the contact it just updated (contacts.business_id
--    is populated by this point in the migration). No call-site change
--    needed in src/lib/contacts/consent.ts; the function signature is
--    unchanged.
-- ============================================================
CREATE OR REPLACE FUNCTION record_consent_event(
  p_contact_id UUID,
  p_event TEXT,
  p_source TEXT DEFAULT NULL,
  p_consent_text TEXT DEFAULT NULL,
  p_raw_message_id TEXT DEFAULT NULL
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
    consent_text = COALESCE(p_consent_text, consent_text),
    updated_at = NOW()
  WHERE id = p_contact_id
  RETURNING * INTO v_contact;

  IF v_contact.id IS NULL THEN
    RAISE EXCEPTION 'record_consent_event: contact % not found or not owned by caller', p_contact_id;
  END IF;

  INSERT INTO contact_consent_events (
    user_id, business_id, tenant_id, contact_id, event, source, consent_text, raw_message_id
  ) VALUES (
    v_contact.user_id, v_contact.business_id, v_contact.tenant_id, v_contact.id, p_event, p_source, p_consent_text, p_raw_message_id
  );

  RETURN v_contact;
END;
$$;

REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- ============================================================
-- 6. Transitional RLS — "business member OR the old user_id check".
--    Tables with no authenticated-facing policy today
--    (automation_pending_executions, webhook_events, and the
--    service-role-only tables from migrations 023/026/031/032) are
--    untouched — they stay service-role only.
-- ============================================================

-- -- direct tables: member OR auth.uid() = user_id --
DROP POLICY IF EXISTS "Users can manage own contacts" ON contacts;
CREATE POLICY "Users can manage own contacts" ON contacts FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own tags" ON tags;
CREATE POLICY "Users can manage own tags" ON tags FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own custom fields" ON custom_fields;
CREATE POLICY "Users can manage own custom fields" ON custom_fields FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own notes" ON contact_notes;
CREATE POLICY "Users can manage own notes" ON contact_notes FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own conversations" ON conversations;
CREATE POLICY "Users can manage own conversations" ON conversations FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own templates" ON message_templates;
CREATE POLICY "Users can manage own templates" ON message_templates FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own pipelines" ON pipelines;
CREATE POLICY "Users can manage own pipelines" ON pipelines FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own deals" ON deals;
CREATE POLICY "Users can manage own deals" ON deals FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own broadcasts" ON broadcasts;
CREATE POLICY "Users can manage own broadcasts" ON broadcasts FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own automations" ON automations;
CREATE POLICY "Users can manage own automations" ON automations FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can view own automation logs" ON automation_logs;
CREATE POLICY "Users can view own automation logs" ON automation_logs FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own flows" ON flows;
CREATE POLICY "Users can manage own flows" ON flows FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users see own flow runs" ON flow_runs;
CREATE POLICY "Users see own flow runs" ON flow_runs FOR SELECT
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users view own consent events" ON contact_consent_events;
CREATE POLICY "Users view own consent events" ON contact_consent_events FOR SELECT
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users append own consent events" ON contact_consent_events;
CREATE POLICY "Users append own consent events" ON contact_consent_events FOR INSERT
  WITH CHECK (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own consent settings" ON consent_settings;
CREATE POLICY "Users manage own consent settings" ON consent_settings FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own button responses" ON button_responses;
CREATE POLICY "Users can manage own button responses" ON button_responses FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own app_media" ON app_media;
CREATE POLICY "Users can manage own app_media" ON app_media FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own contact coupons" ON contact_coupons;
CREATE POLICY "Users can manage own contact coupons" ON contact_coupons FOR ALL
  USING (is_business_member(business_id) OR auth.uid() = user_id);

-- -- derived tables: member OR the original parent-join check --
DROP POLICY IF EXISTS "Users can manage contact tags" ON contact_tags;
CREATE POLICY "Users can manage contact tags" ON contact_tags FOR ALL
  USING (
    is_business_member(contact_tags.business_id)
    OR EXISTS (SELECT 1 FROM contacts WHERE contacts.id = contact_tags.contact_id AND contacts.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Users can manage custom values" ON contact_custom_values;
CREATE POLICY "Users can manage custom values" ON contact_custom_values FOR ALL
  USING (
    is_business_member(contact_custom_values.business_id)
    OR EXISTS (SELECT 1 FROM contacts WHERE contacts.id = contact_custom_values.contact_id AND contacts.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Users can manage pipeline stages" ON pipeline_stages;
CREATE POLICY "Users can manage pipeline stages" ON pipeline_stages FOR ALL
  USING (
    is_business_member(pipeline_stages.business_id)
    OR EXISTS (SELECT 1 FROM pipelines WHERE pipelines.id = pipeline_stages.pipeline_id AND pipelines.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Users can view own messages" ON messages;
CREATE POLICY "Users can view own messages" ON messages FOR ALL
  USING (
    is_business_member(messages.business_id)
    OR EXISTS (SELECT 1 FROM conversations WHERE conversations.id = messages.conversation_id AND conversations.user_id = auth.uid())
  );
-- "Service role can insert messages" (migration 001) is untouched.

DROP POLICY IF EXISTS "Users can manage broadcast recipients" ON broadcast_recipients;
CREATE POLICY "Users can manage broadcast recipients" ON broadcast_recipients FOR ALL
  USING (
    is_business_member(broadcast_recipients.business_id)
    OR EXISTS (SELECT 1 FROM broadcasts WHERE broadcasts.id = broadcast_recipients.broadcast_id AND broadcasts.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Users can manage steps of own automations" ON automation_steps;
CREATE POLICY "Users can manage steps of own automations" ON automation_steps FOR ALL
  USING (
    is_business_member(automation_steps.business_id)
    OR EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND a.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Users manage nodes on their flows" ON flow_nodes;
CREATE POLICY "Users manage nodes on their flows" ON flow_nodes FOR ALL
  USING (
    is_business_member(flow_nodes.business_id)
    OR EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND f.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Users see events on their runs" ON flow_run_events;
CREATE POLICY "Users see events on their runs" ON flow_run_events FOR SELECT
  USING (
    is_business_member(flow_run_events.business_id)
    OR EXISTS (SELECT 1 FROM flow_runs r WHERE r.id = flow_run_events.flow_run_id AND r.user_id = auth.uid())
  );

-- message_reactions: 4 policies. The membership/user_id swap only
-- replaces the "does this reaction belong to a conversation I can
-- see" half of each check — the actor_type='agent' AND actor_id =
-- auth.uid() half (DELETE/UPDATE) is an in-tenant authorization rule,
-- not a tenant-isolation one, and is untouched.
DROP POLICY IF EXISTS "Users see reactions on their conversations" ON message_reactions;
CREATE POLICY "Users see reactions on their conversations" ON message_reactions FOR SELECT
  USING (
    is_business_member(message_reactions.business_id)
    OR EXISTS (SELECT 1 FROM conversations c WHERE c.id = message_reactions.conversation_id AND c.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Users insert reactions on their conversations" ON message_reactions;
CREATE POLICY "Users insert reactions on their conversations" ON message_reactions FOR INSERT
  WITH CHECK (
    is_business_member(message_reactions.business_id)
    OR EXISTS (SELECT 1 FROM conversations c WHERE c.id = message_reactions.conversation_id AND c.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Users delete their own agent reactions" ON message_reactions;
CREATE POLICY "Users delete their own agent reactions" ON message_reactions FOR DELETE
  USING (
    actor_type = 'agent'
    AND actor_id = auth.uid()
    AND (
      is_business_member(message_reactions.business_id)
      OR EXISTS (SELECT 1 FROM conversations c WHERE c.id = message_reactions.conversation_id AND c.user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "Users update their own agent reactions" ON message_reactions;
CREATE POLICY "Users update their own agent reactions" ON message_reactions FOR UPDATE
  USING (
    actor_type = 'agent'
    AND actor_id = auth.uid()
    AND (
      is_business_member(message_reactions.business_id)
      OR EXISTS (SELECT 1 FROM conversations c WHERE c.id = message_reactions.conversation_id AND c.user_id = auth.uid())
    )
  );
