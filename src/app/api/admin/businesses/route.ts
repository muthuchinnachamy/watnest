import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/**
 * GET /api/admin/businesses
 *
 * Platform-admin-only: every business, its owner, its default
 * WhatsApp account, and (via the service-role client, since
 * contacts/conversations stay strictly user_id-scoped and were never
 * given an admin RLS carve-out) that owner's contact/conversation
 * counts. The admin check happens here explicitly — this route is the
 * boundary that keeps a shop owner from ever seeing another
 * business's data, not an RLS policy on contacts itself.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: profile } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  if (profile?.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const admin = supabaseAdmin()

  const { data: businesses, error: bizErr } = await admin
    .from('businesses')
    .select('id, name, created_at')
    .order('created_at', { ascending: true })
  if (bizErr) {
    return NextResponse.json({ error: bizErr.message }, { status: 500 })
  }

  const { data: owners } = await admin.from('business_users').select('business_id, user_id').eq('role', 'owner')
  const ownerUserIdByBusiness = new Map((owners ?? []).map((o) => [o.business_id as string, o.user_id as string]))

  const ownerUserIds = [...new Set(ownerUserIdByBusiness.values())]
  const { data: ownerProfiles } = ownerUserIds.length
    ? await admin.from('profiles').select('user_id, full_name, email').in('user_id', ownerUserIds)
    : { data: [] }
  const profileByUserId = new Map((ownerProfiles ?? []).map((p) => [p.user_id as string, p]))

  const { data: accounts } = await admin
    .from('whatsapp_accounts')
    .select('business_id, phone_number_id, display_name, status, token_source, is_default')
    .eq('is_default', true)
  const accountByBusiness = new Map((accounts ?? []).map((a) => [a.business_id as string, a]))

  const result = await Promise.all(
    (businesses ?? []).map(async (biz) => {
      const ownerUserId = ownerUserIdByBusiness.get(biz.id as string)
      const ownerProfile = ownerUserId ? profileByUserId.get(ownerUserId) : undefined
      const account = accountByBusiness.get(biz.id as string)

      const [{ count: contactCount }, { count: conversationCount }] = ownerUserId
        ? await Promise.all([
            admin.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', ownerUserId),
            admin.from('conversations').select('id', { count: 'exact', head: true }).eq('user_id', ownerUserId),
          ])
        : [{ count: 0 }, { count: 0 }]

      return {
        id: biz.id,
        name: biz.name,
        created_at: biz.created_at,
        owner: ownerProfile ? { full_name: ownerProfile.full_name, email: ownerProfile.email } : null,
        whatsapp_account: account
          ? {
              phone_number_id: account.phone_number_id,
              display_name: account.display_name,
              status: account.status,
              token_source: account.token_source,
            }
          : null,
        contact_count: contactCount ?? 0,
        conversation_count: conversationCount ?? 0,
      }
    }),
  )

  return NextResponse.json({ businesses: result })
}
