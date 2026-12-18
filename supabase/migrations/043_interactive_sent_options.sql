-- ============================================================
-- 043_interactive_sent_options.sql — persist the button/list option
-- labels on an OUTBOUND interactive message (sender_type='bot'),
-- not just its body text.
--
-- Prod-readiness audit finding: the inbox bubble showed the same
-- "Button reply" affordance for an outbound bot-sent interactive
-- message (the bot offering buttons/a list) as for a real inbound
-- customer tap on one — confusing for agents reading the thread, and
-- there was no way to even render the offered options since they
-- were never stored, only the body text (src/lib/flows/meta-send.ts,
-- src/lib/automations/meta-send.ts). NULL for every pre-existing row
-- and for inbound messages (content_type='interactive',
-- sender_type='customer') — those already carry the tapped title in
-- content_text (migration 010) and need no options array.
--
-- Idempotent — safe to re-run, including after a partial failure.
-- ============================================================

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS interactive_options JSONB;
