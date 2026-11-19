import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Contact } from '@/types'

/**
 * Where a contact's consent decision was captured. Kept in sync with
 * the `contacts_opt_in_source_check` and
 * `contact_consent_events_source_check` CHECK constraints in
 * supabase/migrations/013_contact_consent.sql — update all three
 * together.
 *
 * 'qr' is the wa.me prefilled-text opt-in path ("OFFERS #<source>");
 * 'keyword' is a plain STOP/START-style keyword match
 * (src/lib/contacts/consent-webhook.ts) — both are self-service, but
 * from different entry points, so they stay distinct values rather
 * than one being folded into the other.
 */
export const CONSENT_SOURCES = [
  'qr',
  'link',
  'keyword',
  'broadcast_yes',
  'import',
  'manual',
  'bill',
  'referral',
] as const

export type ConsentSource = (typeof CONSENT_SOURCES)[number]

const contactId = z.string().uuid()
const rawMessageId = z.string().trim().min(1).max(256).optional()

const recordOptInSchema = z.object({
  contactId,
  source: z.enum(CONSENT_SOURCES),
  consentText: z.string().trim().min(1).max(2000).optional(),
  rawMessageId,
  /** Placement within `source` — e.g. which QR standee (counter/bill/
   *  poster/...) for source='qr'. See migration 016. */
  channel: z.string().trim().min(1).max(100).optional(),
})

const recordOptOutSchema = z.object({
  contactId,
  source: z.enum(CONSENT_SOURCES).optional(),
  rawMessageId,
})

export type RecordOptInInput = z.input<typeof recordOptInSchema>
export type RecordOptOutInput = z.input<typeof recordOptOutSchema>

/**
 * Calls the `record_consent_event` Postgres function (migration 013,
 * extended with `channel` in 016), which updates `contacts.opt_in_status`
 * and appends a row to
 * `contact_consent_events` atomically. Works with any Supabase client —
 * an authenticated browser/server client is scoped to the caller's own
 * contacts by RLS; a service-role client (the webhook's STOP/START
 * keyword handling — src/lib/contacts/consent-webhook.ts) bypasses
 * RLS and can act on behalf of any tenant.
 */
async function callRecordConsentEvent(
  supabase: SupabaseClient,
  event: 'opt_in' | 'opt_out',
  args: {
    contactId: string
    source?: string
    consentText?: string
    rawMessageId?: string
    channel?: string
  },
): Promise<Contact> {
  const { data, error } = await supabase.rpc('record_consent_event', {
    p_contact_id: args.contactId,
    p_event: event,
    p_source: args.source ?? null,
    p_consent_text: args.consentText ?? null,
    p_raw_message_id: args.rawMessageId ?? null,
    p_channel: args.channel ?? null,
  })

  if (error) throw new Error(error.message)
  if (!data) throw new Error('record_consent_event returned no row')
  return data as Contact
}

/** Opts a contact in. `source` is required — every opt-in must say how it was obtained. */
export async function recordOptIn(
  supabase: SupabaseClient,
  input: RecordOptInInput,
): Promise<Contact> {
  const parsed = recordOptInSchema.parse(input)
  return callRecordConsentEvent(supabase, 'opt_in', parsed)
}

/** Opts a contact out (STOP/unsubscribe). `source` is optional — e.g. omitted for a raw STOP reply. */
export async function recordOptOut(
  supabase: SupabaseClient,
  input: RecordOptOutInput,
): Promise<Contact> {
  const parsed = recordOptOutSchema.parse(input)
  return callRecordConsentEvent(supabase, 'opt_out', parsed)
}
