import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireBusinessAccess } from '@/lib/business/access'
import { monthlyPeriod, weeklyPeriod, previousPeriod, type Period } from '@/lib/reports/period'
import {
  resolveOwnerUserIdForMetrics,
  getReportMetricsForUser,
  getReportBroadcastRows,
  getOptInsDailySeries,
} from '@/lib/reports/metrics'
import { compareReportMetrics } from '@/lib/reports/compare'

type RangeKey = 'this_month' | 'last_month' | 'this_week' | 'last_week' | 'custom'

function resolvePeriod(range: string, now: Date, customStart: string | null, customEnd: string | null): Period | null {
  switch (range as RangeKey) {
    case 'this_month':
      return monthlyPeriod(now, 0)
    case 'last_month':
      return monthlyPeriod(now, 1)
    case 'this_week':
      return weeklyPeriod(now, 0)
    case 'last_week':
      return weeklyPeriod(now, 1)
    case 'custom': {
      if (!customStart || !customEnd) return null
      const start = new Date(customStart)
      const end = new Date(customEnd)
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return null
      return {
        type: 'custom',
        start,
        end,
        periodStartDate: customStart,
        periodEndDate: customEnd,
        label: `${customStart} – ${customEnd}`,
      }
    }
    default:
      return null
  }
}

/**
 * GET /api/reports?businessId=&range=this_month|last_month|this_week|last_week|custom&start=&end=
 * T9 item 2's data source — owner or platform admin only (staff get
 * a 403 from requireBusinessAccess, same gate as /api/business/offers).
 */
export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const requestedBusinessId = request.nextUrl.searchParams.get('businessId')
  const caller = await requireBusinessAccess(supabase, user, requestedBusinessId)
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const now = new Date()
  const period = resolvePeriod(
    request.nextUrl.searchParams.get('range') ?? 'this_month',
    now,
    request.nextUrl.searchParams.get('start'),
    request.nextUrl.searchParams.get('end'),
  )
  if (!period) {
    return NextResponse.json({ error: 'Invalid range' }, { status: 400 })
  }

  const db = supabaseAdmin()
  const ownerUserId = await resolveOwnerUserIdForMetrics(db, caller.businessId)
  if (!ownerUserId) {
    return NextResponse.json({ error: 'This business has no owner.' }, { status: 400 })
  }

  const prev = previousPeriod(period)
  const [metrics, previousMetrics, broadcasts, optInsDaily] = await Promise.all([
    getReportMetricsForUser(db, ownerUserId, period.start, period.end),
    getReportMetricsForUser(db, ownerUserId, prev.start, prev.end),
    getReportBroadcastRows(db, ownerUserId, period.start, period.end),
    getOptInsDailySeries(db, ownerUserId, period.start, period.end),
  ])

  return NextResponse.json({
    period: { label: period.label, start: period.start.toISOString(), end: period.end.toISOString() },
    metrics,
    comparison: compareReportMetrics(metrics, previousMetrics),
    broadcasts,
    optInsDaily,
  })
}
