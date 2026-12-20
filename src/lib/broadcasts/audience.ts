import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contact, MessageTemplate } from '@/types';
import { isValidE164, sanitizePhoneForMeta } from '@/lib/whatsapp/phone-utils';

export type CustomFieldOperator = 'is' | 'is_not' | 'contains';

export interface CustomFieldFilter {
  fieldId: string;
  operator: CustomFieldOperator;
  value: string;
}

export interface AudienceConfig {
  type: 'all' | 'tags' | 'custom_field' | 'csv';
  tagIds?: string[];
  customField?: CustomFieldFilter;
  csvContacts?: { phone: string; name?: string }[];
  /** Contacts carrying any of these tags are subtracted from the result. */
  excludeTagIds?: string[];
}

export interface AudiencePartition {
  eligible: Contact[];
  excluded: {
    notOptedIn: Contact[];
    frequencyCapped: Contact[];
    invalid: Contact[];
  };
}

/**
 * Pure partitioning — no I/O, trivially unit-testable. Each candidate
 * falls into exactly one bucket, checked in this order: invalid phone
 * (a structural problem independent of consent) → not opted in → over
 * the frequency cap → eligible. `frequencyCappedIds` is pre-resolved
 * by the caller so this function stays synchronous.
 *
 * `enforceConsent` is false only for non-Marketing templates (Utility/
 * Authentication) — see resolveBroadcastAudience. Everyone still goes
 * through the invalid-phone check regardless.
 */
export function partitionEligibility(
  candidates: Contact[],
  frequencyCappedIds: Set<string>,
  enforceConsent: boolean,
): AudiencePartition {
  const eligible: Contact[] = [];
  const notOptedIn: Contact[] = [];
  const frequencyCapped: Contact[] = [];
  const invalid: Contact[] = [];

  for (const contact of candidates) {
    const sanitized = sanitizePhoneForMeta(contact.phone);
    if (!contact.phone || !isValidE164(sanitized)) {
      invalid.push(contact);
      continue;
    }
    if (enforceConsent && contact.opt_in_status !== 'yes') {
      notOptedIn.push(contact);
      continue;
    }
    if (enforceConsent && frequencyCappedIds.has(contact.id)) {
      frequencyCapped.push(contact);
      continue;
    }
    eligible.push(contact);
  }

  return { eligible, excluded: { notOptedIn, frequencyCapped, invalid } };
}

const DEFAULT_FREQUENCY_CAP = 2;
const FREQUENCY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** Statuses that represent an actual send — pending/failed/skipped
 *  never reached the contact, so they don't count toward the cap. */
const RECEIVED_STATUSES = ['sent', 'delivered', 'read', 'replied'];

/**
 * Contact ids that have received >= `cap` Marketing-category
 * broadcasts in the rolling 7-day window ending at `now`. Scoped to
 * `userId` explicitly throughout (never relies solely on RLS) so this
 * stays correct even if ever called with a service-role client.
 */
export async function resolveFrequencyCappedIds(
  db: SupabaseClient,
  userId: string,
  contactIds: string[],
  cap: number,
  now: Date = new Date(),
): Promise<Set<string>> {
  if (contactIds.length === 0) return new Set();

  const windowStart = new Date(now.getTime() - FREQUENCY_WINDOW_MS).toISOString();

  const { data: marketingTemplates } = await db
    .from('message_templates')
    .select('name')
    .eq('user_id', userId)
    .eq('category', 'Marketing');
  const marketingNames = [...new Set((marketingTemplates ?? []).map((t) => t.name as string))];
  if (marketingNames.length === 0) return new Set();

  const { data: recentBroadcasts } = await db
    .from('broadcasts')
    .select('id')
    .eq('user_id', userId)
    .in('template_name', marketingNames)
    .gte('created_at', windowStart);
  const broadcastIds = (recentBroadcasts ?? []).map((b) => b.id as string);
  if (broadcastIds.length === 0) return new Set();

  const counts = new Map<string, number>();
  const PAGE = 500;
  for (let i = 0; i < contactIds.length; i += PAGE) {
    const slice = contactIds.slice(i, i + PAGE);
    const { data: recipientRows } = await db
      .from('broadcast_recipients')
      .select('contact_id')
      .in('broadcast_id', broadcastIds)
      .in('contact_id', slice)
      .in('status', RECEIVED_STATUSES);
    for (const row of recipientRows ?? []) {
      const contactId = row.contact_id as string;
      counts.set(contactId, (counts.get(contactId) ?? 0) + 1);
    }
  }

  const capped = new Set<string>();
  for (const [contactId, count] of counts) {
    if (count >= cap) capped.add(contactId);
  }
  return capped;
}

async function resolveCustomFieldAudience(
  db: SupabaseClient,
  businessId: string,
  filter: CustomFieldFilter,
): Promise<Contact[]> {
  const { fieldId, operator, value } = filter;

  let query = db
    .from('contact_custom_values')
    .select('contact_id')
    .eq('custom_field_id', fieldId);

  if (operator === 'is') query = query.eq('value', value);
  else if (operator === 'is_not') query = query.neq('value', value);
  else query = query.ilike('value', `%${value}%`);

  const { data: matches, error: matchErr } = await query;
  if (matchErr) throw new Error(`Custom-field filter failed: ${matchErr.message}`);

  const contactIds = [...new Set((matches ?? []).map((m) => m.contact_id as string))];
  if (contactIds.length === 0) return [];

  const { data, error } = await db
    .from('contacts')
    .select('*')
    .eq('business_id', businessId)
    .in('id', contactIds);
  if (error) throw new Error(`Failed to fetch contacts: ${error.message}`);
  return (data ?? []) as Contact[];
}

/**
 * CSV uploads arrive as raw phone/name pairs, not DB rows. Look up
 * each phone against this business's contacts; insert any that don't
 * exist yet; return the resolved set (real contacts.id UUIDs, so
 * broadcast_recipients can FK against them).
 */
async function upsertCsvContacts(
  db: SupabaseClient,
  userId: string,
  businessId: string,
  csvRows: { phone: string; name?: string }[],
): Promise<Contact[]> {
  if (csvRows.length === 0) return [];

  const uniqueByPhone = new Map<string, { phone: string; name?: string }>();
  for (const row of csvRows) {
    if (row.phone) uniqueByPhone.set(row.phone, row);
  }
  const phones = [...uniqueByPhone.keys()];

  const { data: existing, error: lookupErr } = await db
    .from('contacts')
    .select('*')
    .eq('business_id', businessId)
    .in('phone', phones);
  if (lookupErr) throw new Error(`Failed to look up CSV contacts: ${lookupErr.message}`);

  const byPhone = new Map<string, Contact>();
  for (const c of (existing ?? []) as Contact[]) {
    if (c.phone) byPhone.set(c.phone, c);
  }

  // business_id set explicitly (not left to the trg_set_business_id
  // insert trigger) so this is correct even for a business with more
  // than one business_users row — the trigger only derives it off
  // whichever business `userId` happens to belong to first.
  const missing = phones
    .filter((p) => !byPhone.has(p))
    .map((phone) => ({
      user_id: userId,
      business_id: businessId,
      phone,
      name: uniqueByPhone.get(phone)?.name ?? null,
    }));

  const INSERT_CHUNK = 200;
  for (let i = 0; i < missing.length; i += INSERT_CHUNK) {
    const chunk = missing.slice(i, i + INSERT_CHUNK);
    const { data: inserted, error: insertErr } = await db
      .from('contacts')
      .insert(chunk)
      .select();
    if (insertErr) throw new Error(`Failed to create CSV contacts: ${insertErr.message}`);
    for (const c of (inserted ?? []) as Contact[]) {
      if (c.phone) byPhone.set(c.phone, c);
    }
  }

  return phones.map((p) => byPhone.get(p)).filter((c): c is Contact => Boolean(c));
}

async function resolveCandidates(
  db: SupabaseClient,
  userId: string,
  businessId: string,
  audience: AudienceConfig,
): Promise<Contact[]> {
  let contacts: Contact[] = [];

  if (audience.type === 'all') {
    const { data, error } = await db.from('contacts').select('*').eq('business_id', businessId);
    if (error) throw new Error(`Failed to fetch contacts: ${error.message}`);
    contacts = (data ?? []) as Contact[];
  } else if (audience.type === 'tags' && audience.tagIds && audience.tagIds.length > 0) {
    const { data: contactTags, error: tagError } = await db
      .from('contact_tags')
      .select('contact_id')
      .in('tag_id', audience.tagIds);
    if (tagError) throw new Error(`Failed to fetch contact tags: ${tagError.message}`);

    const uniqueContactIds = [...new Set((contactTags ?? []).map((ct) => ct.contact_id as string))];
    if (uniqueContactIds.length > 0) {
      const { data, error } = await db
        .from('contacts')
        .select('*')
        .eq('business_id', businessId)
        .in('id', uniqueContactIds);
      if (error) throw new Error(`Failed to fetch contacts: ${error.message}`);
      contacts = (data ?? []) as Contact[];
    }
  } else if (audience.type === 'custom_field' && audience.customField) {
    contacts = await resolveCustomFieldAudience(db, businessId, audience.customField);
  } else if (audience.type === 'csv' && audience.csvContacts) {
    contacts = await upsertCsvContacts(db, userId, businessId, audience.csvContacts);
  }

  if (audience.excludeTagIds && audience.excludeTagIds.length > 0) {
    const { data: excludeRows } = await db
      .from('contact_tags')
      .select('contact_id')
      .in('tag_id', audience.excludeTagIds);
    const excludedIds = new Set((excludeRows ?? []).map((r) => r.contact_id as string));
    contacts = contacts.filter((c) => !excludedIds.has(c.id));
  }

  return contacts;
}

export interface ResolveAudienceOptions {
  /** Consent enforcement only turns off for an explicitly non-Marketing
   *  category — omitting this must never silently disable the guard. */
  templateCategory?: MessageTemplate['category'];
  now?: Date;
}

/**
 * Creation-time resolver: decides who even gets a broadcast_recipients
 * row. This is a UX/efficiency layer, not the enforcement backstop —
 * the real guard against a crafted direct API call is the fresh
 * per-contactId lookup in src/app/api/whatsapp/broadcast/route.ts.
 *
 * `contacts` candidates are scoped by `businessId` (not `userId`) —
 * contacts is business_id-scoped (migration 034) and a business can
 * have more than one business_users member, so filtering by whichever
 * user happens to be sending the broadcast would silently exclude
 * contacts created/owned under a different member of the same
 * business. `userId` is still passed through for the parts of this
 * flow that remain genuinely user_id-scoped (message_templates,
 * broadcasts, consent_settings — none of those have a business_id
 * column yet).
 */
export async function resolveBroadcastAudience(
  db: SupabaseClient,
  userId: string,
  businessId: string,
  audience: AudienceConfig,
  options: ResolveAudienceOptions = {},
): Promise<AudiencePartition> {
  const enforceConsent = options.templateCategory === undefined || options.templateCategory === 'Marketing';

  const candidates = await resolveCandidates(db, userId, businessId, audience);

  if (!enforceConsent) {
    return partitionEligibility(candidates, new Set(), false);
  }

  const { data: settingsRow } = await db
    .from('consent_settings')
    .select('broadcast_frequency_cap')
    .eq('user_id', userId)
    .maybeSingle();
  const cap = settingsRow?.broadcast_frequency_cap ?? DEFAULT_FREQUENCY_CAP;

  const optedInIds = candidates
    .filter((c) => c.opt_in_status === 'yes')
    .map((c) => c.id);
  const frequencyCappedIds = await resolveFrequencyCappedIds(
    db,
    userId,
    optedInIds,
    cap,
    options.now,
  );

  return partitionEligibility(candidates, frequencyCappedIds, true);
}
