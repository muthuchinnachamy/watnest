import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireOwnBusiness } from '@/lib/business/staff-access'
import { getEntitlement, type BusinessPlanContext } from '@/lib/plans/features'

/**
 * GET /api/business/plan — P0 admin/client management Part D item 3:
 * the owner-facing, read-only Settings → Plan view. Returns
 * getEntitlement() (plan limits merged with plan_overrides) plus this
 * month's usage so the UI can render "X of Y" meters and lock
 * upgrade-only features with an "Upgrade" badge, without duplicating
 * the limit numbers client-side.
 */
export async function GET() {
  const caller = await requireOwnBusiness()
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()

  const { data: business } = await db
    .from('businesses')
    .select('plan, status, trial_ends_at, plan_overrides')
    .eq('id', caller.businessId)
    .single()

  const entitlement = getEntitlement(business as BusinessPlanContext)

  const startOfMonth = new Date()
  startOfMonth.setUTCDate(1)
  startOfMonth.setUTCHours(0, 0, 0, 0)

  const [{ count: contactsCount }, { count: staffCount }, { count: broadcastsThisMonth }] = await Promise.all([
    db.from('contacts').select('id', { count: 'exact', head: true }).eq('business_id', caller.businessId),
    db
      .from('business_users')
      .select('user_id', { count: 'exact', head: true })
      .eq('business_id', caller.businessId)
      .eq('role', 'staff'),
    db
      .from('broadcasts')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', caller.businessId)
      .gte('created_at', startOfMonth.toISOString()),
  ])

  return NextResponse.json({
    entitlement,
    usage: {
      contacts: contactsCount ?? 0,
      // +1 for the owner — staffLimit/STAFF_LIMIT are staff seats
      // beyond the owner, so "users" for display purposes includes them.
      users: (staffCount ?? 0) + 1,
      broadcastsThisMonth: broadcastsThisMonth ?? 0,
    },
  })
}
