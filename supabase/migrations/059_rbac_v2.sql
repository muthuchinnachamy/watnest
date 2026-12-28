-- ============================================================
-- 059_rbac_v2.sql — RBAC v2: owner / manager / staff.
--
-- Adds 'manager' between owner and staff (src/lib/auth/permissions.ts
-- is the single permission matrix; business_users.role is still the
-- only source of truth for who holds which role — no parallel
-- column). RLS stays membership-based (is_business_member) — role-
-- level restrictions are enforced in the app layer via can(), same
-- pattern as today's owner-only checks.
--
-- businesses.staff_see_all_chats: when false, a 'staff' viewer's
-- inbox is limited to conversations assigned to them (conversations.
-- assigned_agent_id, already in use by the inbox "Assign to" feature
-- — no new column) or unassigned. Defaults true (today's behavior:
-- every member sees every conversation).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE business_users DROP CONSTRAINT IF EXISTS business_users_role_check;
ALTER TABLE business_users ADD CONSTRAINT business_users_role_check
  CHECK (role IN ('owner', 'manager', 'staff'));

ALTER TABLE business_invites DROP CONSTRAINT IF EXISTS business_invites_role_check;
ALTER TABLE business_invites ADD CONSTRAINT business_invites_role_check
  CHECK (role IN ('owner', 'manager', 'staff'));

ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS staff_see_all_chats BOOLEAN NOT NULL DEFAULT true;
