  -- ============================================================
  -- Idempotent migration — safe to run multiple times.
  -- Uses IF NOT EXISTS for tables/indexes and DROP IF EXISTS
  -- for policies/triggers (Postgres has no CREATE POLICY IF NOT EXISTS).
  -- ============================================================

  -- Enable UUID extension
  CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

  -- ============================================================
  -- PROFILES
  -- ============================================================
  CREATE TABLE IF NOT EXISTS profiles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    avatar_url TEXT,
    role TEXT DEFAULT 'user',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id)
  );

  ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can view own profile" ON profiles;
  DROP POLICY IF EXISTS "Users can update own profile" ON profiles;
  DROP POLICY IF EXISTS "Users can insert own profile" ON profiles;
  CREATE POLICY "Users can view own profile" ON profiles FOR SELECT USING (auth.uid() = user_id);
  CREATE POLICY "Users can update own profile" ON profiles FOR UPDATE USING (auth.uid() = user_id);
  CREATE POLICY "Users can insert own profile" ON profiles FOR INSERT WITH CHECK (auth.uid() = user_id);

  -- ============================================================
  -- CONTACTS
  -- ============================================================
  CREATE TABLE IF NOT EXISTS contacts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    phone TEXT NOT NULL,
    name TEXT,
    email TEXT,
    company TEXT,
    avatar_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_contacts_user_id ON contacts(user_id);
  CREATE INDEX IF NOT EXISTS idx_contacts_phone ON contacts(phone);

  ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own contacts" ON contacts;
  CREATE POLICY "Users can manage own contacts" ON contacts FOR ALL USING (auth.uid() = user_id);

  -- ============================================================
  -- TAGS
  -- ============================================================
  CREATE TABLE IF NOT EXISTS tags (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#3b82f6',
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  ALTER TABLE tags ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own tags" ON tags;
  CREATE POLICY "Users can manage own tags" ON tags FOR ALL USING (auth.uid() = user_id);

  -- ============================================================
  -- CONTACT_TAGS (many-to-many)
  -- ============================================================
  CREATE TABLE IF NOT EXISTS contact_tags (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    tag_id UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(contact_id, tag_id)
  );

  CREATE INDEX IF NOT EXISTS idx_contact_tags_contact ON contact_tags(contact_id);
  CREATE INDEX IF NOT EXISTS idx_contact_tags_tag ON contact_tags(tag_id);

  ALTER TABLE contact_tags ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage contact tags" ON contact_tags;
  CREATE POLICY "Users can manage contact tags" ON contact_tags FOR ALL
    USING (EXISTS (SELECT 1 FROM contacts WHERE contacts.id = contact_tags.contact_id AND contacts.user_id = auth.uid()));

  -- ============================================================
  -- CUSTOM_FIELDS
  -- ============================================================
  CREATE TABLE IF NOT EXISTS custom_fields (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    field_name TEXT NOT NULL,
    field_type TEXT NOT NULL DEFAULT 'text',
    field_options JSONB,
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  ALTER TABLE custom_fields ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own custom fields" ON custom_fields;
  CREATE POLICY "Users can manage own custom fields" ON custom_fields FOR ALL USING (auth.uid() = user_id);

  -- ============================================================
  -- CONTACT_CUSTOM_VALUES
  -- ============================================================
  CREATE TABLE IF NOT EXISTS contact_custom_values (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    custom_field_id UUID NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
    value TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(contact_id, custom_field_id)
  );

  ALTER TABLE contact_custom_values ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage custom values" ON contact_custom_values;
  CREATE POLICY "Users can manage custom values" ON contact_custom_values FOR ALL
    USING (EXISTS (SELECT 1 FROM contacts WHERE contacts.id = contact_custom_values.contact_id AND contacts.user_id = auth.uid()));

  -- ============================================================
  -- CONTACT_NOTES
  -- ============================================================
  CREATE TABLE IF NOT EXISTS contact_notes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    note_text TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  ALTER TABLE contact_notes ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own notes" ON contact_notes;
  CREATE POLICY "Users can manage own notes" ON contact_notes FOR ALL USING (auth.uid() = user_id);

  -- ============================================================
  -- CONVERSATIONS
  -- ============================================================
  CREATE TABLE IF NOT EXISTS conversations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'closed')),
    assigned_agent_id UUID,
    last_message_text TEXT,
    last_message_at TIMESTAMPTZ,
    unread_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON conversations(user_id);
  CREATE INDEX IF NOT EXISTS idx_conversations_contact_id ON conversations(contact_id);

  ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own conversations" ON conversations;
  CREATE POLICY "Users can manage own conversations" ON conversations FOR ALL USING (auth.uid() = user_id);

  -- ============================================================
  -- MESSAGES
  -- ============================================================
  CREATE TABLE IF NOT EXISTS messages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'agent', 'bot')),
    sender_id UUID,
    content_type TEXT NOT NULL DEFAULT 'text' CHECK (content_type IN ('text', 'image', 'document', 'audio', 'video', 'location', 'template')),
    content_text TEXT,
    media_url TEXT,
    template_name TEXT,
    message_id TEXT,
    status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sending', 'sent', 'delivered', 'read', 'failed')),
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);
  CREATE INDEX IF NOT EXISTS idx_messages_message_id ON messages(message_id);

  ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can view own messages" ON messages;
  DROP POLICY IF EXISTS "Service role can insert messages" ON messages;
  CREATE POLICY "Users can view own messages" ON messages FOR ALL
    USING (EXISTS (SELECT 1 FROM conversations WHERE conversations.id = messages.conversation_id AND conversations.user_id = auth.uid()));
  CREATE POLICY "Service role can insert messages" ON messages FOR INSERT WITH CHECK (true);

  -- ============================================================
  -- WHATSAPP_CONFIG
  -- ============================================================
  CREATE TABLE IF NOT EXISTS whatsapp_config (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    phone_number_id TEXT NOT NULL,
    waba_id TEXT,
    access_token TEXT NOT NULL,
    verify_token TEXT,
    status TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected')),
    connected_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id)
  );

  ALTER TABLE whatsapp_config ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own config" ON whatsapp_config;
  CREATE POLICY "Users can manage own config" ON whatsapp_config FOR ALL USING (auth.uid() = user_id);

  -- ============================================================
  -- MESSAGE_TEMPLATES
  -- ============================================================
  CREATE TABLE IF NOT EXISTS message_templates (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Marketing' CHECK (category IN ('Marketing', 'Utility', 'Authentication')),
    language TEXT DEFAULT 'en_US',
    header_type TEXT CHECK (header_type IN ('text', 'image', 'video', 'document')),
    header_content TEXT,
    body_text TEXT NOT NULL,
    footer_text TEXT,
    buttons JSONB,
    status TEXT DEFAULT 'Draft' CHECK (status IN ('Draft', 'Pending', 'Approved', 'Rejected')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
  );

  ALTER TABLE message_templates ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own templates" ON message_templates;
  CREATE POLICY "Users can manage own templates" ON message_templates FOR ALL USING (auth.uid() = user_id);

  -- ============================================================
  -- PIPELINES
  -- ============================================================
  CREATE TABLE IF NOT EXISTS pipelines (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  ALTER TABLE pipelines ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own pipelines" ON pipelines;
  CREATE POLICY "Users can manage own pipelines" ON pipelines FOR ALL USING (auth.uid() = user_id);

  -- ============================================================
  -- PIPELINE_STAGES
  -- ============================================================
  CREATE TABLE IF NOT EXISTS pipeline_stages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    pipeline_id UUID NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    color TEXT NOT NULL DEFAULT '#3b82f6',
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_pipeline_stages_pipeline ON pipeline_stages(pipeline_id);

  ALTER TABLE pipeline_stages ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage pipeline stages" ON pipeline_stages;
  CREATE POLICY "Users can manage pipeline stages" ON pipeline_stages FOR ALL
    USING (EXISTS (SELECT 1 FROM pipelines WHERE pipelines.id = pipeline_stages.pipeline_id AND pipelines.user_id = auth.uid()));

  -- ============================================================
  -- DEALS
  -- ============================================================
  CREATE TABLE IF NOT EXISTS deals (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    pipeline_id UUID NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
    stage_id UUID NOT NULL REFERENCES pipeline_stages(id),
    contact_id UUID NOT NULL REFERENCES contacts(id),
    conversation_id UUID REFERENCES conversations(id),
    title TEXT NOT NULL,
    value NUMERIC(12,2) NOT NULL DEFAULT 0,
    currency TEXT DEFAULT 'USD',
    notes TEXT,
    expected_close_date DATE,
    status TEXT DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_deals_pipeline ON deals(pipeline_id);
  CREATE INDEX IF NOT EXISTS idx_deals_stage ON deals(stage_id);

  ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own deals" ON deals;
  CREATE POLICY "Users can manage own deals" ON deals FOR ALL USING (auth.uid() = user_id);

  -- ============================================================
  -- BROADCASTS
  -- ============================================================
  CREATE TABLE IF NOT EXISTS broadcasts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    template_name TEXT NOT NULL,
    template_language TEXT NOT NULL DEFAULT 'en_US',
    template_variables JSONB,
    audience_filter JSONB,
    scheduled_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'failed')),
    total_recipients INTEGER DEFAULT 0,
    sent_count INTEGER DEFAULT 0,
    delivered_count INTEGER DEFAULT 0,
    read_count INTEGER DEFAULT 0,
    replied_count INTEGER DEFAULT 0,
    failed_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
  );

  ALTER TABLE broadcasts ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own broadcasts" ON broadcasts;
  CREATE POLICY "Users can manage own broadcasts" ON broadcasts FOR ALL USING (auth.uid() = user_id);

  -- ============================================================
  -- BROADCAST_RECIPIENTS
  -- ============================================================
  CREATE TABLE IF NOT EXISTS broadcast_recipients (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    broadcast_id UUID NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
    contact_id UUID NOT NULL REFERENCES contacts(id),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'replied', 'failed')),
    sent_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    read_at TIMESTAMPTZ,
    replied_at TIMESTAMPTZ,
    error_message TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_broadcast ON broadcast_recipients(broadcast_id);

  ALTER TABLE broadcast_recipients ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage broadcast recipients" ON broadcast_recipients;
  CREATE POLICY "Users can manage broadcast recipients" ON broadcast_recipients FOR ALL
    USING (EXISTS (SELECT 1 FROM broadcasts WHERE broadcasts.id = broadcast_recipients.broadcast_id AND broadcasts.user_id = auth.uid()));

  -- ============================================================
  -- UPDATED_AT TRIGGER FUNCTION
  -- ============================================================
  CREATE OR REPLACE FUNCTION update_updated_at_column()
  RETURNS TRIGGER AS $$
  BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
  END;
  $$ LANGUAGE plpgsql;

  -- Apply to tables with updated_at — drop existing triggers first to avoid conflicts
  DROP TRIGGER IF EXISTS set_updated_at ON profiles;
  DROP TRIGGER IF EXISTS set_updated_at ON contacts;
  DROP TRIGGER IF EXISTS set_updated_at ON conversations;
  DROP TRIGGER IF EXISTS set_updated_at ON whatsapp_config;
  DROP TRIGGER IF EXISTS set_updated_at ON message_templates;
  DROP TRIGGER IF EXISTS set_updated_at ON deals;
  DROP TRIGGER IF EXISTS set_updated_at ON broadcasts;

  CREATE TRIGGER set_updated_at BEFORE UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  CREATE TRIGGER set_updated_at BEFORE UPDATE ON contacts FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  CREATE TRIGGER set_updated_at BEFORE UPDATE ON conversations FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  CREATE TRIGGER set_updated_at BEFORE UPDATE ON whatsapp_config FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  CREATE TRIGGER set_updated_at BEFORE UPDATE ON message_templates FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  CREATE TRIGGER set_updated_at BEFORE UPDATE ON deals FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
  CREATE TRIGGER set_updated_at BEFORE UPDATE ON broadcasts FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

  -- ============================================================
  -- AUTO-CREATE PROFILE ON USER SIGNUP
  -- Uses SECURITY DEFINER with owner=postgres (bypasses RLS).
  -- EXCEPTION block ensures signup still succeeds even if profile
  -- insert fails — profile can be created later if needed.
  -- ============================================================
  DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
  DROP FUNCTION IF EXISTS public.handle_new_user();

  CREATE OR REPLACE FUNCTION public.handle_new_user()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public
  AS $$
  BEGIN
    INSERT INTO public.profiles (user_id, full_name, email)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
      NEW.email
    );
    RETURN NEW;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Failed to create profile for user %: %', NEW.id, SQLERRM;
    RETURN NEW;
  END;
  $$;

  ALTER FUNCTION public.handle_new_user() OWNER TO postgres;

  CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

  -- ============================================================
  -- ENABLE REALTIME for key tables (idempotent via DO block)
  -- ============================================================
  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND tablename = 'messages'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE messages;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND tablename = 'conversations'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE conversations;
    END IF;
  END $$;
  -- ============================================================
  -- Pipeline enhancements:
  --   * deals.assigned_to — optional FK to profiles.id
  --   * deals.status — CHECK constraint ('open', 'won', 'lost')
  --     (replaces the old default 'active' with spec-compliant values)
  --
  -- Idempotent: safe to run multiple times.
  -- ============================================================

  -- Add assigned_to (nullable, FK to profiles)
  ALTER TABLE deals
    ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES profiles(id) ON DELETE SET NULL;

  CREATE INDEX IF NOT EXISTS idx_deals_assigned_to ON deals(assigned_to);

  -- Normalize status values: any existing 'active' row becomes 'open'
  UPDATE deals SET status = 'open' WHERE status = 'active' OR status IS NULL;

  -- Replace the old default and enforce allowed values
  ALTER TABLE deals ALTER COLUMN status SET DEFAULT 'open';

  -- Drop prior CHECK if any (none in 001, but be idempotent)
  DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'deals_status_check' AND conrelid = 'deals'::regclass
    ) THEN
      ALTER TABLE deals DROP CONSTRAINT deals_status_check;
    END IF;
  END $$;

  ALTER TABLE deals
    ADD CONSTRAINT deals_status_check CHECK (status IN ('open', 'won', 'lost'));
  -- ============================================================
  -- Broadcast recipient correlation + aggregate counts
  --
  -- Problem this solves:
  --   * broadcast_recipients had no column to correlate with Meta's
  --     message id, so webhook status updates (sent/delivered/read)
  --     could not be mirrored into the recipient row and the broadcast
  --     aggregate counts never advanced.
  --   * aggregate counts on `broadcasts` (sent/delivered/read/replied/
  --     failed) were updated ad-hoc by the sender, which drifted quickly
  --     once webhooks arrived out of band.
  --
  -- This migration:
  --   1. Adds whatsapp_message_id (+ unique index) so webhooks can find
  --      a recipient given Meta's message id.
  --   2. Adds a composite index on (broadcast_id, status) so the
  --      aggregate trigger's COUNT(*) FILTER scans are fast.
  --   3. Installs an AFTER INSERT/UPDATE/DELETE trigger on
  --      broadcast_recipients that re-aggregates the parent broadcasts
  --      row. Keeps writer code trivial — the webhook + hook only touch
  --      the recipient row; counts stay consistent automatically.
  --
  -- Idempotent — safe to run multiple times.
  -- ============================================================

  ALTER TABLE broadcast_recipients
    ADD COLUMN IF NOT EXISTS whatsapp_message_id TEXT;

  -- UNIQUE so webhook retries can't create duplicate correlations.
  CREATE UNIQUE INDEX IF NOT EXISTS idx_broadcast_recipients_wamid
    ON broadcast_recipients (whatsapp_message_id)
    WHERE whatsapp_message_id IS NOT NULL;

  -- Fast path for the aggregate trigger's COUNT(*) FILTER subqueries.
  CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_broadcast_status
    ON broadcast_recipients (broadcast_id, status);

  -- ============================================================
  -- Aggregate trigger
  -- ============================================================
  CREATE OR REPLACE FUNCTION public.recompute_broadcast_counts(bid UUID)
  RETURNS VOID AS $$
  BEGIN
    UPDATE broadcasts b SET
      sent_count      = agg.sent_count,
      delivered_count = agg.delivered_count,
      read_count      = agg.read_count,
      replied_count   = agg.replied_count,
      failed_count    = agg.failed_count,
      updated_at      = NOW()
    FROM (
      SELECT
        COUNT(*) FILTER (WHERE status IN ('sent','delivered','read','replied')) AS sent_count,
        COUNT(*) FILTER (WHERE status IN ('delivered','read','replied'))        AS delivered_count,
        COUNT(*) FILTER (WHERE status IN ('read','replied'))                    AS read_count,
        COUNT(*) FILTER (WHERE status = 'replied')                              AS replied_count,
        COUNT(*) FILTER (WHERE status = 'failed')                               AS failed_count
      FROM broadcast_recipients
      WHERE broadcast_id = bid
    ) agg
    WHERE b.id = bid;
  END;
  $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

  CREATE OR REPLACE FUNCTION public.broadcast_recipient_aggregate_trigger()
  RETURNS TRIGGER AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN
      PERFORM public.recompute_broadcast_counts(OLD.broadcast_id);
      RETURN OLD;
    END IF;

    -- INSERT or UPDATE — only recompute when status changed (or on fresh insert)
    IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status THEN
      PERFORM public.recompute_broadcast_counts(NEW.broadcast_id);
    END IF;
    RETURN NEW;
  END;
  $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

  DROP TRIGGER IF EXISTS broadcast_recipients_aggregate ON broadcast_recipients;
  CREATE TRIGGER broadcast_recipients_aggregate
  AFTER INSERT OR UPDATE OR DELETE ON broadcast_recipients
  FOR EACH ROW EXECUTE FUNCTION public.broadcast_recipient_aggregate_trigger();
  -- ============================================================
  -- Allow contact deletion without wiping history.
  --
  -- broadcast_recipients.contact_id and deals.contact_id were declared
  -- NOT NULL REFERENCES contacts(id) with no ON DELETE action, so
  -- Postgres defaults to NO ACTION. The first time a user tried to
  -- delete a contact that had ever received a broadcast or been
  -- attached to a deal, the delete failed with:
  --
  --   ERROR 23503: update or delete on table "contacts" violates
  --   foreign key constraint ... on table <other>
  --
  -- CASCADE is the wrong fix — it would silently wipe historical
  -- broadcast recipient rows (breaking audit + retroactively moving
  -- broadcasts.sent_count / delivered_count / read_count etc. via the
  -- aggregate trigger) and deal rows.
  --
  -- SET NULL is the right fix: history rows survive with a NULL
  -- contact_id. The UI is already null-safe (contact?.name ?? 'Unknown',
  -- contact?.phone, etc.).
  --
  -- Idempotent — safe to run multiple times.
  -- ============================================================

  -- ── broadcast_recipients.contact_id ────────────────────────────
  ALTER TABLE broadcast_recipients
    ALTER COLUMN contact_id DROP NOT NULL;

  DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'broadcast_recipients_contact_id_fkey'
        AND conrelid = 'broadcast_recipients'::regclass
    ) THEN
      ALTER TABLE broadcast_recipients
        DROP CONSTRAINT broadcast_recipients_contact_id_fkey;
    END IF;
  END $$;

  ALTER TABLE broadcast_recipients
    ADD CONSTRAINT broadcast_recipients_contact_id_fkey
      FOREIGN KEY (contact_id) REFERENCES contacts(id)
      ON DELETE SET NULL;

  -- ── deals.contact_id ───────────────────────────────────────────
  ALTER TABLE deals
    ALTER COLUMN contact_id DROP NOT NULL;

  DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'deals_contact_id_fkey'
        AND conrelid = 'deals'::regclass
    ) THEN
      ALTER TABLE deals
        DROP CONSTRAINT deals_contact_id_fkey;
    END IF;
  END $$;

  ALTER TABLE deals
    ADD CONSTRAINT deals_contact_id_fkey
      FOREIGN KEY (contact_id) REFERENCES contacts(id)
      ON DELETE SET NULL;
  -- ============================================================
  -- Incremental broadcast aggregate trigger.
  --
  -- Migration 003 installed a trigger that recomputed every counter
  -- (sent/delivered/read/replied/failed) via COUNT(*) FILTER on every
  -- row change. For a 10k-recipient broadcast, the send loop produces
  -- 10k INSERTs + 10k UPDATEs = 20k full aggregate scans, each walking
  -- the (broadcast_id, status) index. Workable at small scale, but
  -- O(n²) overall.
  --
  -- This migration replaces that with an incremental trigger that
  -- adjusts the parent broadcast's counts by ±1 based on the OLD →
  -- NEW.status delta. O(1) per recipient change; no scans at all.
  --
  -- Semantic model (same as the lib/broadcast-status.ts "forward-only
  -- ladder" in the webhook):
  --   sent_count       = recipients whose status is at or past 'sent'
  --   delivered_count  = ... at or past 'delivered'
  --   read_count       = ... at or past 'read'
  --   replied_count    = status = 'replied'
  --   failed_count     = status = 'failed'
  --
  -- A webhook that advances a recipient pending → sent → delivered →
  -- read → replied bumps every rung it crosses by 1. Going to 'failed'
  -- only bumps failed_count (and can only happen from pending / sent,
  -- enforced in the webhook).
  --
  -- Keeps the safety net: a public recompute_broadcast_counts() SQL
  -- function is retained so ops can run it manually if counts ever
  -- drift (e.g. after bulk DB surgery).
  --
  -- Idempotent — safe to run multiple times.
  -- ============================================================

  -- Delta a single column by +1 / -1.
  CREATE OR REPLACE FUNCTION public._bcast_bump(bid UUID, col TEXT, delta INT)
  RETURNS VOID AS $$
  BEGIN
    EXECUTE format(
      'UPDATE broadcasts SET %I = GREATEST(0, %I + $1), updated_at = NOW() WHERE id = $2',
      col, col
    ) USING delta, bid;
  END;
  $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

  -- Columns this recipient's status contributes to.
  CREATE OR REPLACE FUNCTION public._bcast_cols_for_status(s TEXT)
  RETURNS TEXT[] AS $$
  BEGIN
    -- 'pending' contributes to nothing.
    IF s = 'pending' THEN RETURN ARRAY[]::TEXT[]; END IF;
    IF s = 'sent'      THEN RETURN ARRAY['sent_count']; END IF;
    IF s = 'delivered' THEN RETURN ARRAY['sent_count','delivered_count']; END IF;
    IF s = 'read'      THEN RETURN ARRAY['sent_count','delivered_count','read_count']; END IF;
    IF s = 'replied'   THEN RETURN ARRAY['sent_count','delivered_count','read_count','replied_count']; END IF;
    IF s = 'failed'    THEN RETURN ARRAY['failed_count']; END IF;
    RETURN ARRAY[]::TEXT[];
  END;
  $$ LANGUAGE plpgsql IMMUTABLE;

  -- Replace the trigger body with the incremental version.
  CREATE OR REPLACE FUNCTION public.broadcast_recipient_aggregate_trigger()
  RETURNS TRIGGER AS $$
  DECLARE
    old_cols TEXT[];
    new_cols TEXT[];
    c TEXT;
  BEGIN
    IF TG_OP = 'INSERT' THEN
      new_cols := _bcast_cols_for_status(NEW.status);
      FOREACH c IN ARRAY new_cols LOOP
        PERFORM _bcast_bump(NEW.broadcast_id, c, 1);
      END LOOP;
      RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
      old_cols := _bcast_cols_for_status(OLD.status);
      FOREACH c IN ARRAY old_cols LOOP
        PERFORM _bcast_bump(OLD.broadcast_id, c, -1);
      END LOOP;
      RETURN OLD;
    END IF;

    -- UPDATE: only care if status changed.
    IF OLD.status IS DISTINCT FROM NEW.status THEN
      old_cols := _bcast_cols_for_status(OLD.status);
      new_cols := _bcast_cols_for_status(NEW.status);
      -- Subtract the old contributions, add the new.
      FOREACH c IN ARRAY old_cols LOOP
        PERFORM _bcast_bump(NEW.broadcast_id, c, -1);
      END LOOP;
      FOREACH c IN ARRAY new_cols LOOP
        PERFORM _bcast_bump(NEW.broadcast_id, c, 1);
      END LOOP;
    END IF;
    RETURN NEW;
  END;
  $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

  -- Trigger itself remains the same (INSERT/UPDATE/DELETE) — just its
  -- body has been replaced.

  -- Safety net — rebuild counts from scratch. Retained as-is so ops can
  -- run it on demand if something ever drifts. Matches the incremental
  -- trigger's semantic model exactly.
  CREATE OR REPLACE FUNCTION public.recompute_broadcast_counts(bid UUID)
  RETURNS VOID AS $$
  BEGIN
    UPDATE broadcasts b SET
      sent_count      = agg.sent_count,
      delivered_count = agg.delivered_count,
      read_count      = agg.read_count,
      replied_count   = agg.replied_count,
      failed_count    = agg.failed_count,
      updated_at      = NOW()
    FROM (
      SELECT
        COUNT(*) FILTER (WHERE status IN ('sent','delivered','read','replied')) AS sent_count,
        COUNT(*) FILTER (WHERE status IN ('delivered','read','replied'))        AS delivered_count,
        COUNT(*) FILTER (WHERE status IN ('read','replied'))                    AS read_count,
        COUNT(*) FILTER (WHERE status = 'replied')                              AS replied_count,
        COUNT(*) FILTER (WHERE status = 'failed')                               AS failed_count
      FROM broadcast_recipients
      WHERE broadcast_id = bid
    ) agg
    WHERE b.id = bid;
  END;
  $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
  -- ============================================================
  -- 006_automations.sql — Automations feature
  --
  -- Idempotent migration — safe to run multiple times.
  -- Follows the same conventions as 001_initial_schema.sql:
  --   IF NOT EXISTS on tables/indexes, DROP IF EXISTS before
  --   re-creating policies/triggers (Postgres has no
  --   CREATE POLICY IF NOT EXISTS).
  -- ============================================================

  -- ============================================================
  -- AUTOMATIONS
  -- ============================================================
  CREATE TABLE IF NOT EXISTS automations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    trigger_type TEXT NOT NULL,
    trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    execution_count INTEGER NOT NULL DEFAULT 0,
    last_executed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_automations_user_id ON automations(user_id);
  -- Partial index tuned for the engine's hot path: find active automations
  -- whose trigger_type matches the fired event. RLS then narrows by user_id.
  CREATE INDEX IF NOT EXISTS idx_automations_active_trigger
    ON automations(trigger_type) WHERE is_active = TRUE;

  ALTER TABLE automations ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own automations" ON automations;
  CREATE POLICY "Users can manage own automations" ON automations FOR ALL
    USING (auth.uid() = user_id);

  DROP TRIGGER IF EXISTS set_updated_at ON automations;
  CREATE TRIGGER set_updated_at BEFORE UPDATE ON automations
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

  -- ============================================================
  -- AUTOMATION_STEPS
  --
  -- `position`       — order within parent scope (root scope or a branch).
  -- `parent_step_id` — NULL for root-level steps; set to the Condition
  --                    step's id for steps that live inside one of its
  --                    branches.
  -- `branch`         — NULL for root steps. For children of a Condition,
  --                    'yes' or 'no' identifying which path.
  -- ============================================================
  CREATE TABLE IF NOT EXISTS automation_steps (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
    parent_step_id UUID REFERENCES automation_steps(id) ON DELETE CASCADE,
    branch TEXT CHECK (branch IN ('yes', 'no')),
    step_type TEXT NOT NULL,
    step_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    position INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_automation_steps_automation_id
    ON automation_steps(automation_id, position);
  CREATE INDEX IF NOT EXISTS idx_automation_steps_parent
    ON automation_steps(parent_step_id) WHERE parent_step_id IS NOT NULL;

  ALTER TABLE automation_steps ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage steps of own automations" ON automation_steps;
  CREATE POLICY "Users can manage steps of own automations" ON automation_steps FOR ALL
    USING (
      EXISTS (
        SELECT 1 FROM automations a
        WHERE a.id = automation_steps.automation_id
          AND a.user_id = auth.uid()
      )
    );

  -- ============================================================
  -- AUTOMATION_LOGS
  --
  -- user_id is denormalized for simple RLS; contact_id is nullable so
  -- history survives contact deletion (mirrors migration 004's pattern
  -- on broadcast_recipients / deals).
  -- ============================================================
  CREATE TABLE IF NOT EXISTS automation_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
    trigger_event TEXT NOT NULL,
    steps_executed JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL CHECK (status IN ('success', 'partial', 'failed')),
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_automation_logs_automation
    ON automation_logs(automation_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_automation_logs_user ON automation_logs(user_id);

  ALTER TABLE automation_logs ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can view own automation logs" ON automation_logs;
  CREATE POLICY "Users can view own automation logs" ON automation_logs FOR ALL
    USING (auth.uid() = user_id);

  -- ============================================================
  -- AUTOMATION_PENDING_EXECUTIONS
  --
  -- Queue row created when a running automation hits a `wait` step.
  -- The cron endpoint drains rows where run_at <= now() and status =
  -- 'pending', flips them to 'running', and resumes the automation
  -- from `next_step_position` with the saved `context` jsonb.
  --
  -- Service-role only — writes never originate from the browser, and
  -- the engine uses the service-role client. No user policy exposed.
  -- ============================================================
  CREATE TABLE IF NOT EXISTS automation_pending_executions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    automation_id UUID NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
    log_id UUID REFERENCES automation_logs(id) ON DELETE CASCADE,
    parent_step_id UUID REFERENCES automation_steps(id) ON DELETE SET NULL,
    branch TEXT CHECK (branch IN ('yes', 'no')),
    next_step_position INTEGER NOT NULL,
    context JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'running', 'done', 'failed')),
    run_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_automation_pending_due
    ON automation_pending_executions(run_at) WHERE status = 'pending';

  ALTER TABLE automation_pending_executions ENABLE ROW LEVEL SECURITY;
  -- No SELECT/INSERT/UPDATE/DELETE policy for authenticated users — all
  -- access is server-side via the service-role key.
  -- ============================================================
  -- 007_automations_increment_counter.sql
  --
  -- Atomic increment of automations.execution_count + refresh of
  -- last_executed_at. Called via PostgREST RPC from the engine.
  --
  -- Before this, the engine did a read-modify-write:
  --   UPDATE automations SET execution_count = <cached + 1> WHERE id = ...
  -- so two concurrent dispatches (e.g. the same automation firing for
  -- two different contacts in the same second) could both read N and
  -- both write N+1, permanently losing one count.
  --
  -- Idempotent — safe to re-run.
  -- ============================================================

  CREATE OR REPLACE FUNCTION increment_automation_execution_count(p_automation_id UUID)
  RETURNS VOID
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public
  AS $$
    UPDATE automations
    SET
      execution_count = execution_count + 1,
      last_executed_at = NOW()
    WHERE id = p_automation_id;
  $$;

  -- Only the service role needs to call this (engine uses the
  -- service-role client). Explicitly lock anon / authenticated out so
  -- an authenticated user can't juice someone else's counter via RPC.
  REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM PUBLIC;
  REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM anon;
  REVOKE ALL ON FUNCTION increment_automation_execution_count(UUID) FROM authenticated;
  GRANT EXECUTE ON FUNCTION increment_automation_execution_count(UUID) TO service_role;
  -- ============================================================
  -- 008_profile_avatars_storage.sql
  --
  -- Creates the `avatars` Supabase Storage bucket and the RLS policies
  -- that let each user manage only their own avatar file while letting
  -- everyone read (so rendering <img> tags without signed URLs works).
  --
  -- File path convention used by the app:
  --   avatars/{auth.uid()}/avatar-<timestamp>.<ext>
  -- The policies rely on the first path segment matching auth.uid()::text.
  --
  -- Idempotent — safe to re-run.
  -- ============================================================

  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES (
    'avatars',
    'avatars',
    TRUE,
    2097152, -- 2 MB
    ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
  )
  ON CONFLICT (id) DO UPDATE
  SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

  -- Policies live on storage.objects. Drop-if-exists because Postgres
  -- has no CREATE POLICY IF NOT EXISTS, and we want this migration to
  -- re-run cleanly.
  DROP POLICY IF EXISTS "Avatars are publicly readable" ON storage.objects;
  CREATE POLICY "Avatars are publicly readable"
    ON storage.objects FOR SELECT
    USING (bucket_id = 'avatars');

  DROP POLICY IF EXISTS "Users can upload their own avatar" ON storage.objects;
  CREATE POLICY "Users can upload their own avatar"
    ON storage.objects FOR INSERT
    WITH CHECK (
      bucket_id = 'avatars'
      AND auth.uid()::text = (storage.foldername(name))[1]
    );

  DROP POLICY IF EXISTS "Users can update their own avatar" ON storage.objects;
  CREATE POLICY "Users can update their own avatar"
    ON storage.objects FOR UPDATE
    USING (
      bucket_id = 'avatars'
      AND auth.uid()::text = (storage.foldername(name))[1]
    );

  DROP POLICY IF EXISTS "Users can delete their own avatar" ON storage.objects;
  CREATE POLICY "Users can delete their own avatar"
    ON storage.objects FOR DELETE
    USING (
      bucket_id = 'avatars'
      AND auth.uid()::text = (storage.foldername(name))[1]
    );
  -- ============================================================
  -- Chat actions: reply linkage + reactions
  --
  -- Adds two things the chat UI now needs:
  --
  --   1. `messages.reply_to_message_id` — a self-FK so a message can
  --      point at the message it replies to. We use the internal UUID
  --      (not Meta's message_id text), because Meta IDs aren't unique
  --      across phone numbers and can't be FK-constrained. The webhook
  --      resolves `context.id` from Meta into our internal UUID before
  --      writing. ON DELETE SET NULL — a deleted parent must not nuke
  --      its replies (which today never happens, but the constraint
  --      should match intent).
  --
  --   2. `message_reactions` table — one row per (message, actor).
  --      Reactions arrive concurrently from agents (UI) and customers
  --      (webhook). A row-level uniqueness constraint enforces "one
  --      reaction per actor per message" without read-modify-write
  --      games on a JSONB column.
  --
  --      `conversation_id` is denormalised purely so Supabase Realtime
  --      can filter on it with a plain `eq`. Realtime can't join.
  --
  -- Idempotent — safe to run multiple times.
  -- ============================================================

  -- ============================================================
  -- 1. Reply linkage on messages
  -- ============================================================
  ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS reply_to_message_id UUID
    REFERENCES messages(id) ON DELETE SET NULL;

  -- Partial index — most messages aren't replies, so skip nulls.
  CREATE INDEX IF NOT EXISTS idx_messages_reply_to
    ON messages(reply_to_message_id)
    WHERE reply_to_message_id IS NOT NULL;

  -- ============================================================
  -- 2. message_reactions
  -- ============================================================
  CREATE TABLE IF NOT EXISTS message_reactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    actor_type TEXT NOT NULL CHECK (actor_type IN ('customer', 'agent')),
    actor_id UUID,
    emoji TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (message_id, actor_type, actor_id)
  );

  CREATE INDEX IF NOT EXISTS idx_message_reactions_conversation
    ON message_reactions(conversation_id);

  CREATE INDEX IF NOT EXISTS idx_message_reactions_message
    ON message_reactions(message_id);

  ALTER TABLE message_reactions ENABLE ROW LEVEL SECURITY;

  DROP POLICY IF EXISTS "Users see reactions on their conversations" ON message_reactions;
  CREATE POLICY "Users see reactions on their conversations" ON message_reactions FOR SELECT
    USING (EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = message_reactions.conversation_id
        AND c.user_id = auth.uid()
    ));

  DROP POLICY IF EXISTS "Users insert reactions on their conversations" ON message_reactions;
  CREATE POLICY "Users insert reactions on their conversations" ON message_reactions FOR INSERT
    WITH CHECK (EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = message_reactions.conversation_id
        AND c.user_id = auth.uid()
    ));

  -- Agents may remove their own reactions. Customer reactions are managed
  -- by the webhook (service-role bypass), not the UI.
  DROP POLICY IF EXISTS "Users delete their own agent reactions" ON message_reactions;
  CREATE POLICY "Users delete their own agent reactions" ON message_reactions FOR DELETE
    USING (
      actor_type = 'agent'
      AND actor_id = auth.uid()
      AND EXISTS (
        SELECT 1 FROM conversations c
        WHERE c.id = message_reactions.conversation_id
          AND c.user_id = auth.uid()
      )
    );

  -- Agents may swap their own reaction emoji (UPDATE path is also used by
  -- the upsert in /api/whatsapp/react).
  DROP POLICY IF EXISTS "Users update their own agent reactions" ON message_reactions;
  CREATE POLICY "Users update their own agent reactions" ON message_reactions FOR UPDATE
    USING (
      actor_type = 'agent'
      AND actor_id = auth.uid()
      AND EXISTS (
        SELECT 1 FROM conversations c
        WHERE c.id = message_reactions.conversation_id
          AND c.user_id = auth.uid()
      )
    );

  -- Realtime — let the thread subscribe filtered by conversation_id.
  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND tablename = 'message_reactions'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE message_reactions;
    END IF;
  END $$;
  -- ============================================================
  -- Conversational Flows: stateful, branching WhatsApp chatbot.
  --
  -- What this migration adds:
  --
  --   1. `flows` — the definition envelope (name, trigger config,
  --      entry node, fallback policy, status). One row per authored bot.
  --
  --   2. `flow_nodes` — the graph rows. Edges live INSIDE each node's
  --      `config` JSONB (e.g. each button row carries its own
  --      `next_node_key`). Why edges-in-config rather than a separate
  --      `flow_edges` table:
  --        - The runner only ever asks "given current node X, where does
  --          reply Y go?" — that's a single-row lookup with the JSON
  --          already on the row. Splitting edges out forces a join per
  --          inbound message.
  --        - The builder's natural unit of edit is the node ("change this
  --          button's label and target"); a side table would force
  --          coordinated inserts/deletes on every save.
  --      Cross-node integrity is enforced at save-time by the validator
  --      (mirrors what `automation_steps`/`validate.ts` already does).
  --
  --      `node_key` is a STABLE STRING (e.g. "menu_existing"), not the
  --      UUID. Edge targets reference node_key, which means:
  --        - Cloning a flow doesn't require UUID rewriting in JSON edges.
  --        - Templates ship with human-readable keys.
  --        - Direct DB inspection is debuggable.
  --      The (flow_id, node_key) UNIQUE constraint guarantees lookup
  --      determinism.
  --
  --   3. `flow_runs` — per-contact runtime state machine. The linchpin
  --      is the partial unique index `idx_one_active_run_per_contact`:
  --      at most one ACTIVE run per (user_id, contact_id). Two concurrent
  --      webhook deliveries trying to start a run both attempt INSERT;
  --      the second fails with 23505 and the runner catches & exits.
  --      No locking required.
  --
  --   4. `flow_run_events` — append-only audit. Used by the runner for
  --      idempotency (refuses to advance twice on the same Meta
  --      message_id) and by the future run-history viewer.
  --
  --   5. Widens `messages.content_type` CHECK to allow 'interactive', and
  --      adds `messages.interactive_reply_id`. With this, button/list
  --      taps become first-class message rows with a queryable reply id
  --      instead of getting silently coerced into the "Unsupported
  --      message type" fallback in parseMessageContent.
  --
  -- Idempotent — safe to run multiple times.
  -- ============================================================

  -- ============================================================
  -- 1. Messages table — widen content_type, add interactive_reply_id
  -- ============================================================

  -- Drop & re-add the CHECK constraint to add 'interactive' as an allowed
  -- value. Migration 001 named it `messages_content_type_check` (Postgres
  -- default for an inline CHECK on a TEXT column).
  ALTER TABLE messages
    DROP CONSTRAINT IF EXISTS messages_content_type_check;

  ALTER TABLE messages
    ADD CONSTRAINT messages_content_type_check
    CHECK (content_type IN (
      'text', 'image', 'document', 'audio', 'video',
      'location', 'template', 'interactive'
    ));

  -- Reply id of the button / list row the customer tapped. NULL for
  -- everything that isn't an interactive reply. No FK — Meta button ids
  -- are arbitrary user-chosen strings, not row references.
  ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS interactive_reply_id TEXT;

  -- ============================================================
  -- 2. flows
  -- ============================================================
  CREATE TABLE IF NOT EXISTS flows (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    status TEXT NOT NULL DEFAULT 'draft'
      CHECK (status IN ('draft', 'active', 'archived')),
    trigger_type TEXT NOT NULL
      CHECK (trigger_type IN ('keyword', 'first_inbound_message', 'manual')),
    trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- References `flow_nodes.node_key` (a string, not the UUID). NULL
    -- while the flow is being authored; required before activation
    -- (enforced by the validator, not at the DB level so drafts can save).
    entry_node_id TEXT,
    fallback_policy JSONB NOT NULL DEFAULT
      '{"on_unknown_reply":"reprompt","max_reprompts":2,"on_timeout_hours":24,"on_exhaust":"handoff"}'::jsonb,
    execution_count INTEGER NOT NULL DEFAULT 0,
    last_executed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- Active-only lookups dominate the runner's hot path. Partial index
  -- keeps it small even when archived flows accumulate.
  CREATE INDEX IF NOT EXISTS idx_flows_active_trigger
    ON flows(user_id, trigger_type)
    WHERE status = 'active';

  ALTER TABLE flows ENABLE ROW LEVEL SECURITY;

  DROP POLICY IF EXISTS "Users can manage own flows" ON flows;
  CREATE POLICY "Users can manage own flows" ON flows FOR ALL
    USING (auth.uid() = user_id);

  -- ============================================================
  -- 3. flow_nodes
  -- ============================================================
  CREATE TABLE IF NOT EXISTS flow_nodes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    flow_id UUID NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    node_key TEXT NOT NULL,
    node_type TEXT NOT NULL CHECK (node_type IN (
      'start',
      'send_buttons',
      'send_list',
      'send_message',
      'collect_input',
      'condition',
      'set_tag',
      'handoff',
      'http_fetch',
      'end'
    )),
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- Reserved for the v2 react-flow canvas. v1 list editor leaves both
    -- at 0; carrying the columns now avoids a follow-up migration when
    -- the canvas ships.
    position_x INTEGER NOT NULL DEFAULT 0,
    position_y INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (flow_id, node_key)
  );

  CREATE INDEX IF NOT EXISTS idx_flow_nodes_flow
    ON flow_nodes(flow_id);

  ALTER TABLE flow_nodes ENABLE ROW LEVEL SECURITY;

  DROP POLICY IF EXISTS "Users manage nodes on their flows" ON flow_nodes;
  CREATE POLICY "Users manage nodes on their flows" ON flow_nodes FOR ALL
    USING (EXISTS (
      SELECT 1 FROM flows f
      WHERE f.id = flow_nodes.flow_id
        AND f.user_id = auth.uid()
    ));

  -- ============================================================
  -- 4. flow_runs
  -- ============================================================
  CREATE TABLE IF NOT EXISTS flow_runs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    flow_id UUID NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    -- contact_id intentionally SET NULL on delete (matches the
    -- automation_logs / broadcast_recipients pattern in migration 004):
    -- deleting a contact must not erase the historical audit trail.
    contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
    conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN (
      'active',           -- currently awaiting customer input
      'completed',        -- reached an end node naturally
      'handed_off',       -- ended via a handoff node
      'timed_out',        -- swept by the cron after fallback_policy.on_timeout_hours
      'paused_by_agent',  -- an agent manually replied; flow yielded
      'failed'            -- runner hit an unrecoverable error
    )),
    current_node_key TEXT,
    last_prompt_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
    -- Captured collect_input values + http_fetch responses. Interpolated
    -- into downstream node configs at advance time.
    vars JSONB NOT NULL DEFAULT '{}'::jsonb,
    reprompt_count INTEGER NOT NULL DEFAULT 0,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_advanced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at TIMESTAMPTZ,
    end_reason TEXT
  );

  -- Linchpin of idempotency / concurrency safety. At most one active run
  -- per (user_id, contact_id). Two concurrent webhook deliveries each
  -- trying to start a run will collide on this index; the second INSERT
  -- fails with 23505 and the runner catches & returns consumed:true.
  CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_run_per_contact
    ON flow_runs(user_id, contact_id)
    WHERE status = 'active';

  -- Cron sweep query: "find active runs older than X hours" needs to be
  -- index-supported so the sweeper stays cheap as flow volume grows.
  CREATE INDEX IF NOT EXISTS idx_flow_runs_active_advanced
    ON flow_runs(last_advanced_at)
    WHERE status = 'active';

  -- Detail / history page queries: "list runs for this flow, newest first".
  CREATE INDEX IF NOT EXISTS idx_flow_runs_flow_started
    ON flow_runs(flow_id, started_at DESC);

  ALTER TABLE flow_runs ENABLE ROW LEVEL SECURITY;

  DROP POLICY IF EXISTS "Users see own flow runs" ON flow_runs;
  CREATE POLICY "Users see own flow runs" ON flow_runs FOR SELECT
    USING (auth.uid() = user_id);

  -- The runner uses service_role for all writes; users never INSERT /
  -- UPDATE / DELETE flow_runs from the client. Omitting those policies
  -- keeps the surface tight (mirrors automation_pending_executions).

  -- ============================================================
  -- 5. flow_run_events
  -- ============================================================
  CREATE TABLE IF NOT EXISTS flow_run_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    flow_run_id UUID NOT NULL REFERENCES flow_runs(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL CHECK (event_type IN (
      'started',
      'node_entered',
      'message_sent',
      'reply_received',
      'fallback_fired',
      'handoff',
      'timeout',
      'error',
      'completed'
    )),
    node_key TEXT,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- Idempotency check in the runner needs fast lookup by
  -- (flow_run_id, event_type, payload->>'meta_message_id'). The runner
  -- does the JSONB extraction client-side; index just needs the first
  -- two columns to narrow.
  CREATE INDEX IF NOT EXISTS idx_flow_run_events_run_type
    ON flow_run_events(flow_run_id, event_type);

  -- History viewer: reverse-chronological scan per run.
  CREATE INDEX IF NOT EXISTS idx_flow_run_events_run_time
    ON flow_run_events(flow_run_id, created_at DESC);

  ALTER TABLE flow_run_events ENABLE ROW LEVEL SECURITY;

  DROP POLICY IF EXISTS "Users see events on their runs" ON flow_run_events;
  CREATE POLICY "Users see events on their runs" ON flow_run_events FOR SELECT
    USING (EXISTS (
      SELECT 1 FROM flow_runs r
      WHERE r.id = flow_run_events.flow_run_id
        AND r.user_id = auth.uid()
    ));

  -- ============================================================
  -- 6. updated_at trigger on flows
  -- ============================================================
  -- Reuses update_updated_at_column() from migration 001. Trigger name
  -- matches the convention used on every other table that has one
  -- (see migration 001 lines 361-367).
  DROP TRIGGER IF EXISTS set_updated_at ON flows;
  CREATE TRIGGER set_updated_at BEFORE UPDATE ON flows
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

  -- ============================================================
  -- 7. Realtime publication
  -- ============================================================
  -- Add flow_runs so the inbox can render "this contact is in flow X at
  -- node Y" live as the runner advances. Other flow tables don't need
  -- realtime — the builder reads on demand, the runner is server-side.
  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND tablename = 'flow_runs'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE flow_runs;
    END IF;
  END $$;
  -- ============================================================
  -- Per-account beta feature flag column on `profiles`.
  --
  -- Adds an array of opted-in beta feature keys to each profile row.
  -- Currently used to gate the Flows feature (`'flows'`); shape is
  -- generic so subsequent betas (e.g. `'ai_replies'`, `'voice_notes'`)
  -- can land in this column without another migration.
  --
  -- Why a per-account flag rather than a global env var:
  --   - Self-hosted wacrm instances are multi-user (small teams, shared
  --     workspaces). A global flag would force every account on the
  --     instance to opt into a not-yet-stable feature simultaneously.
  --   - The owner wanted to dogfood the feature on their own account
  --     before exposing it to teammates. Flipping a column via
  --     Supabase Studio (`UPDATE profiles SET beta_features = ...
  --     WHERE user_id = '<theirs>'`) is the lowest-friction toggle.
  --   - DB-managed flags survive env rotation, deploy-restart timing,
  --     and (since beta_features is a TEXT[]) extend naturally to
  --     additional features without further schema work.
  --
  -- Default is the empty array, so every existing profile row opts
  -- out of every beta feature on apply. NOT NULL keeps callers from
  -- having to defend against `beta_features == null` at every site.
  --
  -- Idempotent — safe to run multiple times.
  -- ============================================================

  ALTER TABLE profiles
    ADD COLUMN IF NOT EXISTS beta_features TEXT[]
      NOT NULL
      DEFAULT ARRAY[]::TEXT[];

  -- No new RLS policy needed: the existing `Users can view own profile` /
  -- `Users can update own profile` policies (migration 001) already gate
  -- access to this column. Server-side reads via service_role bypass RLS
  -- as they do for every other column.
  --
  -- No index needed: the column is read on the login codepath (one row
  -- lookup by primary key / user_id, both already indexed) and very
  -- rarely written.
  -- ============================================================
  -- 012_flows_increment_counter.sql
  --
  -- Atomic increment of flows.execution_count + refresh of
  -- last_executed_at. Called via PostgREST RPC from the engine.
  --
  -- Before this, startNewRun did a read-modify-write:
  --   UPDATE flows SET execution_count = <cached + 1> WHERE id = ...
  -- so two concurrent dispatches (e.g. two webhooks for the same flow
  -- starting runs for different contacts in the same second) could both
  -- read N and both write N+1, permanently losing one count.
  --
  -- Mirrors migration 007 for automations — same shape, same security
  -- posture. Idempotent: safe to re-run.
  -- ============================================================

  CREATE OR REPLACE FUNCTION increment_flow_execution_count(p_flow_id UUID)
  RETURNS VOID
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public
  AS $$
    UPDATE flows
    SET
      execution_count = execution_count + 1,
      last_executed_at = NOW()
    WHERE id = p_flow_id;
  $$;

  -- Only the service role needs to call this (engine uses the
  -- service-role client). Explicitly lock anon / authenticated out so
  -- an authenticated user can't juice someone else's counter via RPC.
  REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM PUBLIC;
  REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM anon;
  REVOKE ALL ON FUNCTION increment_flow_execution_count(UUID) FROM authenticated;
  GRANT EXECUTE ON FUNCTION increment_flow_execution_count(UUID) TO service_role;

  -- ============================================================
  -- 013_contact_consent.sql — Opt-in consent model for contacts
  -- ============================================================
  ALTER TABLE contacts
    ADD COLUMN IF NOT EXISTS opt_in_status TEXT NOT NULL DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS opt_in_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS opt_out_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS opt_in_source TEXT,
    ADD COLUMN IF NOT EXISTS consent_text TEXT,
    ADD COLUMN IF NOT EXISTS tenant_id UUID;

  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'contacts_opt_in_status_check' AND conrelid = 'contacts'::regclass
    ) THEN
      ALTER TABLE contacts
        ADD CONSTRAINT contacts_opt_in_status_check
        CHECK (opt_in_status IN ('pending', 'yes', 'no'));
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'contacts_opt_in_source_check' AND conrelid = 'contacts'::regclass
    ) THEN
      ALTER TABLE contacts
        ADD CONSTRAINT contacts_opt_in_source_check
        CHECK (
          opt_in_source IS NULL OR opt_in_source IN (
            'qr', 'link', 'keyword', 'broadcast_yes', 'import', 'manual', 'bill', 'referral'
          )
        );
    END IF;
  END $$;

  CREATE INDEX IF NOT EXISTS idx_contacts_user_opt_in
    ON contacts(user_id, opt_in_status);

  CREATE TABLE IF NOT EXISTS contact_consent_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    tenant_id UUID,
    contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
    event TEXT NOT NULL CHECK (event IN ('opt_in', 'opt_out', 'reset')),
    source TEXT CHECK (
      source IS NULL OR source IN (
        'qr', 'link', 'keyword', 'broadcast_yes', 'import', 'manual', 'bill', 'referral'
      )
    ),
    consent_text TEXT,
    raw_message_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_contact_consent_events_contact
    ON contact_consent_events(contact_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_contact_consent_events_user
    ON contact_consent_events(user_id);

  ALTER TABLE contact_consent_events ENABLE ROW LEVEL SECURITY;

  DROP POLICY IF EXISTS "Users view own consent events" ON contact_consent_events;
  CREATE POLICY "Users view own consent events" ON contact_consent_events FOR SELECT
    USING (auth.uid() = user_id);

  DROP POLICY IF EXISTS "Users append own consent events" ON contact_consent_events;
  CREATE POLICY "Users append own consent events" ON contact_consent_events FOR INSERT
    WITH CHECK (auth.uid() = user_id);

  CREATE OR REPLACE FUNCTION record_consent_event(
    p_contact_id UUID,
    p_event TEXT,
    p_source TEXT DEFAULT NULL,
    p_consent_text TEXT DEFAULT NULL,
    p_raw_message_id TEXT DEFAULT NULL
  )
  RETURNS contacts
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = public
  AS $$
  DECLARE
    v_contact contacts;
    v_new_status TEXT;
  BEGIN
    IF p_event NOT IN ('opt_in', 'opt_out', 'reset') THEN
      RAISE EXCEPTION 'record_consent_event: invalid event "%"', p_event;
    END IF;

    v_new_status := CASE p_event
      WHEN 'opt_in' THEN 'yes'
      WHEN 'opt_out' THEN 'no'
      ELSE 'pending'
    END;

    UPDATE contacts
    SET
      opt_in_status = v_new_status,
      opt_in_at = CASE WHEN p_event = 'opt_in' THEN NOW() ELSE opt_in_at END,
      opt_out_at = CASE WHEN p_event = 'opt_out' THEN NOW() ELSE opt_out_at END,
      opt_in_source = COALESCE(p_source, opt_in_source),
      consent_text = COALESCE(p_consent_text, consent_text),
      updated_at = NOW()
    WHERE id = p_contact_id
    RETURNING * INTO v_contact;

    IF v_contact.id IS NULL THEN
      RAISE EXCEPTION 'record_consent_event: contact % not found or not owned by caller', p_contact_id;
    END IF;

    INSERT INTO contact_consent_events (
      user_id, tenant_id, contact_id, event, source, consent_text, raw_message_id
    ) VALUES (
      v_contact.user_id, v_contact.tenant_id, v_contact.id, p_event, p_source, p_consent_text, p_raw_message_id
    );

    RETURN v_contact;
  END;
  $$;

  REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
  REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT) FROM anon;
  GRANT EXECUTE ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

  -- ============================================================
  -- 014_message_dedup.sql — Idempotent inbound message inserts
  -- ============================================================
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

  UPDATE messages m
  SET reply_to_message_id = map.keep_id
  FROM _msg_dedup_map map
  WHERE m.reply_to_message_id = map.dup_id;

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

  UPDATE flow_runs fr
  SET last_prompt_message_id = map.keep_id
  FROM _msg_dedup_map map
  WHERE fr.last_prompt_message_id = map.dup_id;

  DELETE FROM messages
  WHERE id IN (SELECT dup_id FROM _msg_dedup_map);

  DROP TABLE _msg_dedup_map;

  DROP INDEX IF EXISTS idx_messages_message_id;

  CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_message_id_unique
    ON messages(message_id)
    WHERE message_id IS NOT NULL;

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

    RETURN v_row;
  END;
  $$;

  REVOKE ALL ON FUNCTION insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT) FROM PUBLIC;
  REVOKE ALL ON FUNCTION insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT) FROM anon;
  REVOKE ALL ON FUNCTION insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT) FROM authenticated;
  GRANT EXECUTE ON FUNCTION insert_inbound_message(UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID, TEXT) TO service_role;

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

  -- ============================================================
  -- 015_consent_keywords.sql — Built-in STOP/START keyword settings
  -- ============================================================
  ALTER TABLE whatsapp_config
    ADD COLUMN IF NOT EXISTS business_name TEXT;

  CREATE TABLE IF NOT EXISTS consent_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    tenant_id UUID,
    opt_out_keywords TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    opt_in_keywords TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    opt_out_reply_en TEXT,
    opt_out_reply_ta TEXT,
    opt_in_reply_en TEXT,
    opt_in_reply_ta TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(user_id)
  );

  ALTER TABLE consent_settings ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users manage own consent settings" ON consent_settings;
  CREATE POLICY "Users manage own consent settings" ON consent_settings FOR ALL
    USING (auth.uid() = user_id);

  DROP TRIGGER IF EXISTS set_updated_at ON consent_settings;
  CREATE TRIGGER set_updated_at BEFORE UPDATE ON consent_settings
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

  -- ============================================================
  -- 016_qr_optin.sql — QR standee opt-in channel attribution
  -- ============================================================
  ALTER TABLE contacts
    ADD COLUMN IF NOT EXISTS opt_in_channel TEXT;

  CREATE INDEX IF NOT EXISTS idx_contacts_user_channel
    ON contacts(user_id, opt_in_channel)
    WHERE opt_in_channel IS NOT NULL;

  ALTER TABLE contact_consent_events
    ADD COLUMN IF NOT EXISTS channel TEXT;

  ALTER TABLE consent_settings
    ADD COLUMN IF NOT EXISTS qr_welcome_en TEXT,
    ADD COLUMN IF NOT EXISTS qr_welcome_ta TEXT,
    ADD COLUMN IF NOT EXISTS qr_already_subscribed_en TEXT,
    ADD COLUMN IF NOT EXISTS qr_already_subscribed_ta TEXT,
    ADD COLUMN IF NOT EXISTS standee_headline_en TEXT,
    ADD COLUMN IF NOT EXISTS standee_headline_ta TEXT;

  DROP FUNCTION IF EXISTS record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT);

  CREATE OR REPLACE FUNCTION record_consent_event(
    p_contact_id UUID,
    p_event TEXT,
    p_source TEXT DEFAULT NULL,
    p_consent_text TEXT DEFAULT NULL,
    p_raw_message_id TEXT DEFAULT NULL,
    p_channel TEXT DEFAULT NULL
  )
  RETURNS contacts
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = public
  AS $$
  DECLARE
    v_contact contacts;
    v_new_status TEXT;
  BEGIN
    IF p_event NOT IN ('opt_in', 'opt_out', 'reset') THEN
      RAISE EXCEPTION 'record_consent_event: invalid event "%"', p_event;
    END IF;

    v_new_status := CASE p_event
      WHEN 'opt_in' THEN 'yes'
      WHEN 'opt_out' THEN 'no'
      ELSE 'pending'
    END;

    UPDATE contacts
    SET
      opt_in_status = v_new_status,
      opt_in_at = CASE WHEN p_event = 'opt_in' THEN NOW() ELSE opt_in_at END,
      opt_out_at = CASE WHEN p_event = 'opt_out' THEN NOW() ELSE opt_out_at END,
      opt_in_source = COALESCE(p_source, opt_in_source),
      opt_in_channel = COALESCE(p_channel, opt_in_channel),
      consent_text = COALESCE(p_consent_text, consent_text),
      updated_at = NOW()
    WHERE id = p_contact_id
    RETURNING * INTO v_contact;

    IF v_contact.id IS NULL THEN
      RAISE EXCEPTION 'record_consent_event: contact % not found or not owned by caller', p_contact_id;
    END IF;

    INSERT INTO contact_consent_events (
      user_id, tenant_id, contact_id, event, source, consent_text, raw_message_id, channel
    ) VALUES (
      v_contact.user_id, v_contact.tenant_id, v_contact.id, p_event, p_source, p_consent_text, p_raw_message_id, p_channel
    );

    RETURN v_contact;
  END;
  $$;

  REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
  REVOKE ALL ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM anon;
  GRANT EXECUTE ON FUNCTION record_consent_event(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

  -- ============================================================
  -- 017_broadcast_consent_guard.sql — T5: opted-in only + frequency cap
  --
  -- Backend-enforced guard so a marketing broadcast can never reach a
  -- pending/opted-out contact, even via a direct API call:
  --   1. broadcast_recipients.status gains 'skipped_no_consent' — set
  --      by the send-time guard in src/app/api/whatsapp/broadcast/route.ts
  --      when a contact's opt_in_status isn't 'yes' at send time (covers
  --      a mid-broadcast STOP). No trigger change needed —
  --      _bcast_cols_for_status (migration 005) already returns
  --      ARRAY[]::TEXT[] for any status it doesn't list, so this status
  --      contributes to zero aggregate columns for free.
  --   2. consent_settings.broadcast_frequency_cap — max marketing
  --      broadcasts a contact may receive in a rolling 7 days before
  --      the creation-time resolver excludes them. Default 2.
  --   3. consent_settings.marketing_rate — per-message Meta marketing
  --      rate (INR) used for the review-step cost estimate. Default
  --      0.86 (approx., excl. GST).
  --
  -- Idempotent — safe to run multiple times.
  -- ============================================================

  -- ============================================================
  -- 1. broadcast_recipients.status CHECK — add 'skipped_no_consent'
  -- ============================================================
  DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'broadcast_recipients_status_check' AND conrelid = 'broadcast_recipients'::regclass
    ) THEN
      ALTER TABLE broadcast_recipients DROP CONSTRAINT broadcast_recipients_status_check;
    END IF;
  END $$;

  ALTER TABLE broadcast_recipients
    ADD CONSTRAINT broadcast_recipients_status_check
    CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'replied', 'failed', 'skipped_no_consent'));

  -- ============================================================
  -- 2. consent_settings — frequency cap + marketing rate
  -- ============================================================
  ALTER TABLE consent_settings
    ADD COLUMN IF NOT EXISTS broadcast_frequency_cap INTEGER NOT NULL DEFAULT 2,
    ADD COLUMN IF NOT EXISTS marketing_rate NUMERIC(6,4) NOT NULL DEFAULT 0.86;

  -- ============================================================
  -- 018_broadcast_worker_queue.sql — T6: queued, throttled worker
  --
  -- Replaces the synchronous per-request send loop
  -- (src/app/api/whatsapp/broadcast/route.ts) with a durable queue
  -- drained by a scheduled worker (POST /api/whatsapp/broadcast/worker):
  --
  --   1. broadcasts gains 'queued' / 'paused' / 'cancelled' statuses,
  --      plus rate_per_second (snapshotted from consent_settings at
  --      creation so changing the default later doesn't move the
  --      goalposts for an in-flight broadcast).
  --   2. broadcast_recipients gains 'queued' / 'sending' / 'cancelled'
  --      statuses, plus run_at (when this row becomes claimable —
  --      "now" for an immediate send, or the retry backoff target),
  --      attempt_count, error_code (Meta's numeric error/subcode, for
  --      the recipients table UI), and updated_at (crash-recovery
  --      staleness check).
  --   3. claim_broadcast_recipients(limit) — the atomic claim. Uses
  --      FOR UPDATE SKIP LOCKED in a subquery so concurrent worker
  --      invocations never claim the same row twice, then flips the
  --      claimed rows to 'sending' in the same statement so the lock
  --      release at COMMIT can't cause a second invocation to re-claim
  --      them (SKIP LOCKED only protects against concurrent lock
  --      contention, not against a row that's unlocked-but-still-queued).
  --   4. reap_stale_broadcast_sends(stale_minutes) — crash recovery.
  --      A worker that claims a row (status→'sending') and then dies
  --      before writing a final status would otherwise orphan that row
  --      forever; this resets anything stuck in 'sending' past the
  --      staleness window back to 'queued' so the next invocation picks
  --      it up again.
  --
  -- No change needed to _bcast_cols_for_status (migration 005) — it
  -- already returns ARRAY[]::TEXT[] for any status it doesn't
  -- explicitly list, so 'queued'/'sending'/'cancelled' contribute to
  -- zero aggregate columns for free, same reasoning as migration 017's
  -- 'skipped_no_consent'.
  --
  -- Idempotent — safe to run multiple times.
  -- ============================================================

  -- ============================================================
  -- 1. broadcasts — new statuses + per-broadcast send rate
  -- ============================================================
  DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'broadcasts_status_check' AND conrelid = 'broadcasts'::regclass
    ) THEN
      ALTER TABLE broadcasts DROP CONSTRAINT broadcasts_status_check;
    END IF;
  END $$;

  ALTER TABLE broadcasts
    ADD CONSTRAINT broadcasts_status_check
    CHECK (status IN ('draft', 'scheduled', 'queued', 'sending', 'paused', 'cancelled', 'sent', 'failed'));

  ALTER TABLE broadcasts
    ADD COLUMN IF NOT EXISTS rate_per_second INTEGER NOT NULL DEFAULT 10
      CHECK (rate_per_second BETWEEN 1 AND 20);

  -- ============================================================
  -- 2. broadcast_recipients — queue columns + new statuses
  -- ============================================================
  DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'broadcast_recipients_status_check' AND conrelid = 'broadcast_recipients'::regclass
    ) THEN
      ALTER TABLE broadcast_recipients DROP CONSTRAINT broadcast_recipients_status_check;
    END IF;
  END $$;

  ALTER TABLE broadcast_recipients
    ADD CONSTRAINT broadcast_recipients_status_check
    CHECK (status IN (
      'pending', 'queued', 'sending', 'sent', 'delivered', 'read', 'replied',
      'failed', 'skipped_no_consent', 'cancelled'
    ));

  ALTER TABLE broadcast_recipients
    ALTER COLUMN status SET DEFAULT 'queued';

  ALTER TABLE broadcast_recipients
    ADD COLUMN IF NOT EXISTS run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS error_code TEXT,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

  -- Partial index — the claim query only ever looks at queued rows
  -- ordered by run_at, so index exactly that slice.
  CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_queue
    ON broadcast_recipients (run_at)
    WHERE status = 'queued';

  DROP TRIGGER IF EXISTS set_updated_at ON broadcast_recipients;
  CREATE TRIGGER set_updated_at BEFORE UPDATE ON broadcast_recipients
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

  -- ============================================================
  -- 3. consent_settings — default send rate for new broadcasts
  -- ============================================================
  ALTER TABLE consent_settings
    ADD COLUMN IF NOT EXISTS send_rate_per_second INTEGER NOT NULL DEFAULT 10
      CHECK (send_rate_per_second BETWEEN 1 AND 20);

  -- ============================================================
  -- 4. claim_broadcast_recipients — atomic batch claim
  --
  -- Only rows whose parent broadcast is actually due to send
  -- ('queued'/'sending' — already started, or 'scheduled' and its
  -- run_at has arrived; run_at is what actually encodes the
  -- scheduled_at delay, set at creation time) and whose own run_at
  -- has arrived (covers both "send now" and a retry backoff target).
  -- ============================================================
  CREATE OR REPLACE FUNCTION public.claim_broadcast_recipients(p_limit INT DEFAULT 50)
  RETURNS SETOF broadcast_recipients AS $$
    UPDATE broadcast_recipients br
    SET status = 'sending',
        attempt_count = br.attempt_count + 1
    FROM (
      SELECT br2.id
      FROM broadcast_recipients br2
      JOIN broadcasts b ON b.id = br2.broadcast_id
      WHERE br2.status = 'queued'
        AND br2.run_at <= NOW()
        AND b.status IN ('queued', 'sending', 'scheduled')
      ORDER BY br2.run_at
      LIMIT p_limit
      FOR UPDATE OF br2 SKIP LOCKED
    ) claimed
    WHERE br.id = claimed.id
    RETURNING br.*;
  $$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

  REVOKE ALL ON FUNCTION public.claim_broadcast_recipients(INT) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.claim_broadcast_recipients(INT) FROM anon;
  GRANT EXECUTE ON FUNCTION public.claim_broadcast_recipients(INT) TO authenticated, service_role;

  -- ============================================================
  -- 5. reap_stale_broadcast_sends — crash recovery
  -- ============================================================
  CREATE OR REPLACE FUNCTION public.reap_stale_broadcast_sends(p_stale_minutes INT DEFAULT 5)
  RETURNS INT AS $$
  DECLARE
    n INT;
  BEGIN
    UPDATE broadcast_recipients
    SET status = 'queued'
    WHERE status = 'sending'
      AND updated_at < NOW() - (p_stale_minutes || ' minutes')::INTERVAL;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END;
  $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

  REVOKE ALL ON FUNCTION public.reap_stale_broadcast_sends(INT) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.reap_stale_broadcast_sends(INT) FROM anon;
  GRANT EXECUTE ON FUNCTION public.reap_stale_broadcast_sends(INT) TO authenticated, service_role;

  -- ============================================================
  -- 6. Realtime — the detail page now shows live progress (counts,
  -- status, pause/resume/cancel) as the worker drains the queue,
  -- instead of a one-time fetch.
  -- ============================================================
  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND tablename = 'broadcasts'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE broadcasts;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND tablename = 'broadcast_recipients'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE broadcast_recipients;
    END IF;
  END $$;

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

  -- ============================================================
  -- 021_greeting_demo.sql — greeting auto-reply with demo video
  --
  -- A customer texting "Hi"/"Hello"/"Demo"/an "OFFERS..." QR code gets
  -- a welcome text + a 30s demo video (Meta media, cached and reused
  -- across sends). This migration adds:
  --   - app_media: generic cache of an uploaded Meta media id, keyed by
  --     a short string (key='demo_video' for this feature) so a future
  --     second video/image doesn't need its own table.
  --   - contacts.last_demo_sent_at: per-contact 24h throttle for the
  --     video send (repeated "Hi" within the window gets a short text
  --     reply instead of resending the video).
  --   - public-assets storage bucket: fallback delivery via a public
  --     link when the Meta media upload fails or has never run yet.
  --
  -- Idempotent — safe to run multiple times.
  -- ============================================================

  ALTER TABLE contacts
    ADD COLUMN IF NOT EXISTS last_demo_sent_at TIMESTAMPTZ;

  CREATE TABLE IF NOT EXISTS app_media (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    tenant_id UUID,
    key TEXT NOT NULL,
    media_id TEXT NOT NULL,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, key)
  );

  ALTER TABLE app_media ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own app_media" ON app_media;
  CREATE POLICY "Users can manage own app_media" ON app_media
    FOR ALL USING (auth.uid() = user_id);

  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES (
    'public-assets',
    'public-assets',
    TRUE,
    16777216,
    ARRAY['video/mp4', 'image/png', 'image/jpeg']
  )
  ON CONFLICT (id) DO UPDATE
  SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

  DROP POLICY IF EXISTS "public-assets are publicly readable" ON storage.objects;
  CREATE POLICY "public-assets are publicly readable"
    ON storage.objects FOR SELECT
    USING (bucket_id = 'public-assets');

  DROP POLICY IF EXISTS "Authenticated users can manage public-assets" ON storage.objects;
  CREATE POLICY "Authenticated users can manage public-assets"
    ON storage.objects FOR ALL
    USING (bucket_id = 'public-assets' AND auth.role() = 'authenticated')
    WITH CHECK (bucket_id = 'public-assets' AND auth.role() = 'authenticated');

  -- ============================================================
  -- 022_qr_coupons.sql — shop-tag coupon persistence + business-level
  -- coupon amount (fixes the keyword-routing gaps: hardcoded "₹50" in
  -- the QR welcome reply, and the welcome code being regenerated on
  -- every scan instead of persisted).
  --
  -- Idempotent — safe to run multiple times.
  -- ============================================================

  ALTER TABLE consent_settings
    ADD COLUMN IF NOT EXISTS coupon_amount INTEGER NOT NULL DEFAULT 50;

  CREATE TABLE IF NOT EXISTS contact_coupons (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    tenant_id UUID,
    contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    code TEXT NOT NULL,
    amount INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (contact_id)
  );

  CREATE INDEX IF NOT EXISTS idx_contact_coupons_user ON contact_coupons(user_id);

  ALTER TABLE contact_coupons ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "Users can manage own contact coupons" ON contact_coupons;
  CREATE POLICY "Users can manage own contact coupons" ON contact_coupons
    FOR ALL USING (auth.uid() = user_id);

  -- ============================================================
  -- 023_whatsapp_accounts.sql — Phase 1: multi-business WhatsApp accounts
  -- ============================================================

  
  -- ============================================================
  -- BUSINESSES
  -- ============================================================
  CREATE TABLE IF NOT EXISTS businesses (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  
  ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
  
  -- ============================================================
  -- BUSINESS_USERS (join: a business can have multiple member users)
  -- ============================================================
  CREATE TABLE IF NOT EXISTS business_users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'admin', 'member')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (business_id, user_id)
  );
  
  CREATE INDEX IF NOT EXISTS idx_business_users_business ON business_users(business_id);
  CREATE INDEX IF NOT EXISTS idx_business_users_user ON business_users(user_id);
  
  ALTER TABLE business_users ENABLE ROW LEVEL SECURITY;
  
  -- Membership check as a SECURITY DEFINER function, not an inline
  -- EXISTS-subquery-on-business_users — a policy on business_users that
  -- queries business_users directly recurses into itself (Postgres
  -- raises "infinite recursion detected in policy for relation
  -- business_users"). Running the lookup as the function owner bypasses
  -- RLS for just this internal check, breaking the cycle. This is the
  -- standard pattern for a "membership in a table whose own policy
  -- needs that membership" — every other EXISTS-subquery policy in this
  -- codebase (contact_tags -> contacts, messages -> conversations, etc.)
  -- is safe because it queries a DIFFERENT table than the one the
  -- policy is on; business_users is the first to self-reference.
  CREATE OR REPLACE FUNCTION is_business_member(p_business_id UUID)
  RETURNS BOOLEAN
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = public
  STABLE
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM business_users
      WHERE business_id = p_business_id AND user_id = auth.uid()
    );
  $$;
  
  -- businesses: a member can see any business they belong to.
  DROP POLICY IF EXISTS "Members can view their businesses" ON businesses;
  CREATE POLICY "Members can view their businesses" ON businesses
    FOR SELECT USING (is_business_member(businesses.id));
  -- No INSERT/UPDATE/DELETE policy for `authenticated` — service role only.
  
  -- business_users: a member can see their own row, or any row in a
  -- business they already belong to (lets a member see their team roster).
  DROP POLICY IF EXISTS "Members can view their business roster" ON business_users;
  CREATE POLICY "Members can view their business roster" ON business_users
    FOR SELECT USING (
      user_id = auth.uid()
      OR is_business_member(business_users.business_id)
    );
  -- No INSERT/UPDATE/DELETE policy for `authenticated` — service role only.
  
  -- ============================================================
  -- WHATSAPP_ACCOUNTS (a business can own multiple WhatsApp numbers)
  -- ============================================================
  CREATE TABLE IF NOT EXISTS whatsapp_accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    waba_id TEXT,
    phone_number_id TEXT NOT NULL UNIQUE,
    display_phone TEXT,
    display_name TEXT,
    token_source TEXT NOT NULL CHECK (token_source IN ('platform_system_user', 'business')),
    -- Only populated when token_source='business'. Encrypted with the
    -- same ENCRYPTION_KEY helper as whatsapp_config.access_token
    -- (src/lib/whatsapp/encryption.ts) — never store plaintext.
    access_token_encrypted TEXT,
    register_pin_encrypted TEXT,
    onboarding_type TEXT NOT NULL CHECK (onboarding_type IN ('manual', 'partner_shared', 'embedded', 'coexistence')),
    status TEXT NOT NULL DEFAULT 'disconnected',
    quality_rating TEXT,
    messaging_limit TEXT,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  
  CREATE INDEX IF NOT EXISTS idx_whatsapp_accounts_business ON whatsapp_accounts(business_id);
  
  -- At most one default account per business — getWhatsAppClient({businessId})
  -- relies on this to safely assume a single row.
  CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_accounts_one_default
    ON whatsapp_accounts(business_id) WHERE is_default;
  
  ALTER TABLE whatsapp_accounts ENABLE ROW LEVEL SECURITY;
  
  -- Row-level: members of the business can SELECT. No INSERT/UPDATE/
  -- DELETE policy for `authenticated` — writes go through the service
  -- role only (src/lib/whatsapp/account-resolver.ts and onboarding
  -- scripts), never a user-facing API route.
  DROP POLICY IF EXISTS "Business members can view whatsapp_accounts" ON whatsapp_accounts;
  CREATE POLICY "Business members can view whatsapp_accounts" ON whatsapp_accounts
    FOR SELECT USING (is_business_member(whatsapp_accounts.business_id));
  
  -- Column-level: RLS only filters ROWS, not columns — a member's
  -- SELECT * against this base table would still return the token
  -- columns unless explicitly revoked. This is the real secrecy
  -- boundary; the view below is just the ergonomic, safe way to query
  -- the rest of the row.
  --
  -- A column-level REVOKE alone does NOT work here: Supabase grants
  -- `authenticated` blanket table-level SELECT on every public table by
  -- default, and a table-level grant covers all columns regardless of
  -- any narrower column-level REVOKE (verified live — the column
  -- REVOKE alone left the token columns readable). The working pattern
  -- is REVOKE the whole-table grant, then GRANT SELECT back on only the
  -- safe columns.
  REVOKE SELECT ON whatsapp_accounts FROM authenticated;
  GRANT SELECT (
    id, business_id, waba_id, phone_number_id, display_phone, display_name,
    token_source, onboarding_type, status, quality_rating, messaging_limit,
    is_default, created_at, updated_at
  ) ON whatsapp_accounts TO authenticated;
  
  -- security_invoker=true (PG15+) makes this view enforce the CALLER's
  -- RLS, not the view-creator's — without it, the view would silently
  -- bypass whatsapp_accounts' own row filtering.
  CREATE OR REPLACE VIEW whatsapp_accounts_public
    WITH (security_invoker = true) AS
    SELECT
      id, business_id, waba_id, phone_number_id, display_phone, display_name,
      token_source, onboarding_type, status, quality_rating, messaging_limit,
      is_default, created_at, updated_at
    FROM whatsapp_accounts;
  
  GRANT SELECT ON whatsapp_accounts_public TO authenticated;
  
  -- ============================================================
  -- WEBHOOK_EVENTS — "never drop silently" when phone_number_id can't
  -- be routed to any whatsapp_accounts row.
  -- ============================================================
  ALTER TABLE webhook_events
    ADD COLUMN IF NOT EXISTS status TEXT,
    ADD COLUMN IF NOT EXISTS raw_payload JSONB;
  
  -- ============================================================
  -- APP_MEDIA — a Meta media id is tied to the specific phone number it
  -- was uploaded through, so the demo-video cache must be keyed by
  -- phone_number_id, not just user_id, once a business can have more
  -- than one number.
  -- ============================================================
  ALTER TABLE app_media ADD COLUMN IF NOT EXISTS phone_number_id TEXT;
  
  CREATE UNIQUE INDEX IF NOT EXISTS idx_app_media_phone_key
    ON app_media(phone_number_id, key) WHERE phone_number_id IS NOT NULL;
  
  -- ============================================================
  -- MESSAGE_TEMPLATES — templates are approved per-WABA in Meta (every
  -- phone number under one WABA shares the same template catalog), so
  -- this is the right scoping key, not phone_number_id.
  -- ============================================================
  ALTER TABLE message_templates ADD COLUMN IF NOT EXISTS waba_id TEXT;
  
  -- ============================================================
  -- SEED — one business/owner/default-account per existing
  -- whatsapp_config row (today: one pilot row). Skipped per-user if
  -- already migrated, so re-running this migration is a no-op the
  -- second time. token_source is deliberately 'platform_system_user'
  -- here, NOT a copy of whatsapp_config's encrypted token — see the
  -- migration's accompanying operational note: the real send-path token
  -- for this seeded account comes from the WHATSAPP_SYSTEM_TOKEN env
  -- var after this migration, not from whatsapp_config.access_token.
  -- ============================================================
  DO $$
  DECLARE
    wc RECORD;
    biz_id UUID;
  BEGIN
    FOR wc IN SELECT * FROM whatsapp_config LOOP
      IF EXISTS (SELECT 1 FROM business_users WHERE user_id = wc.user_id) THEN
        CONTINUE;
      END IF;
  
      INSERT INTO businesses (name)
        VALUES (COALESCE(NULLIF(wc.business_name, ''), 'Watnest Demo'))
        RETURNING id INTO biz_id;
  
      INSERT INTO business_users (business_id, user_id, role)
        VALUES (biz_id, wc.user_id, 'owner');
  
      INSERT INTO whatsapp_accounts (
        business_id, waba_id, phone_number_id, display_name,
        token_source, onboarding_type, status, is_default
      ) VALUES (
        biz_id, wc.waba_id, wc.phone_number_id, wc.business_name,
        'platform_system_user', 'manual', wc.status, TRUE
      )
      ON CONFLICT (phone_number_id) DO NOTHING;
    END LOOP;
  END $$;

  -- ============================================================
  -- 024_platform_admin.sql — platform-admin cross-business view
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
