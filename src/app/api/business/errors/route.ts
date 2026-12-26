import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireOwnBusiness } from '@/lib/business/staff-access'

/** Owner-facing codes worth a banner (P0 Part E item 5) — narrower
 *  than everything the admin Errors page shows, since most app_errors
 *  rows (a sync hiccup, a signature failure) aren't actionable by the
 *  owner themselves. */
const ACTIONABLE_CODES = ['template_rejected', 'broadcast_failed']

/**
 * GET /api/business/errors — the most recent actionable error for
 * the signed-in owner's own business, if any in the last 24h. Backs
 * the Settings/dashboard banner (owner-error-banner.tsx).
 */
export async function GET() {
  const caller = await requireOwnBusiness()
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { data } = await db
    .from('app_errors')
    .select('id, code, message, occurred_at')
    .eq('business_id', caller.businessId)
    .in('code', ACTIONABLE_CODES)
    .gte('occurred_at', since)
    .order('occurred_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  return NextResponse.json({ error: data ?? null })
}
