import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireBusinessAccess, resolveOwnerUserId } from '@/lib/business/access'
import { loadOffersSettings, saveOffersSettings, validateOffersInput, OffersValidationError, QrTagTakenError } from '@/lib/business/offers'

const offersSchema = z.object({
  businessId: z.string().uuid().optional(),
  welcomeOfferEnabled: z.boolean(),
  welcomeOfferType: z.enum(['amount_off', 'percent_off']).nullable(),
  welcomeOfferValue: z.number().nullable(),
  couponPrefix: z.string().nullable(),
  couponValidityDays: z.number().nullable(),
  qrTag: z.string().nullable(),
})

/** Resolves the consent_settings owner key for a request — the
 *  caller's own userId when they're the owner, else the target
 *  business's owner (admin path). */
async function resolveTargetUserId(
  db: ReturnType<typeof supabaseAdmin>,
  caller: { userId: string; businessId: string; isPlatformAdmin: boolean },
): Promise<string | null> {
  if (!caller.isPlatformAdmin) return caller.userId
  return resolveOwnerUserId(db, caller.businessId)
}

/** GET /api/business/offers?businessId=... — M1-4 minimal Offers form. */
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
  const targetUserId = await resolveTargetUserId(db, caller)
  if (!targetUserId) {
    return NextResponse.json({ error: 'This business has no owner to attach Offers settings to.' }, { status: 400 })
  }

  const settings = await loadOffersSettings(db, targetUserId)
  return NextResponse.json({ settings })
}

/** POST /api/business/offers — save the Offers form. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null)
  const parsed = offersSchema.safeParse(body)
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

  let settings
  try {
    settings = validateOffersInput(parsed.data)
  } catch (err) {
    if (err instanceof OffersValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    throw err
  }

  const db = supabaseAdmin()
  const targetUserId = await resolveTargetUserId(db, caller)
  if (!targetUserId) {
    return NextResponse.json({ error: 'This business has no owner to attach Offers settings to.' }, { status: 400 })
  }

  try {
    await saveOffersSettings(db, targetUserId, settings)
  } catch (err) {
    if (err instanceof QrTagTakenError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    throw err
  }

  return NextResponse.json({ success: true, settings })
}
