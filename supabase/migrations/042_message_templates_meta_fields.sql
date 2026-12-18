-- 042_message_templates_meta_fields.sql — "New Template" now actually
-- submits to Meta (POST /{waba_id}/message_templates) instead of only
-- writing a local Draft row. Two fields the old local-only flow never
-- needed: the Meta-assigned template id (so a later status refresh —
-- sync — can be certain it's talking about the same template even if
-- the user later renames their local copy) and the rejection reason
-- Meta returns once a human reviewer rejects it.

ALTER TABLE message_templates ADD COLUMN IF NOT EXISTS meta_template_id TEXT;
ALTER TABLE message_templates ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
