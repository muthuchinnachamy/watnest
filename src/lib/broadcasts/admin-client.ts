import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Lazy, shared service-role client for the broadcast worker (T6).
// Mirrors src/lib/automations/admin-client.ts and
// src/lib/flows/admin-client.ts — same shape so anyone reading any of
// the three picks up the convention immediately. Needed because the
// worker runs on a cron trigger, not a logged-in user's request, so
// there's no session/RLS context to piggyback on — it must read and
// write broadcasts/broadcast_recipients/contacts across every tenant.
let _adminClient: SupabaseClient | null = null

export function supabaseAdmin(): SupabaseClient {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
  }
  return _adminClient
}
