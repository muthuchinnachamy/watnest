-- ============================================================
-- 014_message_dedup.sql — Idempotent inbound message inserts
--
-- Meta retries webhook deliveries on timeout/5xx. Status updates
-- were already made idempotent in the webhook handler (forward-only
-- status ladder — see handleStatusUpdate in
-- src/app/api/whatsapp/webhook/route.ts), but inbound customer
-- messages were a plain INSERT with no uniqueness enforcement on
-- message_id — a redelivered webhook created a second `messages`
-- row for the same WhatsApp message, double-counted
-- conversations.unread_count, and re-fired automations/flows for
-- content the customer only sent once.
--
-- This migration:
--   1. Deduplicates existing `messages` rows that already collided
--      on message_id (keeps the earliest by created_at, then id —
--      ties only matter for rows inserted in the same transaction,
--      which can't happen pre-migration since nothing enforced
--      uniqueness yet). Before deleting a duplicate, every FK that
--      references `messages.id` — reply_to_message_id (self-FK),
--      message_reactions.message_id, flow_runs.last_prompt_message_id
--      — is repointed from the duplicate to the kept row first. Without
--      this, deleting a duplicate that happens to be the one a reply
--      or reaction actually points at would CASCADE-delete that
--      reaction or null out the reply/flow linkage, even though the
--      conversation still has an equivalent (kept) row for the same
--      WhatsApp message.
--   2. Adds a partial UNIQUE index on message_id, excluding NULLs —
--      system/draft rows without a Meta id yet are unaffected, and
--      Postgres already allows unlimited NULLs in a unique index
--      regardless, so the predicate here is purely about index size.
--   3. Adds insert_inbound_message(...), a narrow wrapper around
--      INSERT ... ON CONFLICT (message_id) WHERE message_id IS NOT
--      NULL DO NOTHING. A plain supabase-js upsert can't target a
--      partial index — Postgres only infers a partial index as the
--      ON CONFLICT arbiter when the WHERE predicate is spelled out
--      in the conflict clause, and the JS query builder has no way
--      to pass one. This function carries that predicate directly,
--      so the webhook gets a real INSERT ... ON CONFLICT DO NOTHING
--      instead of a catch-the-23505 workaround.
--   4. Adds webhook_events, a minimal log so a replayed delivery is
--      visible (received_at / processed_at / error) without being
--      the enforcement mechanism itself — that's the unique index.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. Deduplicate existing rows before the index can be created
-- ============================================================

-- dup_id -> keep_id for every message_id group that has duplicates.
-- Built once into a temp table because the repoint step below needs
-- it across several separate UPDATE/DELETE statements, not just one.
DROP TABLE IF EXISTS _msg_dedup_map;
CREATE TEMP TABLE _msg_dedup_map AS
SELECT d.id AS dup_id, k.id AS keep_id
FROM (
  SELECT id, message_id,
         ROW_NUMBER() OVER (
           PARTITION BY message_id ORDER BY created_at ASC, id ASC
         ) AS rn
  FROM messages
  WHERE message_id IS NOT NULL
) d
JOIN (
  SELECT id, message_id,
         ROW_NUMBER() OVER (
           PARTITION BY message_id ORDER BY created_at ASC, id ASC
         ) AS rn
  FROM messages
  WHERE message_id IS NOT NULL
) k ON k.message_id = d.message_id AND k.rn = 1
WHERE d.rn > 1;

-- Repoint self-referencing replies that point at a row about to be
-- deleted, so the quoted-reply UI still resolves after dedup.
UPDATE messages m
SET reply_to_message_id = map.keep_id
FROM _msg_dedup_map map
WHERE m.reply_to_message_id = map.dup_id;

-- Reactions: drop any duplicate-side reaction that would collide with
-- one already on the kept row (same actor reacted to both the
-- duplicate and the keeper — vanishingly rare, but a straight UPDATE
-- would otherwise violate message_reactions' (message_id, actor_type,
-- actor_id) unique constraint), then repoint the rest.
DELETE FROM message_reactions mr
USING _msg_dedup_map map
WHERE mr.message_id = map.dup_id
  AND EXISTS (
    SELECT 1 FROM message_reactions mr2
    WHERE mr2.message_id = map.keep_id
      AND mr2.actor_type = mr.actor_type
      AND mr2.actor_id IS NOT DISTINCT FROM mr.actor_id
  );

UPDATE message_reactions mr
SET message_id = map.keep_id
FROM _msg_dedup_map map
WHERE mr.message_id = map.dup_id;

-- Flow runs: repoint the "last prompt we sent" pointer so a run
-- doesn't lose track of its own last message.
UPDATE flow_runs fr
SET last_prompt_message_id = map.keep_id
FROM _msg_dedup_map map
WHERE fr.last_prompt_message_id = map.dup_id;

-- Every reference to a duplicate now points at the kept row (or has
-- been dropped, for the reaction-collision case) — safe to delete.
DELETE FROM messages
WHERE id IN (SELECT dup_id FROM _msg_dedup_map);

DROP TABLE _msg_dedup_map;

-- ============================================================
-- 2. Partial unique index
-- ============================================================
-- Superseded by the unique index below — one index is enough, and
-- the unique one still serves every existing equality lookup
-- (handleStatusUpdate, lookupInternalIdByMetaId).
DROP INDEX IF EXISTS idx_messages_message_id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_message_id_unique
  ON messages(message_id)
  WHERE message_id IS NOT NULL;

-- ============================================================
-- 3. insert_inbound_message — the webhook's only write path for
--    customer-sent messages from here on. sender_type='customer'
--    and status='delivered' are fixed in-function, matching what
--    the webhook always wrote for inbound messages — this is
--    intentionally narrow, not a generic messages-upsert.
-- ============================================================
CREATE OR REPLACE FUNCTION insert_inbound_message(
  p_conversation_id UUID,
  p_content_type TEXT,
  p_content_text TEXT,
  p_media_url TEXT,
  p_message_id TEXT,
  p_created_at TIMESTAMPTZ,
  p_reply_to_message_id UUID,
  p_interactive_reply_id TEXT
)
RETURNS messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row messages;
BEGIN
  INSERT INTO messages (
    conversation_id, sender_type, content_type, content_text, media_url,
    message_id, status, created_at, reply_to_message_id, interactive_reply_id
  ) VALUES (
    p_conversation_id, 'customer', p_content_type, p_content_text, p_media_url,
    p_message_id, 'delivered', p_created_at, p_reply_to_message_id, p_interactive_reply_id
  )
  ON CONFLICT (message_id) WHERE message_id IS NOT NULL DO NOTHING
  RETURNING * INTO v_row;

  -- v_row stays NULL (every field) when the ON CONFLICT branch fired
  -- (zero rows affected) — callers check `data?.id` to tell a fresh
  -- insert from a duplicate.
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT) FROM anon;
REVOKE ALL ON FUNCTION insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT) TO service_role;

-- ============================================================
-- 4. webhook_events — minimal replay-visibility log, not the
--    enforcement mechanism (that's the unique index above).
-- ============================================================
CREATE TABLE IF NOT EXISTS webhook_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  tenant_id UUID,
  provider_event_id TEXT NOT NULL UNIQUE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  error TEXT
);

ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;
-- Service-role only — the webhook writes this via the admin client,
-- same pattern as automation_pending_executions (migration 006). No
-- authenticated/anon policy: this is an internal log, not
-- user-facing data.
