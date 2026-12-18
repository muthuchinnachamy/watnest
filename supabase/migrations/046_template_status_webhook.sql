-- 046_template_status_webhook.sql — the webhook's
-- message_template_status_update handler (src/lib/whatsapp/template-status-webhook.ts)
-- needs two statuses the original CHECK constraint never had (Meta
-- sends PAUSED/DISABLED/PENDING_DELETION as distinct template
-- lifecycle states, previously collapsed into 'Rejected'/'Pending' by
-- the sync route's lossy normalizeStatus — now shared and exact
-- between sync and the webhook), plus a quality_score column for
-- message_template_quality_update.

ALTER TABLE message_templates DROP CONSTRAINT IF EXISTS message_templates_status_check;
ALTER TABLE message_templates ADD CONSTRAINT message_templates_status_check
  CHECK (status IN ('Draft', 'Pending', 'Approved', 'Rejected', 'Paused', 'Disabled', 'Pending_deletion'));

ALTER TABLE message_templates ADD COLUMN IF NOT EXISTS quality_score TEXT
  CHECK (quality_score IN ('GREEN', 'YELLOW', 'RED', 'UNKNOWN'));
