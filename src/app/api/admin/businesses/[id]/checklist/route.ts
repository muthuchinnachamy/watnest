import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { writeAuditLog } from '@/lib/audit/log'

const CHECKLIST_ITEM_KEYS = [
  'owner_invite_accepted',
  'whatsapp_connected',
  'payment_method_added',
  'templates_approved',
  'contacts_imported',
  'qr_downloaded',
  'first_broadcast_sent',
  'staff_added',
] as const

const overrideSchema = z.object({
  itemKey: z.enum(CHECKLIST_ITEM_KEYS),
  done: z.boolean(),
  note: z.string().trim().max(500).optional(),
})

async function requireAdmin(): Promise<{ id: string; email: string } | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) return null
  return { id: user.id, email: user.email! }
}

/**
 * POST /api/admin/businesses/[id]/checklist — P0 admin/client
 * management Part H item 2: "admin can tick it manually with a
 * note." Upserts a business_checklist_overrides row (migration 056)
 * — this is the only write path for 'payment_method_added' (nothing
 * in this app can observe Meta's payment-method state) and an escape
 * hatch for any other item.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin()
  if (!admin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const { id: businessId } = await params

  const body = await request.json().catch(() => null)
  const parsed = overrideSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const db = supabaseAdmin()
  const { error } = await db.from('business_checklist_overrides').upsert(
    {
      business_id: businessId,
      item_key: parsed.data.itemKey,
      done: parsed.data.done,
      note: parsed.data.note ?? null,
      set_by: admin.id,
      set_at: new Date().toISOString(),
    },
    { onConflict: 'business_id,item_key' },
  )
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  await writeAuditLog(db, {
    actorUserId: admin.id,
    actorEmail: admin.email,
    actorRole: 'platform_admin',
    action: 'checklist_item_set',
    businessId,
    targetType: 'business_checklist_overrides',
    targetId: parsed.data.itemKey,
    metadata: { done: parsed.data.done, note: parsed.data.note ?? null },
  })

  return NextResponse.json({ success: true })
}
