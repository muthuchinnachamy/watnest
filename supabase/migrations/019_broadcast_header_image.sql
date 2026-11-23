-- ============================================================
-- 019_broadcast_header_image.sql — T7: IMAGE header templates
--
-- 1. broadcasts gains two columns for the image chosen at send time
--    (a template's header_type='image' just means "this template
--    needs an image header" — which actual image to send is picked
--    per-broadcast in the wizard, not baked into the template):
--      - header_image_url: the Supabase Storage public URL. Kept for
--        preview/history (the detail page, re-sends, support).
--      - header_media_id: the Meta media handle returned by
--        POST /{phone_number_id}/media, uploaded ONCE at broadcast
--        creation time (src/app/api/whatsapp/broadcast/route.ts) and
--        reused for every recipient's send — avoids re-uploading the
--        same image thousands of times and avoids Meta having to
--        re-fetch an external link per recipient.
--
-- 2. New public Storage bucket `broadcast-images`, mirroring the
--    `avatars` bucket's pattern (migration 008): public (Meta's
--    servers need to fetch header_image_url over plain HTTPS when we
--    pass it as image.link instead of a media id — e.g. for a preview
--    fetch), 5 MB cap, jpeg/png only per spec. Path convention:
--      broadcast-images/{auth.uid()}/<timestamp>-<filename>
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE broadcasts
  ADD COLUMN IF NOT EXISTS header_image_url TEXT,
  ADD COLUMN IF NOT EXISTS header_media_id TEXT;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'broadcast-images',
  'broadcast-images',
  TRUE,
  5242880, -- 5 MB
  ARRAY['image/png', 'image/jpeg']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Broadcast images are publicly readable" ON storage.objects;
CREATE POLICY "Broadcast images are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'broadcast-images');

DROP POLICY IF EXISTS "Users can upload their own broadcast images" ON storage.objects;
CREATE POLICY "Users can upload their own broadcast images"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'broadcast-images'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Users can update their own broadcast images" ON storage.objects;
CREATE POLICY "Users can update their own broadcast images"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'broadcast-images'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "Users can delete their own broadcast images" ON storage.objects;
CREATE POLICY "Users can delete their own broadcast images"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'broadcast-images'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );
