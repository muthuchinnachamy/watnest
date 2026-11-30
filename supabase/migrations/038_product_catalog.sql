-- ============================================================
-- 038_product_catalog.sql — Phase 0 demo: WhatsApp product catalog
-- (dress shop), English + Tamil. docs/phase0/DEMO_CATALOG_FLOW.md.
--
-- New tables (post-034, so these ship with the final business_id +
-- is_business_member() RLS shape directly — no legacy user_id-only
-- policy to migrate away from):
--   - product_categories: per-business category list (key, EN/TA name,
--     sort order). Kept as its own table (not a JSON column) so the
--     catalog webhook and a future Settings > Catalog UI can both
--     query/edit it the same way products already need to be queried.
--   - products: the catalog itself.
--   - product_enquiries: one row per customer action (interested /
--     ask_details / visit_shop / hold / talk_to_shop) tapped on a
--     product card — this is what the /enquiries dashboard reads.
--
-- businesses gains latitude/longitude/address/hours_text (the "Visit
-- shop" action needs a real location to send) and contacts gains
-- language (sticky EN/TA choice, Step 1 of the flow) and
-- bot_paused_until (ask_details / talk_to_shop hand the conversation
-- to a human for 2 hours).
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ============================================================
-- businesses: location + hours for the "Visit shop" action.
-- ============================================================
ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS hours_text TEXT;

-- ============================================================
-- contacts: sticky language choice + bot-pause-for-human-reply.
-- ============================================================
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS language TEXT CHECK (language IN ('en', 'ta')),
  ADD COLUMN IF NOT EXISTS bot_paused_until TIMESTAMPTZ;

-- ============================================================
-- PRODUCT_CATEGORIES
-- ============================================================
CREATE TABLE IF NOT EXISTS product_categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  name_en TEXT NOT NULL,
  name_ta TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, key)
);

CREATE INDEX IF NOT EXISTS idx_product_categories_business ON product_categories(business_id);

ALTER TABLE product_categories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members can manage product categories" ON product_categories;
CREATE POLICY "Members can manage product categories" ON product_categories FOR ALL
  USING (is_business_member(business_id));

-- ============================================================
-- PRODUCTS
-- ============================================================
CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  category_key TEXT NOT NULL,
  name_en TEXT NOT NULL,
  name_ta TEXT NOT NULL,
  description_en TEXT,
  description_ta TEXT,
  mrp INTEGER NOT NULL CHECK (mrp >= 0),
  offer_price INTEGER NOT NULL CHECK (offer_price >= 0),
  colours TEXT,
  image_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_business ON products(business_id);
CREATE INDEX IF NOT EXISTS idx_products_business_category ON products(business_id, category_key);

ALTER TABLE products ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members can manage products" ON products;
CREATE POLICY "Members can manage products" ON products FOR ALL
  USING (is_business_member(business_id));

-- ============================================================
-- PRODUCT_ENQUIRIES — one row per customer tap on a product card.
-- ============================================================
CREATE TABLE IF NOT EXISTS product_enquiries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  product_id UUID REFERENCES products(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN ('interested', 'ask_details', 'visit_shop', 'hold', 'talk_to_shop')),
  language TEXT NOT NULL CHECK (language IN ('en', 'ta')),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_enquiries_business ON product_enquiries(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_product_enquiries_contact ON product_enquiries(contact_id, created_at DESC);

ALTER TABLE product_enquiries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members can manage product enquiries" ON product_enquiries;
CREATE POLICY "Members can manage product enquiries" ON product_enquiries FOR ALL
  USING (is_business_member(business_id));

-- The /enquiries dashboard (section 4) is realtime-subscribed so a tap
-- landing from the webhook shows up live, same pattern as
-- button_responses (migration 020).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'product_enquiries'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE product_enquiries;
  END IF;
END $$;

-- ============================================================
-- Storage: product-images bucket. Public (Meta's servers fetch the
-- image by public link when we send a catalog product card), path
-- convention product-images/{business_id}/<file> — write access is
-- restricted to members of that business, same shape as
-- broadcast-images (migration 019) but business-scoped instead of
-- user-scoped since a product can be managed by any member.
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'product-images',
  'product-images',
  TRUE,
  5242880, -- 5 MB
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Product images are publicly readable" ON storage.objects;
CREATE POLICY "Product images are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS "Members can upload product images" ON storage.objects;
CREATE POLICY "Members can upload product images"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'product-images'
    AND is_business_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Members can update product images" ON storage.objects;
CREATE POLICY "Members can update product images"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'product-images'
    AND is_business_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Members can delete product images" ON storage.objects;
CREATE POLICY "Members can delete product images"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'product-images'
    AND is_business_member(((storage.foldername(name))[1])::uuid)
  );
