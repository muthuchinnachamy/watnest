import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireBusinessAccess } from '@/lib/business/access'
import { connectWhatsAppNumber } from '@/lib/whatsapp/connect-number'
import { writeAuditLog } from '@/lib/audit/log'

const connectSchema = z.object({
  businessId: z.string().uuid().optional(),
  wabaId: z.string().trim().min(1),
  phoneNumberId: z.string().trim().min(1),
  // STATUS.md open item 2: an API-only client's number may already
  // have its own 2-step verification PIN set from their Embedded
  // Signup — the admin supplies it instead of us generating one.
  pin: z.string().regex(/^\d{6}$/, '6-digit PIN').optional(),
})

/**
 * POST /api/business/whatsapp-accounts/connect — M1-4 "Connect number
 * (manual)". Owner (their own business, businessId may be omitted) or
 * platform admin (any business, businessId required) only — same
 * boundary as canAccessSettings/requireOwnBusiness, extended for the
 * admin impersonation path (see src/lib/business/access.ts).
 *
 * Always uses WHATSAPP_SYSTEM_TOKEN — the partner-shared onboarding
 * path never accepts a caller-supplied access token.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null)
  const parsed = connectSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const caller = await requireBusinessAccess(supabase, user, parsed.data.businessId ?? null)
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const systemToken = process.env.WHATSAPP_SYSTEM_TOKEN
  if (!systemToken) {
    return NextResponse.json({ error: 'WHATSAPP_SYSTEM_TOKEN is not configured on the server.' }, { status: 500 })
  }

  const db = supabaseAdmin()
  const result = await connectWhatsAppNumber(db, {
    businessId: caller.businessId,
    wabaId: parsed.data.wabaId,
    phoneNumberId: parsed.data.phoneNumberId,
    accessToken: systemToken,
    pin: parsed.data.pin,
  })

  if (result.success) {
    await writeAuditLog(db, {
      actorUserId: caller.userId,
      actorEmail: user.email ?? null,
      actorRole: caller.isPlatformAdmin ? 'platform_admin' : 'owner',
      action: 'whatsapp_connected',
      businessId: caller.businessId,
      targetType: 'whatsapp_accounts',
      metadata: { phone_number_id: parsed.data.phoneNumberId },
    })
  }

  return NextResponse.json(result, { status: result.success ? 200 : 400 })
}
