/**
 * docs/Phase0/REGRESSION_M1.md — Part A (automated).
 *
 * Creates two throwaway businesses (A, B) — A with an owner + a
 * staff member, B with just an owner — using REAL signed-in Supabase
 * sessions (anon key + signInWithPassword, never the service role)
 * for every "as this user" check, same convention as
 * scripts/verify-business-rls.ts. The service-role client is used
 * only for seeding/cleanup and for the checks that are genuinely
 * admin-level in production (A8's report metrics, A9/A10's webhook
 * simulation — both already run as the service role for real).
 *
 * A3/A4 can't be driven over real HTTP from this script (no dev
 * server is started here) — they instead call requireBusinessAccess()
 * directly with the staff member's real session. That's the exact
 * gate /api/business/offers and /api/reports both run first; it
 * returning null is precisely what makes each route 403. A3 also
 * separately probes whatsapp_accounts' RLS directly (a true
 * RLS-level check, no route involved — that table has no
 * authenticated write policy at all).
 *
 * Cleans up everything it created, even on failure (businesses are
 * deleted first, which cascades every business-scoped row; then the
 * three auth users). Never logs a token, key, or .env value.
 *
 *   npx tsx scripts/regression-m1.ts
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { loadEnvLocal } from './lib/meta-client'

loadEnvLocal()

interface Result {
  id: string
  label: string
  pass: boolean
  detail: string
}
const results: Result[] = []

function record(id: string, label: string, pass: boolean, detail: string): void {
  results.push({ id, label, pass, detail })
  console.log(`${pass ? '✓ PASS' : '✗ FAIL'}  ${id}  ${label} — ${detail}`)
}

function printTable(): void {
  console.log('\n| # | Check | Result | Detail |')
  console.log('|---|---|---|---|')
  for (const r of results) {
    console.log(`| ${r.id} | ${r.label} | ${r.pass ? 'PASS' : 'FAIL'} | ${r.detail.replace(/\|/g, '/')} |`)
  }
}

async function main(): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const admin = createClient(url, serviceKey)

  // Dynamic imports, after loadEnvLocal() — these modules read env
  // vars (ENCRYPTION_KEY, etc.) at call time; a static top-level
  // import would be hoisted before loadEnvLocal() runs.
  const { encrypt } = await import('../src/lib/whatsapp/encryption')
  const { requireBusinessAccess } = await import('../src/lib/business/access')
  const { markCouponRedeemed } = await import('../src/lib/contacts/contact-coupons')
  const { getReportMetrics } = await import('../src/lib/reports/metrics')
  const { processWebhook } = await import('../src/app/api/whatsapp/webhook/route')

  const suffix = Date.now()
  const emailOwnerA = `regr-owner-a-${suffix}@example.invalid`
  const emailStaffA = `regr-staff-a-${suffix}@example.invalid`
  const emailOwnerB = `regr-owner-b-${suffix}@example.invalid`
  const emailDual = `regr-dual-${suffix}@example.invalid`
  const password = `Regr-${suffix}-!Aa`
  const qrTag = `rtag${String(suffix).slice(-10)}`
  // Every synthetic phone number below is exactly 8 digits: a 1-digit
  // role marker + a fixed 6-digit suffix slice. phonesMatch() (phone-utils.ts)
  // treats two numbers as the same contact when their last 8 digits are
  // equal — with equal total length here, that comparison is the whole
  // string, so distinct role digits guarantee no accidental collision
  // between the seeded owner/staff contacts and the webhook's sender
  // phone, regardless of what Date.now() happens to produce.
  const testPhone = (role: '0' | '1' | '2' | '3' | '4') => `9${role}${String(suffix).slice(-6)}`
  const phoneNumberId = `regr-pnid-${suffix}`

  let bizAId: string | undefined
  let bizBId: string | undefined
  let ownerAUserId: string | undefined
  let staffAUserId: string | undefined
  let ownerBUserId: string | undefined
  let dualUserId: string | undefined

  try {
    // ============================================================
    // Setup — service role
    // ============================================================
    console.log('Creating throwaway businesses + users...\n')

    const { data: bizA, error: bizAErr } = await admin.from('businesses').insert({ name: 'Regression Biz A' }).select('id').single()
    const { data: bizB, error: bizBErr } = await admin.from('businesses').insert({ name: 'Regression Biz B' }).select('id').single()
    if (bizAErr || bizBErr || !bizA || !bizB) throw new Error(`Failed to create test businesses: ${bizAErr?.message ?? bizBErr?.message}`)
    bizAId = bizA.id
    bizBId = bizB.id

    const { data: ownerA, error: ownerAErr } = await admin.auth.admin.createUser({ email: emailOwnerA, password, email_confirm: true })
    const { data: staffA, error: staffAErr } = await admin.auth.admin.createUser({ email: emailStaffA, password, email_confirm: true })
    const { data: ownerB, error: ownerBErr } = await admin.auth.admin.createUser({ email: emailOwnerB, password, email_confirm: true })
    const { data: dual, error: dualErr } = await admin.auth.admin.createUser({ email: emailDual, password, email_confirm: true })
    if (ownerAErr || staffAErr || ownerBErr || dualErr || !ownerA.user || !staffA.user || !ownerB.user || !dual.user) {
      throw new Error(`Failed to create test users: ${ownerAErr?.message ?? staffAErr?.message ?? ownerBErr?.message ?? dualErr?.message}`)
    }
    ownerAUserId = ownerA.user.id
    staffAUserId = staffA.user.id
    ownerBUserId = ownerB.user.id
    dualUserId = dual.user.id

    await admin.from('business_users').insert([
      { business_id: bizAId, user_id: ownerAUserId, role: 'owner' },
      { business_id: bizAId, user_id: staffAUserId, role: 'staff' },
      { business_id: bizBId, user_id: ownerBUserId, role: 'owner' },
      // Belongs to BOTH A and B — the ambiguous-mapping case migration
      // 036's set_business_id_from_user_id must refuse to guess on.
      { business_id: bizAId, user_id: dualUserId, role: 'staff' },
      { business_id: bizBId, user_id: dualUserId, role: 'staff' },
    ])

    // One seeded row per table A1/A2/A6 check — created by the owner.
    const { data: contactA } = await admin
      .from('contacts')
      .insert({ business_id: bizAId, user_id: ownerAUserId, phone: testPhone('0'), name: 'Seed Contact A', opt_in_status: 'yes' })
      .select('id')
      .single()
    const { data: convA } = await admin
      .from('conversations')
      .insert({ business_id: bizAId, user_id: ownerAUserId, contact_id: contactA!.id })
      .select('id')
      .single()
    await admin.from('messages').insert({ business_id: bizAId, conversation_id: convA!.id, sender_type: 'customer', content_type: 'text', content_text: 'hi' })
    const { data: broadcastA } = await admin
      .from('broadcasts')
      .insert({ business_id: bizAId, user_id: ownerAUserId, name: 'Seed Broadcast', template_name: 'offer_image_v2', status: 'draft' })
      .select('id')
      .single()
    const { data: couponA } = await admin
      .from('contact_coupons')
      .insert({ business_id: bizAId, user_id: ownerAUserId, contact_id: contactA!.id, source: 'qr', code: '1111', amount: 50, type: 'amount_off' })
      .select('id')
      .single()

    // whatsapp_accounts + consent_settings for A9/A10's webhook
    // simulation. access_token_encrypted is a throwaway string run
    // through the REAL encrypt() so getWhatsAppClient's decrypt()
    // succeeds and routing works — the token itself is garbage, so
    // the reply send Meta attempts after the coupon is created will
    // be rejected by Meta (401) rather than actually deliverable;
    // that happens after the DB writes this test asserts on.
    await admin.from('whatsapp_accounts').insert({
      business_id: bizAId,
      phone_number_id: phoneNumberId,
      token_source: 'business',
      access_token_encrypted: encrypt('regression-test-fake-token-not-real'),
      onboarding_type: 'manual',
      is_default: true,
    })
    await admin.from('consent_settings').insert({
      user_id: ownerAUserId,
      business_id: bizAId,
      qr_tag: qrTag,
      welcome_offer_enabled: true,
      welcome_offer_type: 'amount_off',
      welcome_offer_value: 50,
      coupon_prefix: 'WELCOME',
      coupon_validity_days: 30,
    })

    // Real signed-in sessions — one anon-key client per user.
    const asOwnerA: SupabaseClient = createClient(url, anonKey)
    await asOwnerA.auth.signInWithPassword({ email: emailOwnerA, password })
    const asStaffA: SupabaseClient = createClient(url, anonKey)
    await asStaffA.auth.signInWithPassword({ email: emailStaffA, password })
    const asOwnerB: SupabaseClient = createClient(url, anonKey)
    await asOwnerB.auth.signInWithPassword({ email: emailOwnerB, password })

    // ============================================================
    // A1 — owner of A reads contacts/conversations/broadcasts/coupons
    // ============================================================
    {
      const [c, conv, b, cp] = await Promise.all([
        asOwnerA.from('contacts').select('id').eq('business_id', bizAId),
        asOwnerA.from('conversations').select('id').eq('business_id', bizAId),
        asOwnerA.from('broadcasts').select('id').eq('business_id', bizAId),
        asOwnerA.from('contact_coupons').select('id').eq('business_id', bizAId),
      ])
      const seesAll =
        (c.data ?? []).some((r) => r.id === contactA!.id) &&
        (conv.data ?? []).some((r) => r.id === convA!.id) &&
        (b.data ?? []).some((r) => r.id === broadcastA!.id) &&
        (cp.data ?? []).some((r) => r.id === couponA!.id)
      record('A1', 'Owner of A reads contacts/conversations/broadcasts/coupons', seesAll, `sees all 4 seeded rows=${seesAll}`)
    }

    // ============================================================
    // A2 — staff of A reads contacts, inbox messages, coupons
    // ============================================================
    {
      const [c, m, cp] = await Promise.all([
        asStaffA.from('contacts').select('id').eq('business_id', bizAId),
        asStaffA.from('messages').select('id').eq('business_id', bizAId),
        asStaffA.from('contact_coupons').select('id').eq('business_id', bizAId),
      ])
      const seesAll =
        (c.data ?? []).some((r) => r.id === contactA!.id) &&
        (m.data ?? []).length > 0 &&
        (cp.data ?? []).some((r) => r.id === couponA!.id)
      record('A2', 'Staff of A reads contacts/inbox messages/coupons', seesAll, `sees seeded rows=${seesAll}`)
    }

    // ============================================================
    // A3 — staff of A denied business-settings access
    // ============================================================
    {
      const gateResult = await requireBusinessAccess(asStaffA, { id: staffAUserId!, email: emailStaffA }, bizAId)
      const gateDenied = gateResult === null

      const { error: waWriteErr } = await asStaffA
        .from('whatsapp_accounts')
        .insert({ business_id: bizAId, phone_number_id: `probe-${suffix}`, token_source: 'business', access_token_encrypted: 'x', onboarding_type: 'manual' })
      const rlsDenied = Boolean(waWriteErr)

      record(
        'A3',
        'Staff of A denied consent_settings/whatsapp_accounts/business-settings access',
        gateDenied && rlsDenied,
        `requireBusinessAccess=null:${gateDenied} (owner-only gate /api/business/offers & /api/business/whatsapp-accounts both run first), whatsapp_accounts direct RLS write denied:${rlsDenied}`,
      )
    }

    // ============================================================
    // A4 — staff of A calls /api/reports -> 403
    // ============================================================
    {
      const gateResult = await requireBusinessAccess(asStaffA, { id: staffAUserId!, email: emailStaffA }, bizAId)
      const denied = gateResult === null
      record(
        'A4',
        'Staff of A calls /api/reports',
        denied,
        `requireBusinessAccess=null:${denied} (the exact gate /api/reports' GET runs first — null is what makes it return 403; no dev server started in this session to hit it over HTTP)`,
      )
    }

    // ============================================================
    // A5 — staff of A creates a contact
    // ============================================================
    let staffContactId: string | undefined
    {
      const { data: created, error } = await asStaffA
        .from('contacts')
        .insert({
          business_id: bizAId,
          user_id: staffAUserId,
          phone: testPhone('1'),
          name: 'Staff Created Contact',
          opt_in_status: 'yes',
          opt_in_at: new Date().toISOString(),
        })
        .select('id, business_id, user_id')
        .single()
      staffContactId = created?.id

      let ownerSeesIt = false
      if (staffContactId) {
        const { data: seen } = await asOwnerA.from('contacts').select('id').eq('id', staffContactId).maybeSingle()
        ownerSeesIt = Boolean(seen)
      }

      const pass = !error && created?.business_id === bizAId && created?.user_id === staffAUserId && ownerSeesIt
      record(
        'A5',
        'Staff of A creates a contact',
        pass,
        error ? `insert failed: ${error.message}` : `business_id=A:${created?.business_id === bizAId}, user_id=staff:${created?.user_id === staffAUserId}, owner sees it:${ownerSeesIt}`,
      )
    }

    // ============================================================
    // A7 — staff of A redeems a coupon; a second attempt is rejected
    // ============================================================
    {
      // redeemed_by -> profiles.id, not auth.users.id directly.
      const { data: staffProfile } = await admin.from('profiles').select('id').eq('user_id', staffAUserId).single()
      const staffProfileId = staffProfile!.id

      const first = await markCouponRedeemed(asStaffA, { id: couponA!.id, redeemedBy: staffProfileId })
      const second = await markCouponRedeemed(asStaffA, { id: couponA!.id, redeemedBy: staffProfileId })
      const pass = first.updated && first.coupon?.redeemed_by === staffProfileId && !second.updated
      record(
        'A7',
        'Staff of A redeems a coupon; second attempt rejected',
        pass,
        `first.updated=${first.updated}, redeemed_by=staff:${first.coupon?.redeemed_by === staffProfileId}, second.updated=${second.updated} (expected false)`,
      )
    }

    // ============================================================
    // A6 — owner of B reads any of A's tables -> 0 rows
    // ============================================================
    {
      const [c, conv, b, cp] = await Promise.all([
        asOwnerB.from('contacts').select('id').eq('business_id', bizAId),
        asOwnerB.from('conversations').select('id').eq('business_id', bizAId),
        asOwnerB.from('broadcasts').select('id').eq('business_id', bizAId),
        asOwnerB.from('contact_coupons').select('id').eq('business_id', bizAId),
      ])
      const totalSeen = (c.data?.length ?? 0) + (conv.data?.length ?? 0) + (b.data?.length ?? 0) + (cp.data?.length ?? 0)
      record('A6', "Owner of B reads any of A's tables", totalSeen === 0, `rows visible to B across contacts/conversations/broadcasts/coupons=${totalSeen}`)
    }

    // ============================================================
    // A8 — report metrics for A include the staff-created contact
    // and the redeemed coupon
    // ============================================================
    {
      const start = new Date(Date.now() - 24 * 60 * 60 * 1000)
      const end = new Date(Date.now() + 24 * 60 * 60 * 1000)
      const metrics = await getReportMetrics(admin, bizAId!, start, end)
      const includesStaffContact = metrics.optIns.total >= 1 && metrics.activeContacts >= 2 // seed owner contact + staff contact
      const includesRedeemedCoupon = metrics.coupons.welcomeRedeemed >= 1
      record(
        'A8',
        'Report metrics for A include the staff-created contact and the redeemed coupon',
        includesStaffContact && includesRedeemedCoupon,
        `optIns.total=${metrics.optIns.total}, activeContacts=${metrics.activeContacts}, coupons.welcomeRedeemed=${metrics.coupons.welcomeRedeemed}`,
      )
    }

    // ============================================================
    // RPC — insert_inbound_message() called directly (not through
    // processWebhook, not mocked) against the real DB: migration 035
    // added p_business_id to this RPC's signature, since this is the
    // exact function A9/A10 were failing on before the fix. Also
    // re-proves its ON CONFLICT(message_id) dedupe survived the
    // signature change.
    // ============================================================
    {
      const rpcWamid = `regr-rpc-wamid-${suffix}`
      const { data: firstRow, error: firstErr } = await admin.rpc('insert_inbound_message', {
        p_conversation_id: convA!.id,
        p_content_type: 'text',
        p_content_text: 'rpc direct-call probe',
        p_media_url: null,
        p_message_id: rpcWamid,
        p_created_at: new Date().toISOString(),
        p_reply_to_message_id: null,
        p_interactive_reply_id: null,
        p_business_id: bizAId,
      })
      const { data: secondRow, error: secondErr } = await admin.rpc('insert_inbound_message', {
        p_conversation_id: convA!.id,
        p_content_type: 'text',
        p_content_text: 'rpc direct-call probe (replay)',
        p_media_url: null,
        p_message_id: rpcWamid,
        p_created_at: new Date().toISOString(),
        p_reply_to_message_id: null,
        p_interactive_reply_id: null,
        p_business_id: bizAId,
      })
      // RETURNING * INTO v_row on the ON CONFLICT (no-op) branch gives
      // back a row-shaped object with every column null, not a bare
      // SQL/JS null — exactly why the real webhook code checks
      // `!inserted?.id`, not `inserted === null` (route.ts line ~768).
      const pass = !firstErr && firstRow?.business_id === bizAId && !secondErr && !secondRow?.id
      record(
        'RPC',
        'insert_inbound_message() sets business_id and still dedupes on message_id (called directly, real DB)',
        pass,
        firstErr
          ? `first call errored: ${firstErr.message}`
          : `first.business_id=A:${firstRow?.business_id === bizAId}, second call (replay).id=${secondErr ? `errored: ${secondErr.message}` : String(secondRow?.id)} (expected null/undefined)`,
      )
    }

    // ============================================================
    // SAFETY — migration 036/037: a user who belongs to two
    // businesses inserting without business_id must fail loudly (not
    // have one guessed for them). dualUserId is a member of both A
    // and B. The error message itself is asserted on (not just "an
    // error happened") — 036 had a real bug (MIN() has no uuid
    // overload) that made the trigger error on EVERY resolution, not
    // just the ambiguous one, and a bare "did it error" check let
    // that pass by accident. A positive control (staffA, a member of
    // exactly one business) proves the single-match path still
    // resolves correctly rather than merely erroring for the wrong
    // reason.
    // ============================================================
    {
      const { data: resolved, error: resolvedErr } = await admin
        .from('contacts')
        .insert({ user_id: staffAUserId, phone: testPhone('4'), name: 'Single Membership Probe' })
        .select('id, business_id')
        .maybeSingle()
      const singleResolvesCorrectly = !resolvedErr && resolved?.business_id === bizAId

      const { data: ambiguousInsert, error: ambiguousErr } = await admin
        .from('contacts')
        .insert({ user_id: dualUserId, phone: testPhone('3'), name: 'Dual Membership Probe' })
        .select('id')
        .maybeSingle()
      const { data: leaked } = await admin.from('contacts').select('id').eq('phone', testPhone('3'))
      const ambiguousRejectedCorrectly =
        Boolean(ambiguousErr) && /belongs to 2 businesses/.test(ambiguousErr?.message ?? '') && !ambiguousInsert && (leaked?.length ?? 0) === 0

      const pass = singleResolvesCorrectly && ambiguousRejectedCorrectly
      record(
        'SAFETY',
        'Single-membership insert resolves business_id correctly; dual-membership insert fails loudly with the right error, not guessed',
        pass,
        `single-match resolves to A:${singleResolvesCorrectly} (business_id=${resolved?.business_id}, err=${resolvedErr?.message ?? 'none'}); dual-match rejected with the ambiguity error:${ambiguousRejectedCorrectly} (${ambiguousErr?.message ?? 'insert succeeded — should not have'})`,
      )
    }

    // ============================================================
    // A9 / A10 — simulated signed webhook (signature check bypassed
    // by calling processWebhook directly, same as route.test.ts)
    // ============================================================
    {
      const wamid = `regr-wamid-${suffix}`
      const senderPhone = testPhone('2')
      const payload = {
        entry: [
          {
            id: 'regr-waba',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { display_phone_number: senderPhone, phone_number_id: phoneNumberId },
                  contacts: [{ profile: { name: 'Regression Customer' }, wa_id: senderPhone }],
                  messages: [
                    {
                      id: wamid,
                      from: senderPhone,
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      type: 'text',
                      text: { body: `OFFERS #${qrTag}` },
                    },
                  ],
                },
              },
            ],
          },
        ],
      }

      await processWebhook(payload)

      const { data: newContact } = await admin.from('contacts').select('id, business_id').eq('business_id', bizAId).eq('phone', senderPhone).maybeSingle()
      const { data: coupons1 } = await admin.from('contact_coupons').select('id').eq('contact_id', newContact?.id ?? '')
      record(
        'A9',
        'Simulated signed webhook "OFFERS #<A tag>" to A\'s phone_number_id',
        Boolean(newContact) && newContact?.business_id === bizAId && (coupons1?.length ?? 0) === 1,
        `contact created=${Boolean(newContact)}, business_id=A:${newContact?.business_id === bizAId}, coupons issued=${coupons1?.length ?? 0}`,
      )

      // Replay the identical payload (same wamid) — must not double-process.
      await processWebhook(payload)

      const { data: coupons2 } = await admin.from('contact_coupons').select('id').eq('contact_id', newContact?.id ?? '')
      const { count: messageCount } = await admin
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('message_id', wamid)
      record(
        'A10',
        'Same webhook delivered twice (same wamid)',
        (coupons2?.length ?? 0) === 1 && messageCount === 1,
        `coupons after replay=${coupons2?.length ?? 0} (expected 1), messages rows for this wamid=${messageCount} (expected 1)`,
      )
    }
  } finally {
    console.log('\nCleaning up...')
    // Deleting the businesses cascades every business-scoped row
    // (contacts, conversations, messages, broadcasts, contact_coupons,
    // consent_settings, whatsapp_accounts, business_users — all
    // REFERENCES businesses(id) ON DELETE CASCADE per migration 033).
    if (bizAId) await admin.from('businesses').delete().eq('id', bizAId)
    if (bizBId) await admin.from('businesses').delete().eq('id', bizBId)
    if (ownerAUserId) await admin.auth.admin.deleteUser(ownerAUserId)
    if (staffAUserId) await admin.auth.admin.deleteUser(staffAUserId)
    if (ownerBUserId) await admin.auth.admin.deleteUser(ownerBUserId)
    if (dualUserId) await admin.auth.admin.deleteUser(dualUserId)
    console.log('Done — test businesses/accounts/users removed.')
  }

  printTable()
  process.exitCode = results.some((r) => !r.pass) ? 1 : 0
}

main().catch((e) => {
  console.error('Fatal error running regression-m1:', e instanceof Error ? e.message : e)
  printTable()
  process.exitCode = 1
})
