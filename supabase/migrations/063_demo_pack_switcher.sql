-- ============================================================
-- 063_demo_pack_switcher.sql — let one WhatsApp number (HomeButton's
-- own demo/pilot number) demo any of the 5 industry packs on
-- request, without overloading each pack's own `first_message`
-- trigger (an active run always wins over trigger-matching in the
-- generic engine, so a per-pack keyword could never interrupt an
-- in-progress demo anyway — see src/lib/flows/demo-switcher.ts's
-- header for the full reasoning).
--
-- `is_demo_number` gates that module entirely. Default FALSE — every
-- existing and future real client's business is completely
-- unaffected by this migration.
--
-- Idempotent — safe to re-run.
-- ============================================================

BEGIN;

ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS is_demo_number BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN businesses.is_demo_number IS
  'Gates src/lib/flows/demo-switcher.ts (the "switch"/"மாற்று" pack picker). Not a feature for real clients -- HomeButton''s own sales-demo number only.';

COMMIT;
