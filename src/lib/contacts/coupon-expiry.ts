import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Cron job: mark welcome coupons (contact_coupons, migration 022)
 * whose expires_at has passed and which were never redeemed —
 * expired_marked_at (migration 044) is the idempotent marker so a
 * retried/overlapping run never double-counts the same coupon.
 *
 * This doesn't change how expiry is enforced — isCouponExpired
 * (contact-coupons.ts) already checks expires_at live on every read,
 * unaffected by this column. The marker only gives reporting/ops a
 * durable "this coupon lapsed, unredeemed" signal without
 * recomputing it from expires_at on every query.
 */
export async function runCouponExpiryCron(
  db: SupabaseClient,
  now: Date = new Date(),
): Promise<{ marked: number }> {
  const { data, error } = await db
    .from('contact_coupons')
    .update({ expired_marked_at: now.toISOString() })
    .lt('expires_at', now.toISOString())
    .is('redeemed_at', null)
    .is('expired_marked_at', null)
    .select('id')

  if (error) throw new Error(`coupon-expiry sweep failed: ${error.message}`)
  return { marked: data?.length ?? 0 }
}
