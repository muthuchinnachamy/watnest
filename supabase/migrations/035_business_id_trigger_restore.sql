-- ============================================================
-- 035_business_id_trigger_restore.sql — fixes a production
-- regression introduced by 034_business_id_finalize.sql.
--
-- 034's header claimed "app code sets business_id explicitly now
-- (code cutover, done before this migration was written)" and, on
-- that belief, made business_id NOT NULL on 29 tables and DROPPED
-- the BEFORE INSERT fallback triggers 033 had put in place during
-- the transition.
--
-- That belief was wrong. A regression run (docs/Phase0/REGRESSION_M1.md
-- Part A) caught the first symptom — insert_inbound_message() (migration
-- 014, a SQL RPC, never touched by the "cutover") inserts into `messages`
-- without business_id at all, so EVERY inbound WhatsApp message started
-- failing with a NOT NULL violation the moment 034 landed, short-circuiting
-- the webhook handler before any QR/coupon/automation logic ever runs.
--
-- A follow-up code audit found the cutover was incomplete across a much
-- wider surface — every service-role write path that only had a `userId`
-- or a parent row id in scope, never a `businessId` variable, still
-- relied on the now-deleted trigger:
--   - src/lib/automations/meta-send.ts: every bot-sent message (`messages`)
--   - src/lib/automations/engine.ts: automation_logs, automation_pending_executions,
--     contact_tags (add_tag step), deals (create_deal step)
--   - src/lib/flows/engine.ts: flow_runs, flow_run_events, contact_tags (set_tag node)
--   - src/lib/flows/meta-send.ts: messages (bot-sent, 2 call sites)
--   - src/lib/broadcasts/button-actions.ts: button_responses, pipelines,
--     pipeline_stages (x2), deals
--   - src/app/api/flows/cron/route.ts: flow_run_events (timeout)
--   - src/app/api/whatsapp/webhook/route.ts: webhook_events (both
--     logWebhookEvent and recordUnroutedEvent), message_reactions
--   - src/lib/contacts/qr-optin-webhook.ts, demo-greeting-webhook.ts:
--     contact_tags upserts
--   - src/app/api/whatsapp/broadcast/route.ts (authenticated, not
--     service-role, but the same gap): broadcast_recipients
--
-- Rather than chase business_id through every one of those call sites
-- (high regression risk, and this audit already proves that approach
-- misses cases), this migration restores the exact 8 trigger functions
-- 034 dropped and re-attaches them to the same 29 tables. business_id
-- stays NOT NULL everywhere it already was — the trigger only fills
-- NEW.business_id when a caller left it NULL, so an already-correct
-- explicit value (e.g. qr-optin-webhook.ts's contact_coupons insert)
-- is never overridden. This is strictly additive safety, not a revert
-- of 034's tenant-boundary goal.
--
-- insert_inbound_message() is fixed differently, as specifically asked:
-- it now takes p_business_id explicitly (resolved in the webhook from
-- whatsapp_accounts by phone_number_id, which it already has in hand)
-- rather than relying on the trigger fallback — though the trigger
-- stays attached to `messages` regardless, as the safety net for every
-- other messages-inserting path (meta-send.ts) that still only has a
-- conversation id.
--
-- webhook_events is a special case: `recordUnroutedEvent` (Phase 1,
-- migration 023 — "never drop an event silently") legitimately has NO
-- business to attach to by definition — an unrouted phone_number_id
-- matches no whatsapp_accounts row, so there's nothing for either the
-- old trigger or business_users to resolve. Migration 034's NOT NULL
-- was incompatible with this and was only made to pass by deleting the
-- 4 real "unrouted" rows that contradicted it (see 034's own header).
-- Fixed here by reverting business_id to nullable on webhook_events
-- specifically, with a CHECK that still requires it for every row that
-- isn't explicitly the unrouted case.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

-- ============================================================
-- 1. Restore the 8 trigger functions 034 dropped (identical bodies
--    to 033_business_id_scoping.sql).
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
-- 2. Re-attach trg_set_business_id — same 29 tables, same mapping
--    (direct tables -> from_user_id; derived tables -> from parent).
-- ============================================================

-- -- direct tables (have user_id) --
DROP TRIGGER IF EXISTS trg_set_business_id ON contacts;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contacts FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON tags;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON tags FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON custom_fields;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON custom_fields FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON contact_notes;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contact_notes FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON conversations;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON conversations FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON message_templates;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON message_templates FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON pipelines;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON pipelines FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON deals;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON deals FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON broadcasts;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON broadcasts FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON automations;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON automations FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON automation_logs;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON automation_logs FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON automation_pending_executions;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON automation_pending_executions FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON flows;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON flows FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON flow_runs;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON flow_runs FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON contact_consent_events;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contact_consent_events FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON webhook_events;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON webhook_events FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON consent_settings;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON consent_settings FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON button_responses;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON button_responses FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON app_media;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON app_media FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

DROP TRIGGER IF EXISTS trg_set_business_id ON contact_coupons;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contact_coupons FOR EACH ROW EXECUTE FUNCTION set_business_id_from_user_id();

-- -- derived tables (no user_id of their own; copy off the parent) --
DROP TRIGGER IF EXISTS trg_set_business_id ON contact_tags;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contact_tags FOR EACH ROW EXECUTE FUNCTION set_business_id_from_contact();

DROP TRIGGER IF EXISTS trg_set_business_id ON contact_custom_values;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON contact_custom_values FOR EACH ROW EXECUTE FUNCTION set_business_id_from_contact();

DROP TRIGGER IF EXISTS trg_set_business_id ON pipeline_stages;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON pipeline_stages FOR EACH ROW EXECUTE FUNCTION set_business_id_from_pipeline();

DROP TRIGGER IF EXISTS trg_set_business_id ON messages;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON messages FOR EACH ROW EXECUTE FUNCTION set_business_id_from_conversation();

DROP TRIGGER IF EXISTS trg_set_business_id ON message_reactions;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON message_reactions FOR EACH ROW EXECUTE FUNCTION set_business_id_from_conversation();

DROP TRIGGER IF EXISTS trg_set_business_id ON broadcast_recipients;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON broadcast_recipients FOR EACH ROW EXECUTE FUNCTION set_business_id_from_broadcast();

DROP TRIGGER IF EXISTS trg_set_business_id ON automation_steps;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON automation_steps FOR EACH ROW EXECUTE FUNCTION set_business_id_from_automation();

DROP TRIGGER IF EXISTS trg_set_business_id ON flow_nodes;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON flow_nodes FOR EACH ROW EXECUTE FUNCTION set_business_id_from_flow();

DROP TRIGGER IF EXISTS trg_set_business_id ON flow_run_events;
CREATE TRIGGER trg_set_business_id BEFORE INSERT ON flow_run_events FOR EACH ROW EXECUTE FUNCTION set_business_id_from_flow_run();

-- ============================================================
-- 3. insert_inbound_message — explicit p_business_id, resolved in
--    the webhook from whatsapp_accounts by phone_number_id (it's
--    already in `routed.businessId` there, nothing new to look up).
--    The trigger above stays attached to `messages` as the safety
--    net for every OTHER messages-inserting path (meta-send.ts)
--    that still only has a conversation id, not a business id.
-- ============================================================
DROP FUNCTION IF EXISTS insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT);

CREATE OR REPLACE FUNCTION insert_inbound_message(
  p_conversation_id UUID,
  p_content_type TEXT,
  p_content_text TEXT,
  p_media_url TEXT,
  p_message_id TEXT,
  p_created_at TIMESTAMPTZ,
  p_reply_to_message_id UUID,
  p_interactive_reply_id TEXT,
  p_business_id UUID
)
RETURNS messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row messages;
BEGIN
  INSERT INTO messages (
    conversation_id, sender_type, content_type, content_text, media_url,
    message_id, status, created_at, reply_to_message_id, interactive_reply_id, business_id
  ) VALUES (
    p_conversation_id, 'customer', p_content_type, p_content_text, p_media_url,
    p_message_id, 'delivered', p_created_at, p_reply_to_message_id, p_interactive_reply_id, p_business_id
  )
  ON CONFLICT (message_id) WHERE message_id IS NOT NULL DO NOTHING
  RETURNING * INTO v_row;

  -- v_row stays NULL (every field) when the ON CONFLICT branch fired
  -- (zero rows affected) — callers check `data?.id` to tell a fresh
  -- insert from a duplicate.
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT, UUID) TO authenticated, service_role;

-- ============================================================
-- 4. webhook_events — business_id nullable again, but required for
--    every row except the documented unrouted-event case.
-- ============================================================
ALTER TABLE webhook_events ALTER COLUMN business_id DROP NOT NULL;

ALTER TABLE webhook_events DROP CONSTRAINT IF EXISTS webhook_events_business_id_check;
ALTER TABLE webhook_events ADD CONSTRAINT webhook_events_business_id_check
  CHECK (business_id IS NOT NULL OR status = 'unrouted');

COMMIT;
