import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireBusinessAccess } from '@/lib/business/access'
import { completeEmbeddedSignup } from '@/lib/whatsapp/embedded-signup'
import { writeAuditLog } from '@/lib/audit/log'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

const embeddedSignupSchema = z.object({
  businessId: z.string().uuid().optional(),
  code: z.string().trim().min(1),
  wabaId: z.string().trim().regex(/^\d+$/, 'wabaId must be numeric'),
  phoneNumberId: z.string().trim().regex(/^\d+$/, 'phoneNumberId must be numeric'),
  connectionType: z.enum(['coexistence', 'api_only']),
})

/**
 * POST /api/whatsapp/embedded-signup — STATUS.md open item 3, in-app
 * Embedded Signup v4 + Coexistence (docs/Phase0/COEXISTENCE_EMBEDDED_SIGNUP.md
 * Part D). Gated behind ES_ENABLED: returns 404 (not 403) when off, so
 * its existence isn't revealed to a client probing the API before the
 * feature ships. Owner of the current business or platform admin only
 * — business_id always comes from the session/caller resolution,
 * never trusted from the request body, same boundary as
 * /api/business/whatsapp-accounts/connect.
 */
export async function POST(request: NextRequest) {
  if (process.env.ES_ENABLED !== 'true') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const body = await request.json().catch(() => null)
  const parsed = embeddedSignupSchema.safeParse(body)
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

  const rate = checkRateLimit(`embedded-signup:${caller.businessId}`, { limit: 5, windowMs: 60_000 })
  if (!rate.success) {
    return rateLimitResponse(rate)
  }

  const db = supabaseAdmin()
  const result = await completeEmbeddedSignup(db, {
    businessId: caller.businessId,
    code: parsed.data.code,
    wabaId: parsed.data.wabaId,
    phoneNumberId: parsed.data.phoneNumberId,
    connectionType: parsed.data.connectionType,
  })

  if (result.success) {
    await writeAuditLog(db, {
      actorUserId: caller.userId,
      actorEmail: user.email ?? null,
      actorRole: caller.isPlatformAdmin ? 'platform_admin' : 'owner',
      action: 'whatsapp_connected',
      businessId: caller.businessId,
      targetType: 'whatsapp_accounts',
      metadata: { phone_number_id: parsed.data.phoneNumberId, onboarding_type: parsed.data.connectionType },
    })
  }

  return NextResponse.json(result, { status: result.success ? 200 : 400 })
}
