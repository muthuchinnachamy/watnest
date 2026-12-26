import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

/** Resolves the caller's email and 403s if they're not a platform admin. Returns null (after responding) when denied. */
async function requireAdmin(): Promise<{ id: string; email: string } | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) return null
  return { id: user.id, email: user.email! }
}

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000

/**
 * GET /api/admin/dashboard — P0 admin/client management Part F item
 * 3: the platform-admin home. Businesses in this pilot number in the
 * dozens at most, so totals are aggregated in JS off one full
 * `businesses` select rather than several grouped SQL queries — the
 * same shape /api/admin/businesses already uses.
 */
export async function GET() {
  const admin = await requireAdmin()
  if (!admin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()
  const now = new Date()
  const todayStart = new Date(now)
  todayStart.setHours(0, 0, 0, 0)
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  const threeDaysAgo = new Date(now.getTime() - THREE_DAYS_MS)

  const [
    { data: businesses },
    { count: messagesToday },
    { count: messages7d },
    { count: broadcastsToday },
    { data: recentMessages },
    { count: errors24h },
    { data: disconnectedAccounts },
    { data: rejectedTemplates },
    { data: staleInvites },
  ] = await Promise.all([
    db.from('businesses').select('id, name, plan, status, created_at').order('created_at', { ascending: false }),
    db.from('messages').select('id', { count: 'exact', head: true }).gte('created_at', todayStart.toISOString()),
    db.from('messages').select('id', { count: 'exact', head: true }).gte('created_at', sevenDaysAgo.toISOString()),
    db.from('broadcasts').select('id', { count: 'exact', head: true }).gte('created_at', todayStart.toISOString()),
    db.from('messages').select('business_id').gte('created_at', sevenDaysAgo.toISOString()),
    db.from('app_errors').select('id', { count: 'exact', head: true }).gte('occurred_at', oneDayAgo.toISOString()),
    db
      .from('whatsapp_accounts')
      .select('business_id, display_phone, status, businesses(name)')
      .neq('status', 'connected'),
    db
      .from('message_templates')
      .select('id, name, business_id, businesses(name)')
      .eq('status', 'Rejected'),
    db
      .from('business_invites')
      .select('id, email, business_id, created_at, businesses(name)')
      .eq('status', 'pending')
      .lt('created_at', threeDaysAgo.toISOString()),
  ])

  const byStatus: Record<string, number> = {}
  const byPlan: Record<string, number> = {}
  for (const b of businesses ?? []) {
    byStatus[b.status as string] = (byStatus[b.status as string] ?? 0) + 1
    byPlan[b.plan as string] = (byPlan[b.plan as string] ?? 0) + 1
  }
  const activeBusinesses7d = new Set((recentMessages ?? []).map((m) => m.business_id as string)).size

  return NextResponse.json({
    totals: {
      businesses_by_status: byStatus,
      businesses_by_plan: byPlan,
      messages_today: messagesToday ?? 0,
      messages_7d: messages7d ?? 0,
      broadcasts_today: broadcastsToday ?? 0,
      active_businesses_7d: activeBusinesses7d,
      errors_24h: errors24h ?? 0,
    },
    needs_attention: {
      disconnected_numbers: disconnectedAccounts ?? [],
      template_rejects: rejectedTemplates ?? [],
      suspended: (businesses ?? []).filter((b) => b.status === 'suspended'),
      stale_invites: staleInvites ?? [],
    },
    latest_signups: (businesses ?? []).slice(0, 10),
  })
}
