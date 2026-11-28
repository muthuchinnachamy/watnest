import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { buildOnboardingChecklist, loadOnboardingChecklistSignals } from '@/lib/business/checklist'

/**
 * GET /api/business/checklist — the owner/staff-facing onboarding
 * checklist (M1-2 item 6), for the caller's own business. Membership
 * is checked with the session client (RLS-scoped); the actual signal
 * counts use the service-role client the same way the admin detail
 * route does, since message_templates/contacts aren't all readable
 * cross-member under today's RLS.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: own } = await supabase
    .from('business_users')
    .select('business_id')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (!own) {
    return NextResponse.json({ error: 'No business found' }, { status: 404 })
  }
  const businessId = own.business_id as string

  const { data: ownerRow } = await supabase
    .from('business_users')
    .select('user_id')
    .eq('business_id', businessId)
    .eq('role', 'owner')
    .maybeSingle()
  const ownerUserId = (ownerRow?.user_id as string | undefined) ?? user.id

  const db = supabaseAdmin()
  const signals = await loadOnboardingChecklistSignals(db, businessId, ownerUserId)

  return NextResponse.json({ checklist: buildOnboardingChecklist(signals) })
}
