-- ============================================================
-- 054_support_sessions.sql — P0 admin/client management Part G:
-- "Open as support (read-only)" start/stop tracking. No session
-- impersonation and no password access (item 3) — a support session
-- never changes who the platform admin is signed in as; it's purely
-- a record of "this admin is looking at this business's data right
-- now, until it expires." The actual read-only guarantee comes from
-- the Support view's API routes being platform-admin-gated,
-- read-only endpoints (src/app/api/admin/support-view/*) — not from
-- this table, which is an audit/UX record, not an access-control gate.
--
-- RLS enabled with no policies: every access goes through a
-- service-role route with its own explicit admin check (migration
-- 024's convention), so there is nothing for authenticated/anon
-- roles to be granted here.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS support_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  admin_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  admin_email TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_support_sessions_business_id ON support_sessions(business_id);

ALTER TABLE support_sessions ENABLE ROW LEVEL SECURITY;

COMMIT;
