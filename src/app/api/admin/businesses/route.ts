import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/admin/admin-client'
import { isPlatformAdminEmail } from '@/lib/admin/platform-admin'
import { inviteBusinessMember } from '@/lib/business/invite'
import { isTrialEndingSoon, PLANS } from '@/lib/plans/features'

// Keeps the legacy values alongside Part H's industry list (migration
// 056 widens the CHECK the same way) — old businesses never get
// remapped, the wizard just offers the new list going forward.
const BUSINESS_TYPES = [
  'dress', 'grocery', 'restaurant', 'builder', 'other',
  'dress_shop', 'real_estate', 'restaurant_catering', 'digital_marketing_agency',
] as const

const createBusinessSchema = z.object({
  name: z.string().trim().min(1).max(200),
  type: z.enum(BUSINESS_TYPES),
  city: z.string().trim().min(1).max(200),
  ownerName: z.string().trim().min(1).max(200),
  ownerPhone: z.string().trim().min(1).max(32),
  ownerEmail: z.string().trim().toLowerCase().email(),
  plan: z.enum(PLANS).default('business'),
  language: z.enum(['ta', 'en', 'both']).optional(),
  billingCycle: z.enum(['monthly', 'yearly']).default('monthly'),
  // FormData always sends strings — z.coerce.boolean() would treat
  // the string "false" as truthy, so this compares explicitly instead.
  setupFeePaid: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  setupFeeReference: z.string().trim().max(200).optional(),
  connectionType: z.enum(['coexistence', 'api_only']).optional(),
  notes: z.string().trim().max(2000).optional(),
})

/** Resolves the caller's email and 403s if they're not a platform admin. Returns null (after responding) when denied. */
async function requireAdmin(): Promise<{ id: string; email: string } | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isPlatformAdminEmail(user.email)) return null
  return { id: user.id, email: user.email! }
}

/**
 * GET /api/admin/businesses
 *
 * Platform-admin-only: every business, its owner, its default
 * WhatsApp account, and (via the service-role client, since business
 * RLS was never given an admin carve-out) that business's opt-in
 * count and latest broadcast. The admin check happens here
 * explicitly — this route is the boundary that keeps a shop owner
 * from ever seeing another business's data, not an RLS policy on
 * contacts itself.
 */
export async function GET() {
  const admin = await requireAdmin()
  if (!admin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = supabaseAdmin()

  const { data: businesses, error: bizErr } = await db
    .from('businesses')
    .select('id, name, type, city, plan, status, trial_ends_at, created_at')
    .order('created_at', { ascending: true })
  if (bizErr) {
    return NextResponse.json({ error: bizErr.message }, { status: 500 })
  }

  const { data: owners } = await db.from('business_users').select('business_id, user_id').eq('role', 'owner')
  const ownerUserIdByBusiness = new Map((owners ?? []).map((o) => [o.business_id as string, o.user_id as string]))

  const ownerUserIds = [...new Set(ownerUserIdByBusiness.values())]
  const { data: ownerProfiles } = ownerUserIds.length
    ? await db.from('profiles').select('user_id, full_name, email').in('user_id', ownerUserIds)
    : { data: [] }
  const profileByUserId = new Map((ownerProfiles ?? []).map((p) => [p.user_id as string, p]))

  const { data: accounts } = await db
    .from('whatsapp_accounts')
    .select('business_id, phone_number_id, display_name, status, token_source, is_default')
    .eq('is_default', true)
  const accountByBusiness = new Map((accounts ?? []).map((a) => [a.business_id as string, a]))

  const result = await Promise.all(
    (businesses ?? []).map(async (biz) => {
      const ownerUserId = ownerUserIdByBusiness.get(biz.id as string)
      const ownerProfile = ownerUserId ? profileByUserId.get(ownerUserId) : undefined
      const account = accountByBusiness.get(biz.id as string)

      const [{ count: optInCount }, { data: lastBroadcast }] = await Promise.all([
        db
          .from('contacts')
          .select('id', { count: 'exact', head: true })
          .eq('business_id', biz.id)
          .eq('opt_in_status', 'yes'),
        db
          .from('broadcasts')
          .select('created_at')
          .eq('business_id', biz.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ])

      return {
        id: biz.id,
        name: biz.name,
        type: biz.type,
        city: biz.city,
        plan: biz.plan,
        status: biz.status,
        trial_ends_at: biz.trial_ends_at,
        // M1-5 item 2: "3 days before trial_ends_at, notify the
        // platform admin (admin list badge)" — no cron/email, this
        // list IS the notification surface.
        trial_ending_soon: isTrialEndingSoon(biz),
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
        opt_in_count: optInCount ?? 0,
        last_broadcast_at: (lastBroadcast as { created_at: string } | null)?.created_at ?? null,
      }
    }),
  )

  return NextResponse.json({ businesses: result })
}

/**
 * POST /api/admin/businesses
 *
 * Creates a business and invites its owner (Supabase magic-link
 * invite, same mechanism as the rest of the app's auth — no separate
 * password-reset flow to build). multipart/form-data so the logo can
 * ride along as a real file upload.
 */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const form = await request.formData()
  const parsed = createBusinessSchema.safeParse({
    name: form.get('name'),
    type: form.get('type'),
    city: form.get('city'),
    ownerName: form.get('ownerName'),
    ownerPhone: form.get('ownerPhone'),
    ownerEmail: form.get('ownerEmail'),
    plan: form.get('plan') || undefined,
    language: form.get('language') || undefined,
    billingCycle: form.get('billingCycle') || undefined,
    setupFeePaid: form.get('setupFeePaid') || undefined,
    setupFeeReference: form.get('setupFeeReference') || undefined,
    connectionType: form.get('connectionType') || undefined,
    notes: form.get('notes') || undefined,
  })
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }
  const input = parsed.data
  const logo = form.get('logo')

  const db = supabaseAdmin()

  const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString()

  const { data: business, error: insertErr } = await db
    .from('businesses')
    .insert({
      name: input.name,
      type: input.type,
      city: input.city,
      plan: input.plan,
      trial_ends_at: trialEndsAt,
      status: 'trial',
      language: input.language ?? null,
      billing_cycle: input.billingCycle,
      setup_fee_paid: input.setupFeePaid,
      setup_fee_reference: input.setupFeeReference ?? null,
      connection_type: input.connectionType ?? null,
      notes: input.notes ?? null,
    })
    .select('id, name, type, city, plan, trial_ends_at, status, created_at, language, connection_type')
    .single()
  if (insertErr || !business) {
    return NextResponse.json({ error: insertErr?.message ?? 'Failed to create business' }, { status: 500 })
  }

  if (logo instanceof File && logo.size > 0) {
    const ext = logo.name.split('.').pop() || 'png'
    const path = `${business.id}/logo.${ext}`
    const { error: uploadErr } = await db.storage
      .from('business-logos')
      .upload(path, await logo.arrayBuffer(), { contentType: logo.type, upsert: true })
    if (!uploadErr) {
      const { data: pub } = db.storage.from('business-logos').getPublicUrl(path)
      await db.from('businesses').update({ logo_url: pub.publicUrl }).eq('id', business.id)
    }
  }

  const ownerResult = await inviteBusinessMember({
    db,
    businessId: business.id as string,
    email: input.ownerEmail,
    fullName: input.ownerName,
    role: 'owner',
    invitedBy: admin.id,
    redirectOrigin: request.nextUrl.origin,
  })
  if ('error' in ownerResult) {
    return NextResponse.json({ error: ownerResult.error }, { status: 500 })
  }

  await db.from('audit_log').insert({
    admin_user_id: admin.id,
    admin_email: admin.email,
    action: 'business_created',
    target_business_id: business.id,
    metadata: { name: input.name, owner_email: input.ownerEmail, owner_phone: input.ownerPhone },
  })

  return NextResponse.json({ business, owner: ownerResult }, { status: 201 })
}
