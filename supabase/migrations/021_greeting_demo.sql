-- ============================================================
-- 021_greeting_demo.sql — greeting auto-reply with demo video
--
-- A customer texting "Hi"/"Hello"/"Demo"/an "OFFERS..." QR code gets
-- a welcome text + a 30s demo video (Meta media, cached and reused
-- across sends). This migration adds:
--   - app_media: generic cache of an uploaded Meta media id, keyed by
--     a short string (key='demo_video' for this feature) so a future
--     second video/image doesn't need its own table.
--   - contacts.last_demo_sent_at: per-contact 24h throttle for the
--     video send (repeated "Hi" within the window gets a short text
--     reply instead of resending the video).
--   - public-assets storage bucket: fallback delivery via a public
--     link when the Meta media upload fails or has never run yet.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS last_demo_sent_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS app_media (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id UUID,
  key TEXT NOT NULL,
  media_id TEXT NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, key)
);

ALTER TABLE app_media ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own app_media" ON app_media;
CREATE POLICY "Users can manage own app_media" ON app_media
  FOR ALL USING (auth.uid() = user_id);

-- public-assets: fallback hosting for the demo video (and any future
-- send-by-link asset) when the cached Meta media id is unavailable.
-- Public read (Meta fetches the link itself, unauthenticated);
-- write is via the service-role upload script only, so no
-- foldername(auth.uid()) convention is needed here.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'public-assets',
  'public-assets',
  TRUE,
  16777216, -- 16 MB — Meta's own video size cap
  ARRAY['video/mp4', 'image/png', 'image/jpeg']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "public-assets are publicly readable" ON storage.objects;
CREATE POLICY "public-assets are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'public-assets');

DROP POLICY IF EXISTS "Authenticated users can manage public-assets" ON storage.objects;
CREATE POLICY "Authenticated users can manage public-assets"
  ON storage.objects FOR ALL
  USING (bucket_id = 'public-assets' AND auth.role() = 'authenticated')
  WITH CHECK (bucket_id = 'public-assets' AND auth.role() = 'authenticated');
