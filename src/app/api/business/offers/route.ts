import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { requireAction } from '@/lib/business/access'
import { loadOffersSettings, saveOffersSettings, validateOffersInput, OffersValidationError, QrTagTakenError } from '@/lib/business/offers'
import { loadPlanContext } from '@/lib/business/staff-access'
import { canUseOffers } from '@/lib/plans/features'

const offersSchema = z.object({
  businessId: z.string().uuid().optional(),
  welcomeOfferEnabled: z.boolean(),
  welcomeOfferType: z.enum(['amount_off', 'percent_off']).nullable(),
  welcomeOfferValue: z.number().nullable(),
  couponPrefix: z.string().nullable(),
  couponValidityDays: z.number().nullable(),
  qrTag: z.string().nullable(),
})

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
  const caller = await requireAction(supabase, user, 'offers.manage', requestedBusinessId)
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()
  const settings = await loadOffersSettings(db, caller.businessId)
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

  const caller = await requireAction(supabase, user, 'offers.manage', parsed.data.businessId ?? null)
  if (!caller) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()

  // P0 admin/client management Part D: offers/coupons are a business+
  // feature. A platform admin configuring this on a client's behalf
  // (the admin business detail page's OffersPanel hits this same
  // route) is never blocked by the client's own plan.
  if (!caller.isPlatformAdmin) {
    const planContext = await loadPlanContext(db, caller.businessId)
    if (!canUseOffers(planContext)) {
      return NextResponse.json(
        { error: `Offers/coupons need the business plan or higher. Upgrade from ${planContext.plan} to enable this.` },
        { status: 403 },
      )
    }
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

  try {
    await saveOffersSettings(db, caller.userId, caller.businessId, settings)
  } catch (err) {
    if (err instanceof QrTagTakenError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    throw err
  }

  return NextResponse.json({ success: true, settings })
}
