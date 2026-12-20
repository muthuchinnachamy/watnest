-- consent_settings already carries business_id NOT NULL (migration
-- 033/034), but the table's only UNIQUE constraint is still the
-- original UNIQUE(user_id) from migration 015. Application code
-- (src/lib/business/offers.ts, consent-settings-panel.tsx,
-- qr-optin-panel.tsx) now upserts onConflict: 'business_id' instead
-- of 'user_id' — one row per business, editable by any business_users
-- member, not one row per individual user — so Postgres needs a
-- matching UNIQUE constraint on business_id for that upsert to work.

-- Dedup first: if more than one business_users member separately
-- upserted their own consent_settings row before this fix (each under
-- their own user_id), those are genuinely duplicate business-wide
-- settings for the same business, not distinct data — keep only the
-- most-recently-updated one per business_id.
DELETE FROM consent_settings cs
USING consent_settings newer
WHERE newer.business_id = cs.business_id
  AND newer.id <> cs.id
  AND (newer.updated_at, newer.id) > (cs.updated_at, cs.id);

ALTER TABLE consent_settings DROP CONSTRAINT IF EXISTS consent_settings_user_id_key;
ALTER TABLE consent_settings ADD CONSTRAINT consent_settings_business_id_key UNIQUE (business_id);
