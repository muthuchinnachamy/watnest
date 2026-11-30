/**
 * Dev-only: resets a contact's demo state so the full catalog demo
 * (docs/phase0/DEMO_CATALOG_FLOW.md) can be re-run from the start on
 * the same WhatsApp number — clears last_demo_sent_at (so the next
 * "Hi" replays the video instead of hitting the 24h repeat throttle),
 * language (so Step 1's language buttons show again), and
 * bot_paused_until (undoes an ask_details/talk_to_shop pause).
 *
 * Scoped to DEMO_BUSINESS_ID for safety — refuses to touch a contact
 * that belongs to a different business, even if given its id/phone.
 *
 *   npx tsx scripts/reset-demo-contact.ts --phone <phone>
 *   npx tsx scripts/reset-demo-contact.ts --contact <contact-id>
 */
import { createClient } from '@supabase/supabase-js'
import { loadEnvLocal } from './lib/meta-client'

function parseArgs(argv: string[]): { phone: string | null; contactId: string | null } {
  let phone: string | null = null
  let contactId: string | null = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--phone') phone = argv[++i] ?? null
    if (argv[i] === '--contact') contactId = argv[++i] ?? null
  }
  return { phone, contactId }
}

async function main() {
  loadEnvLocal()

  const { phone, contactId } = parseArgs(process.argv.slice(2))
  if (!phone && !contactId) {
    console.error('Usage: npx tsx scripts/reset-demo-contact.ts --phone <phone> | --contact <contact-id>')
    process.exitCode = 1
    return
  }

  const demoBusinessId = process.env.DEMO_BUSINESS_ID
  if (!demoBusinessId) {
    console.error('✗ DEMO_BUSINESS_ID not set — refusing to guess which business this contact belongs to.')
    process.exitCode = 1
    return
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) {
    console.error('✗ NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set.')
    process.exitCode = 1
    return
  }
  const db = createClient(url, serviceKey)

  // normalizePhone lives behind a Next.js path alias (@/lib/...) that
  // tsx can't resolve standalone outside the Next build — a plain
  // digits-only match is enough for this dev tool's own lookup.
  const digitsOnly = phone ? phone.replace(/\D/g, '') : null

  const query = db.from('contacts').select('id, name, phone, business_id').eq('business_id', demoBusinessId)
  const { data: contact, error } = contactId
    ? await query.eq('id', contactId).maybeSingle()
    : await query.ilike('phone', `%${digitsOnly}%`).maybeSingle()

  if (error || !contact) {
    console.error(`✗ No contact on the demo business (${demoBusinessId}) matching ${contactId ?? phone}: ${error?.message ?? 'not found'}`)
    process.exitCode = 1
    return
  }

  const { error: updateErr } = await db
    .from('contacts')
    .update({ last_demo_sent_at: null, language: null, bot_paused_until: null, updated_at: new Date().toISOString() })
    .eq('id', contact.id)

  if (updateErr) {
    console.error(`✗ Reset failed: ${updateErr.message}`)
    process.exitCode = 1
    return
  }

  console.log(`✓ Reset demo state for ${contact.name ?? contact.phone} (${contact.id})`)
  console.log('  last_demo_sent_at, language, bot_paused_until all cleared — text "Hi" to restart the demo from the top.')
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
