import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireBusinessAccess } from '@/lib/business/access'
import { getPhoneNumberStatus } from '@/lib/whatsapp/meta-api'

const HEALTH_CACHE_MS = 60 * 60 * 1000

interface WhatsAppAccountRow {
  phone_number_id: string
  waba_id: string | null
  display_phone: string | null
  display_name: string | null
  status: string | null
  name_status: string | null
  quality_rating: string | null
  messaging_limit: string | null
  health_checked_at: string | null
  // STATUS.md open item 3 (Coexistence + Embedded Signup): read-only
  // here — this route never writes these, only account_update/
  // embedded-signup.ts do.
  onboarding_type: string | null
  link_status: string
  disconnected_reason: string | null
  connected_at: string | null
  contacts_sync_status: string
  history_sync_status: string
}

/**
 * GET /api/business/whatsapp-accounts — the Connect Number panel's
 * current state + number health (M1-4 item 3: name_status, quality
 * rating, messaging limit), refreshed from Meta on page load but only
 * once per hour (health_checked_at) so opening Settings repeatedly
 * doesn't hammer the Graph API.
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

  const db = supabaseAdmin()
  const { data } = await db
    .from('whatsapp_accounts')
    .select(
      'phone_number_id, waba_id, display_phone, display_name, status, name_status, quality_rating, messaging_limit, health_checked_at, ' +
        'onboarding_type, link_status, disconnected_reason, connected_at, contacts_sync_status, history_sync_status',
    )
    .eq('business_id', caller.businessId)
    .eq('is_default', true)
    .maybeSingle()

  const account = data as WhatsAppAccountRow | null
  if (!account) {
    return NextResponse.json({ account: null })
  }

  const checkedAt = account.health_checked_at ? new Date(account.health_checked_at).getTime() : 0
  const isStale = Date.now() - checkedAt > HEALTH_CACHE_MS
  if (!isStale) {
    return NextResponse.json({ account })
  }

  const systemToken = process.env.WHATSAPP_SYSTEM_TOKEN
  if (!systemToken) {
    return NextResponse.json({ account })
  }

  try {
    const health = await getPhoneNumberStatus({ phoneNumberId: account.phone_number_id, accessToken: systemToken })
    const refreshed: WhatsAppAccountRow = {
      ...account,
      status: health.status ?? account.status,
      name_status: health.name_status ?? account.name_status,
      quality_rating: health.quality_rating ?? account.quality_rating,
      messaging_limit: health.whatsapp_business_manager_messaging_limit ?? account.messaging_limit,
      health_checked_at: new Date().toISOString(),
    }
    await db
      .from('whatsapp_accounts')
      .update({
        status: refreshed.status,
        name_status: refreshed.name_status,
        quality_rating: refreshed.quality_rating,
        messaging_limit: refreshed.messaging_limit,
        health_checked_at: refreshed.health_checked_at,
      })
      .eq('phone_number_id', account.phone_number_id)
    return NextResponse.json({ account: refreshed })
  } catch {
    // A refresh failure (Meta transiently down, token revoked) should
    // never block the page from showing the last-known state.
    return NextResponse.json({ account })
  }
}
