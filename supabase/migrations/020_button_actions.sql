-- ============================================================
-- 020_button_actions.sql — T8: generic quick-reply button actions
--
-- A broadcast can attach one quick-reply button whose tap is tracked
-- end-to-end: "Claim offer" for shops, "Book site visit" for
-- builders, "Get details" / "Send price list" for showrooms — any
-- business picks whichever fits from one fixed action vocabulary
-- rather than each needing its own bespoke feature.
--
--   1. broadcasts gains the button's config: which action, the offer
--      code prefix (claim_offer), when the action stops being valid
--      (claim_offer's "offer ended" cutoff), and the EN/TA reply text
--      template (placeholders {name}/{shop}/{code}/{date} — see
--      src/lib/broadcasts/button-actions.ts). NULL action = no button,
--      unchanged behavior from before T8.
--   2. button_responses — one row per (broadcast, contact, action)
--      tap, created idempotently by the webhook the first time that
--      contact taps (UNIQUE constraint backs the idempotency, not
--      application logic alone — a redelivered webhook or a retried
--      claim must never create a second row or a second code).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE broadcasts
  ADD COLUMN IF NOT EXISTS button_action TEXT
    CHECK (button_action IN ('claim_offer', 'book_visit', 'get_details', 'price_list')),
  ADD COLUMN IF NOT EXISTS offer_code_prefix TEXT,
  ADD COLUMN IF NOT EXISTS action_valid_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS action_reply_en TEXT,
  ADD COLUMN IF NOT EXISTS action_reply_ta TEXT;

CREATE TABLE IF NOT EXISTS button_responses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Nullable, not yet enforced — see CLAUDE.md's multi-tenant-migration
  -- note; every new table carries this column ahead of need.
  tenant_id UUID,
  broadcast_id UUID NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN ('claim_offer', 'book_visit', 'get_details', 'price_list')),
  -- Only claim_offer ever sets this. UNIQUE (not just indexed) is the
  -- actual global-uniqueness guarantee the <PREFIX>-<4 digits> scheme
  -- needs — generation retries on a unique-violation rather than
  -- pre-checking, so the constraint is the source of truth, not a
  -- backstop for it.
  code TEXT UNIQUE,
  responded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'contacted', 'redeemed', 'booked', 'closed')),
  redeemed_at TIMESTAMPTZ,
  redeemed_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  bill_amount NUMERIC(12,2),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- One response per contact per action per broadcast — a second tap
  -- of the same button must resolve to the SAME row (e.g. resend the
  -- same claim_offer code), never a duplicate.
  UNIQUE (broadcast_id, contact_id, action)
);

CREATE INDEX IF NOT EXISTS idx_button_responses_user ON button_responses(user_id);
CREATE INDEX IF NOT EXISTS idx_button_responses_broadcast ON button_responses(broadcast_id);
CREATE INDEX IF NOT EXISTS idx_button_responses_status ON button_responses(user_id, status);
-- Powers the /redeem phone-number search path (code is already
-- indexed for free by its UNIQUE constraint).
CREATE INDEX IF NOT EXISTS idx_button_responses_contact ON button_responses(contact_id);

ALTER TABLE button_responses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own button responses" ON button_responses;
CREATE POLICY "Users can manage own button responses" ON button_responses
  FOR ALL USING (auth.uid() = user_id);

-- Realtime — /responses and the broadcast detail Responses tab show
-- live counts as taps come in, same reasoning as migration 018.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'button_responses'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE button_responses;
  END IF;
END $$;
