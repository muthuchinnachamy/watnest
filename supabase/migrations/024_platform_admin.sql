-- ============================================================
-- 024_platform_admin.sql — platform-admin cross-business view.
--
-- Lets a platform operator (role='admin' on their own profiles row —
-- the column already existed, unused, since migration 001) see every
-- business/whatsapp_accounts row, not just the ones they're a member
-- of. Gated by a SECURITY DEFINER helper (same pattern as
-- is_business_member in migration 023) so the admin check itself
-- doesn't need its own policy to avoid recursion.
--
-- Scope: only extends SELECT on businesses/business_users/
-- whatsapp_accounts. contacts/conversations stay untouched — the
-- admin UI gets per-business contact/conversation counts through a
-- server-side API route using the service-role client with its own
-- explicit admin check, not by loosening contacts' RLS.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_role_check CHECK (role IN ('user', 'admin'));

CREATE OR REPLACE FUNCTION is_platform_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE user_id = auth.uid() AND role = 'admin');
$$;

DROP POLICY IF EXISTS "Admins can view all businesses" ON businesses;
CREATE POLICY "Admins can view all businesses" ON businesses
  FOR SELECT USING (is_platform_admin());

DROP POLICY IF EXISTS "Admins can view all business_users" ON business_users;
CREATE POLICY "Admins can view all business_users" ON business_users
  FOR SELECT USING (is_platform_admin());

DROP POLICY IF EXISTS "Admins can view all whatsapp_accounts" ON whatsapp_accounts;
CREATE POLICY "Admins can view all whatsapp_accounts" ON whatsapp_accounts
  FOR SELECT USING (is_platform_admin());

-- One-off: mark the pilot's own account (today's sole real business
-- owner) as platform admin.
UPDATE profiles SET role = 'admin' WHERE user_id = '32502402-d439-40ea-a5d8-4e54dffbaf06';
