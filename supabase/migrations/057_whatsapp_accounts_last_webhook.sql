-- ============================================================
-- 057_whatsapp_accounts_last_webhook.sql — webhook diagnostics
-- (STATUS.md open item 1): lets the admin debug panel show "last
-- webhook received" per WhatsApp account, not just per business —
-- a business with more than one connected number needs to see which
-- specific account has gone quiet.
--
-- Written only by the service-role webhook route
-- (resolveBusinessForPhoneNumber in src/app/api/whatsapp/webhook/route.ts)
-- on every successfully-routed inbound event (message or status), so
-- no RLS/grant change is needed beyond the column existing — it's
-- read only through the admin debug API (service role) for now.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

ALTER TABLE whatsapp_accounts ADD COLUMN IF NOT EXISTS last_webhook_at TIMESTAMPTZ;

COMMIT;
