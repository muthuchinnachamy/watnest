import type { SupabaseClient } from '@supabase/supabase-js';
import type { BroadcastRecipient } from '@/types';

/**
 * Thin wrappers around the two SQL functions from migration 018.
 * The actual exclusivity guarantee (no two workers claim the same
 * row) lives in claim_broadcast_recipients' `FOR UPDATE SKIP LOCKED`
 * — see that migration's docstring. These wrappers exist so the
 * worker loop (and tests) don't sprinkle raw `.rpc(...)` calls
 * around.
 */

export async function claimBatch(
  db: SupabaseClient,
  limit = 50,
): Promise<BroadcastRecipient[]> {
  const { data, error } = await db.rpc('claim_broadcast_recipients', { p_limit: limit });
  if (error) throw new Error(`claim_broadcast_recipients failed: ${error.message}`);
  return (data ?? []) as BroadcastRecipient[];
}

/** Returns the number of rows reset from a crashed 'sending' claim back to 'queued'. */
export async function reapStaleSends(
  db: SupabaseClient,
  staleMinutes = 5,
): Promise<number> {
  const { data, error } = await db.rpc('reap_stale_broadcast_sends', {
    p_stale_minutes: staleMinutes,
  });
  if (error) throw new Error(`reap_stale_broadcast_sends failed: ${error.message}`);
  return (data ?? 0) as number;
}
