-- ============================================================
-- 015_consent_keywords.sql — Built-in STOP/START keyword settings
--
-- Two additions in support of T3 (webhook-level opt-out/opt-in
-- keywords, English + Tamil). The 'keyword' consent source itself
-- (and the matching contact_consent_events CHECK) is defined
-- directly in 013_contact_consent.sql — that migration hadn't been
-- applied anywhere yet when T3 needed it, so the allowed-value list
-- was corrected at the source rather than loosened here.
--
--   1. whatsapp_config.business_name — per T3's requirement that the
--      shop display name used in confirmation replies ("You're
--      unsubscribed from {shop} offers") comes from whatsapp_config
--      or the profile. This is the "or add it if missing" column;
--      the webhook falls back to profiles.full_name, then a generic
--      string, when this is NULL (see
--      src/lib/contacts/consent-settings.ts).
--
--   2. consent_settings — per-user overrides for the keyword lists
--      and reply texts, editable from Settings → Consent. Empty
--      array / NULL column means "use the platform default" (see
--      DEFAULT_CONSENT_KEYWORDS / DEFAULT_CONSENT_REPLIES in
--      src/lib/contacts/consent-keywords.ts and consent-settings.ts)
--      — this migration does not duplicate those defaults in SQL.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. whatsapp_config.business_name
-- ============================================================
ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS business_name TEXT;

-- ============================================================
-- 2. consent_settings
-- ============================================================
CREATE TABLE IF NOT EXISTS consent_settings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id UUID,
  -- Empty array ([]) means "use the platform default" — not NULL,
  -- so a plain upsert from the Settings UI never has to special-case
  -- clearing a field back to the default.
  opt_out_keywords TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  opt_in_keywords TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  opt_out_reply_en TEXT,
  opt_out_reply_ta TEXT,
  opt_in_reply_en TEXT,
  opt_in_reply_ta TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id)
);

ALTER TABLE consent_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage own consent settings" ON consent_settings;
CREATE POLICY "Users manage own consent settings" ON consent_settings FOR ALL
  USING (auth.uid() = user_id);

DROP TRIGGER IF EXISTS set_updated_at ON consent_settings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON consent_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
