import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * P0 admin/client management Part E item 3: "Keep 30 days." There was
 * no existing cleanup cron in this codebase to extend (checked
 * src/app/api/cron/*) — this is a new, minimal one, mirroring
 * src/lib/contacts/coupon-expiry.ts's thin-lib/thin-route split.
 */
export async function cleanupOldAppErrors(db: SupabaseClient): Promise<{ deleted: number }> {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  const { error, count } = await db
    .from('app_errors')
    .delete({ count: 'exact' })
    .lt('occurred_at', cutoff)

  if (error) throw new Error(`app_errors cleanup failed: ${error.message}`)
  return { deleted: count ?? 0 }
}
