-- ============================================================
-- 026_business_roles_admin.sql — M1-2: super-admin, business
-- creation, owner/staff invite.
--
-- Decision (replaces migration 024's profiles.role='admin' flag):
-- platform admin is determined at the application layer from the
-- PLATFORM_ADMIN_EMAILS env var (see src/lib/admin/platform-admin.ts),
-- not a DB column. Migration 024's is_platform_admin()/RLS policies
-- are left in place (harmless, unused by the app going forward) since
-- old migrations are never edited — new admin API routes do their own
-- email check and read cross-business data with the service-role
-- client instead of relying on those policies.
--
-- business_users.role is tightened from ('owner','admin','member') to
-- ('owner','staff') per the M1-2 spec: owner (full access incl.
-- settings/billing) vs staff (inbox, contacts, redeem only).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ------------------------------------------------------------
-- business_users: owner | staff only
-- ------------------------------------------------------------
UPDATE business_users SET role = 'staff' WHERE role NOT IN ('owner', 'staff');

ALTER TABLE business_users DROP CONSTRAINT IF EXISTS business_users_role_check;
ALTER TABLE business_users ADD CONSTRAINT business_users_role_check
  CHECK (role IN ('owner', 'staff'));

-- ------------------------------------------------------------
-- businesses: fields needed by /admin/businesses (create + list)
-- ------------------------------------------------------------
ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS type TEXT CHECK (type IN ('dress', 'grocery', 'restaurant', 'builder', 'other')),
  ADD COLUMN IF NOT EXISTS city TEXT,
  ADD COLUMN IF NOT EXISTS logo_url TEXT,
  ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'starter' CHECK (plan IN ('starter', 'growth', 'pro')),
  ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'trial' CHECK (status IN ('trial', 'active', 'paused'));

-- ------------------------------------------------------------
-- BUSINESS_INVITES — pending owner/staff invites. No authenticated
-- policy: created and read only by admin/owner API routes through the
-- service-role client, which does its own email/membership check (same
-- pattern as whatsapp_accounts' token columns).
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS business_invites (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT,
  phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('owner', 'staff')),
  invited_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  invited_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_business_invites_business ON business_invites(business_id);

ALTER TABLE business_invites ENABLE ROW LEVEL SECURITY;
-- No policies for `authenticated` — service role only.

-- ------------------------------------------------------------
-- AUDIT_LOG — every admin action (business create, impersonate/view,
-- invite). Platform-admin-only, read through /api/admin/* routes with
-- their own email check, never through RLS.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  admin_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  admin_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_business_id UUID REFERENCES businesses(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_business ON audit_log(target_business_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC);

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
-- No policies for `authenticated` — service role only.

-- ------------------------------------------------------------
-- BUSINESS-LOGOS storage bucket (public read; writes are always via
-- the service-role admin API route, never a client-side upload, so no
-- authenticated INSERT/UPDATE policy is needed).
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'business-logos',
  'business-logos',
  TRUE,
  2097152, -- 2 MB
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Business logos are publicly readable" ON storage.objects;
CREATE POLICY "Business logos are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'business-logos');
