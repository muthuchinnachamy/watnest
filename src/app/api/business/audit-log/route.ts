import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireOwnBusiness } from '@/lib/business/staff-access'

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000

/**
 * GET /api/business/audit-log — Settings → Activity (P0 admin/client
 * management Part F item 4). Owner-only, last 90 days, and never a
 * row flagged admin_only (migration 055) — those are platform-admin
 * internal bookkeeping (support sessions, admin notes) the spec says
 * an owner must not see.
 */
export async function GET() {
  const caller = await requireOwnBusiness()
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()
  const since = new Date(Date.now() - NINETY_DAYS_MS).toISOString()
  const { data, error } = await db
    .from('audit_log')
    .select('id, action, actor_role, admin_email, target_type, target_id, metadata, created_at')
    .eq('target_business_id', caller.businessId)
    .eq('admin_only', false)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(200)
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ entries: data ?? [] })
}
