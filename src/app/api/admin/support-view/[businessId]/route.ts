import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'

/**
 * GET /api/admin/support-view/[businessId] — P0 admin/client
 * management Part G item 1: the data behind "Open as support
 * (read-only)". A dedicated, purpose-built read-only aggregation —
 * not the owner's live pages — because several of those pages' write
 * routes already have an admin bypass (e.g. /api/business/offers,
 * Part D), which would quietly let a platform admin write through
 * them during a "read-only" session. This route only ever SELECTs.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()

  const [
    { data: business },
    { data: account },
    { data: conversations },
    { data: broadcasts },
    { data: templates },
    { data: contacts, count: contactsCount },
  ] = await Promise.all([
    db.from('businesses').select('id, name, plan, status, trial_ends_at').eq('id', businessId).maybeSingle(),
    db
      .from('whatsapp_accounts')
      .select('phone_number_id, display_phone, display_name, status, quality_rating')
      .eq('business_id', businessId)
      .eq('is_default', true)
      .maybeSingle(),
    db
      .from('conversations')
      .select('id, contact_id, status, last_message_text, last_message_at, unread_count, contacts(name, phone)')
      .eq('business_id', businessId)
      .order('last_message_at', { ascending: false })
      .limit(30),
    db
      .from('broadcasts')
      .select('id, name, status, total_recipients, sent_count, delivered_count, failed_count, created_at')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(20),
    db.from('message_templates').select('status').eq('business_id', businessId),
    db
      .from('contacts')
      .select('id, name, phone, opt_in_status, created_at', { count: 'exact' })
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(50),
  ])

  if (!business) {
    return NextResponse.json({ error: 'Business not found' }, { status: 404 })
  }

  const templateStatusCounts = (templates ?? []).reduce<Record<string, number>>((acc, t) => {
    const status = t.status as string
    acc[status] = (acc[status] ?? 0) + 1
    return acc
  }, {})

  return NextResponse.json({
    business,
    whatsapp_account: account ?? null,
    conversations: conversations ?? [],
    broadcasts: broadcasts ?? [],
    template_status_counts: templateStatusCounts,
    contacts: contacts ?? [],
    contacts_count: contactsCount ?? 0,
  })
}
