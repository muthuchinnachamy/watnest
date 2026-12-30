-- ============================================================
-- 062_business_assets_storage.sql — Part D3's UPI QR image upload.
--
-- D3's other new fields (UPI ID text, store address/maps link/
-- timings, delivery areas, real-estate budget/location lists) need
-- no schema change at all — they live in businesses.pack_settings
-- (migration 061's JSONB column, added for exactly this: "per-
-- business editable location/budget/delivery-area lists and UPI
-- details", flagged as a Part C/D gap). Only the QR *image* needs a
-- real storage location; its public URL is then just another
-- pack_settings value (upiQrAssetUrl).
--
-- Bucket is business-scoped, mirroring product-images (migration
-- 038) exactly: path convention business-assets/{business_id}/<file>,
-- public (so a flow's send_media node or a template header can
-- reference the URL directly), write restricted to business members.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'business-assets',
  'business-assets',
  TRUE,
  5242880, -- 5 MB
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Business assets are publicly readable" ON storage.objects;
CREATE POLICY "Business assets are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'business-assets');

DROP POLICY IF EXISTS "Members can upload business assets" ON storage.objects;
CREATE POLICY "Members can upload business assets"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'business-assets'
    AND is_business_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Members can update business assets" ON storage.objects;
CREATE POLICY "Members can update business assets"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'business-assets'
    AND is_business_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Members can delete business assets" ON storage.objects;
CREATE POLICY "Members can delete business assets"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'business-assets'
    AND is_business_member(((storage.foldername(name))[1])::uuid)
  );

COMMIT;
