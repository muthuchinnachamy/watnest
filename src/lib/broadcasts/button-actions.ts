import type { SupabaseClient } from '@supabase/supabase-js';
import type { Broadcast, ButtonAction, ButtonResponse, Contact } from '@/types';
import { normalizePhone } from '@/lib/whatsapp/phone-utils';

/**
 * Generic quick-reply button actions on broadcasts (T8) — "Claim
 * offer" for shops, "Book site visit" for builders, "Get details" /
 * "Send price list" for showrooms, all sharing one fixed action
 * vocabulary, one reply-template mechanism, and one tracking table
 * (button_responses, migration 020) instead of four bespoke features.
 */

export const BUTTON_ACTIONS: readonly ButtonAction[] = [
  'claim_offer',
  'book_visit',
  'get_details',
  'price_list',
];

export const BUTTON_ACTION_LABELS: Record<ButtonAction, string> = {
  claim_offer: 'Claim offer',
  book_visit: 'Book site visit',
  get_details: 'Get details',
  price_list: 'Send price list',
};

/** What the wizard's review step collects and hands to the
 *  create-broadcast route — mirrors broadcasts.button_action and its
 *  sibling columns (migration 020) one-to-one. */
export interface ButtonActionConfig {
  action: ButtonAction;
  /** claim_offer only. */
  offerCodePrefix?: string;
  /** claim_offer only — ISO datetime, or unset for "never expires". */
  actionValidUntil?: string | null;
  actionReplyEn?: string;
  actionReplyTa?: string;
}

export type Lang = 'en' | 'ta';

// ============================================================
// Payload — what actually travels as the template button's
// quick-reply payload, and what the webhook parses back out.
// ============================================================

const PAYLOAD_PREFIX = 'BTN';

export function buildButtonPayload(action: ButtonAction, broadcastId: string): string {
  return `${PAYLOAD_PREFIX}:${action}:${broadcastId}`;
}

export interface ParsedButtonPayload {
  action: ButtonAction;
  broadcastId: string;
}

/** Null for anything that isn't a well-formed `BTN:<action>:<id>` —
 *  callers (the webhook) should fall through to normal message
 *  handling rather than treat a malformed/foreign payload as ours. */
export function parseButtonPayload(payload: string): ParsedButtonPayload | null {
  const parts = payload.split(':');
  if (parts.length !== 3) return null;
  const [prefix, action, broadcastId] = parts;
  if (prefix !== PAYLOAD_PREFIX) return null;
  if (!BUTTON_ACTIONS.includes(action as ButtonAction)) return null;
  if (!broadcastId) return null;
  return { action: action as ButtonAction, broadcastId };
}

// ============================================================
// Reply templates
// ============================================================

/** Sensible per-action default, used whenever the broadcast doesn't
 *  override action_reply_en/ta. {name}/{shop}/{code}/{date} are
 *  substituted in buildReplyText — a placeholder irrelevant to a
 *  given action (e.g. {code} in book_visit) just never appears in
 *  that action's own default copy. */
export const DEFAULT_REPLY_TEMPLATES: Record<ButtonAction, { en: string; ta: string }> = {
  claim_offer: {
    en: 'Your code: {code}. Show this at {shop} before {date}.',
    ta: 'உங்கள் குறியீடு: {code}. {date} க்கு முன் {shop}-இல் இதைக் காட்டவும்.',
  },
  book_visit: {
    en: 'Thanks {name}! Our team will call you to fix the visit time.',
    ta: 'நன்றி {name}! எங்கள் குழு உங்களை அழைத்து வருகை நேரத்தை உறுதி செய்யும்.',
  },
  get_details: {
    en: 'Thanks {name}! Here are the details from {shop}.',
    ta: 'நன்றி {name}! {shop}-இன் விவரங்கள் இங்கே.',
  },
  price_list: {
    en: 'Thanks {name}! Here is the price list from {shop}.',
    ta: 'நன்றி {name}! {shop}-இன் விலை பட்டியல் இங்கே.',
  },
};

export const OFFER_ENDED_REPLY: { en: string; ta: string } = {
  en: "Sorry {name}, this offer from {shop} has ended. Watch out for our next one!",
  ta: 'வருந்துகிறோம் {name}, {shop}-இன் இந்த சலுகை முடிந்துவிட்டது. எங்கள் அடுத்த சலுகையை எதிர்பார்க்கவும்!',
};

function firstNameOrFallback(contact: Contact | null | undefined, lang: Lang): string {
  const first = contact?.name?.trim().split(/\s+/)[0];
  if (first) return first;
  return lang === 'ta' ? 'நண்பரே' : 'there';
}

function formatActionDate(iso: string | undefined, lang: Lang): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(lang === 'ta' ? 'ta-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function isActionExpired(
  broadcast: Pick<Broadcast, 'action_valid_until'>,
  now: Date = new Date(),
): boolean {
  if (!broadcast.action_valid_until) return false;
  return now.getTime() > new Date(broadcast.action_valid_until).getTime();
}

function substitute(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

export interface BuildReplyTextArgs {
  action: ButtonAction;
  broadcast: Pick<Broadcast, 'action_reply_en' | 'action_reply_ta' | 'action_valid_until'>;
  businessName: string;
  contact?: Contact | null;
  code?: string | null;
  lang: Lang;
  now?: Date;
}

/**
 * The actual reply text sent back to the contact.
 *
 * claim_offer past `action_valid_until` normally gets the polite
 * "offer ended" copy instead of whatever custom reply template was
 * configured — but ONLY when `code` is unset. A contact who already
 * claimed *before* the deadline (code already allocated) still gets
 * their code resent on a later tap even past expiry — "resend the
 * same code if already claimed" takes priority over "offer ended",
 * which only applies to a genuinely late, never-claimed attempt. The
 * caller (handleButtonTap) is what decides whether a late tap gets a
 * new code at all — see allowNewCode on claimOrCreateButtonResponse.
 */
export function buildReplyText(args: BuildReplyTextArgs): string {
  const { action, broadcast, businessName, contact, code, lang, now } = args;

  if (action === 'claim_offer' && !code && isActionExpired(broadcast, now)) {
    return substitute(OFFER_ENDED_REPLY[lang], {
      name: firstNameOrFallback(contact, lang),
      shop: businessName,
    });
  }

  const configured = lang === 'ta' ? broadcast.action_reply_ta : broadcast.action_reply_en;
  const template = configured || DEFAULT_REPLY_TEMPLATES[action][lang];

  return substitute(template, {
    name: firstNameOrFallback(contact, lang),
    shop: businessName,
    code: code ?? '',
    date: formatActionDate(broadcast.action_valid_until, lang),
  });
}

// ============================================================
// Offer codes
// ============================================================

function randomFourDigits(rand: () => number): string {
  return String(Math.floor(rand() * 10000)).padStart(4, '0');
}

export function generateOfferCode(prefix: string, rand: () => number = Math.random): string {
  const cleanPrefix = (prefix || 'OFFER').trim().toUpperCase();
  return `${cleanPrefix}-${randomFourDigits(rand)}`;
}

// ============================================================
// Idempotent create-or-fetch
// ============================================================

export interface ClaimOrCreateArgs {
  userId: string;
  broadcastId: string;
  contactId: string;
  action: ButtonAction;
  /** claim_offer only. */
  offerCodePrefix?: string | null;
  /** claim_offer only, default true. Set false for a FIRST tap that
   *  arrives after action_valid_until — records the attempt without
   *  allocating a code nobody should be able to redeem. Irrelevant
   *  once a row already exists: fetchExisting always wins first, so
   *  an earlier (pre-expiry) code is still returned regardless. */
  allowNewCode?: boolean;
  rand?: () => number;
}

export interface ClaimOrCreateResult {
  response: ButtonResponse;
  /** False when an earlier tap already created this row — the caller
   *  (claim_offer) must resend the SAME code, never mint a new one. */
  created: boolean;
}

const UNIQUE_VIOLATION = '23505';

/**
 * Idempotent against: (a) the webhook redelivering the same Meta
 * message, (b) a contact tapping the same button twice, (c) a race
 * between two concurrent webhook deliveries for the same tap. All
 * three must land on the same row — the UNIQUE(broadcast_id,
 * contact_id, action) constraint (migration 020) is what actually
 * guarantees this; the re-select-on-conflict below just surfaces that
 * existing row back to the caller instead of erroring.
 */
export async function claimOrCreateButtonResponse(
  db: SupabaseClient,
  args: ClaimOrCreateArgs,
): Promise<ClaimOrCreateResult> {
  const { userId, broadcastId, contactId, action, offerCodePrefix, allowNewCode = true, rand = Math.random } = args;
  const mintsCode = action === 'claim_offer' && allowNewCode;

  const existing = await fetchExisting(db, broadcastId, contactId, action);
  if (existing) return { response: existing, created: false };

  const MAX_ATTEMPTS = mintsCode ? 8 : 1;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const code = mintsCode ? generateOfferCode(offerCodePrefix ?? '', rand) : null;

    const { data, error } = await db
      .from('button_responses')
      .insert({
        user_id: userId,
        broadcast_id: broadcastId,
        contact_id: contactId,
        action,
        code,
      })
      .select()
      .single();

    if (!error && data) {
      return { response: data as ButtonResponse, created: true };
    }

    if (error?.code !== UNIQUE_VIOLATION) {
      throw new Error(`Failed to create button response: ${error?.message ?? 'unknown error'}`);
    }

    // Unique violation — could be the (broadcast,contact,action)
    // composite (a genuine race with another delivery of the same
    // tap: re-select and return it) or just an unlucky `code`
    // collision (retry with a fresh code, only relevant to
    // claim_offer — other actions have no code to collide on, so a
    // violation there is always the composite key).
    const raced = await fetchExisting(db, broadcastId, contactId, action);
    if (raced) return { response: raced, created: false };
    if (!mintsCode) {
      throw new Error('Failed to create button response: unexpected unique violation');
    }
    // else loop — new code, try again
  }

  throw new Error('Failed to generate a unique offer code after several attempts');
}

async function fetchExisting(
  db: SupabaseClient,
  broadcastId: string,
  contactId: string,
  action: ButtonAction,
): Promise<ButtonResponse | null> {
  const { data } = await db
    .from('button_responses')
    .select('*')
    .eq('broadcast_id', broadcastId)
    .eq('contact_id', contactId)
    .eq('action', action)
    .maybeSingle();
  return (data as ButtonResponse | null) ?? null;
}

// ============================================================
// book_visit — resolve (or seed) the pipeline + "Site visit
// requested" stage to drop the deal into.
// ============================================================

const SPEC_DEFAULT_STAGES = [
  { name: 'New Lead', color: '#3b82f6', position: 0 },
  { name: 'Qualified', color: '#eab308', position: 1 },
  { name: 'Proposal Sent', color: '#f97316', position: 2 },
  { name: 'Negotiation', color: '#8b5cf6', position: 3 },
  { name: 'Won', color: '#22c55e', position: 4 },
];

const BOOK_VISIT_STAGE_NAME = 'Site visit requested';

export interface PipelineStageRef {
  pipelineId: string;
  stageId: string;
}

/**
 * "The existing pipeline" (per the spec) — there's no is_default
 * flag anywhere in this schema, so by the same convention the
 * Pipelines page itself uses (src/app/(dashboard)/pipelines/page.tsx),
 * that's just whichever pipeline is oldest, seeding one + the usual
 * 5 default stages if the account has none yet. Then finds-or-creates
 * the "Site visit requested" stage within it — that stage isn't one
 * of the 5 defaults, so most accounts will need it created the first
 * time a book_visit tap ever lands.
 */
export async function resolveOrSeedBookVisitStage(
  db: SupabaseClient,
  userId: string,
): Promise<PipelineStageRef> {
  const { data: pipelines } = await db
    .from('pipelines')
    .select('id')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
    .limit(1);

  let pipelineId = pipelines?.[0]?.id as string | undefined;

  if (!pipelineId) {
    const { data: pipeline, error } = await db
      .from('pipelines')
      .insert({ user_id: userId, name: 'Sales Pipeline' })
      .select('id')
      .single();
    if (error || !pipeline) {
      throw new Error(`Failed to seed a pipeline: ${error?.message ?? 'unknown error'}`);
    }
    pipelineId = pipeline.id as string;
    await db.from('pipeline_stages').insert(
      SPEC_DEFAULT_STAGES.map((s) => ({ pipeline_id: pipelineId, ...s })),
    );
  }

  const { data: existingStage } = await db
    .from('pipeline_stages')
    .select('id')
    .eq('pipeline_id', pipelineId)
    .eq('name', BOOK_VISIT_STAGE_NAME)
    .maybeSingle();

  if (existingStage) {
    return { pipelineId, stageId: existingStage.id as string };
  }

  const { data: maxPositionRow } = await db
    .from('pipeline_stages')
    .select('position')
    .eq('pipeline_id', pipelineId)
    .order('position', { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextPosition = ((maxPositionRow?.position as number | undefined) ?? -1) + 1;

  const { data: newStage, error: stageError } = await db
    .from('pipeline_stages')
    .insert({
      pipeline_id: pipelineId,
      name: BOOK_VISIT_STAGE_NAME,
      color: '#14b8a6',
      position: nextPosition,
    })
    .select('id')
    .single();
  if (stageError || !newStage) {
    throw new Error(`Failed to create "${BOOK_VISIT_STAGE_NAME}" stage: ${stageError?.message ?? 'unknown error'}`);
  }

  return { pipelineId, stageId: newStage.id as string };
}

export interface CreateBookVisitDealArgs {
  userId: string;
  contactId: string;
  conversationId?: string | null;
  contactName?: string | null;
}

export async function createBookVisitDeal(
  db: SupabaseClient,
  args: CreateBookVisitDealArgs,
): Promise<string> {
  const { userId, contactId, conversationId, contactName } = args;
  const { pipelineId, stageId } = await resolveOrSeedBookVisitStage(db, userId);

  const { data: deal, error } = await db
    .from('deals')
    .insert({
      user_id: userId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      contact_id: contactId,
      conversation_id: conversationId ?? null,
      title: `Site visit — ${contactName?.trim() || 'New lead'}`,
      status: 'open',
    })
    .select('id')
    .single();
  if (error || !deal) {
    throw new Error(`Failed to create book_visit deal: ${error?.message ?? 'unknown error'}`);
  }
  return deal.id as string;
}

// ============================================================
// /redeem — lookup + atomic redeem
// ============================================================

/** A code looks like "<PREFIX>-<4 digits>" — anything else is
 *  searched as a phone number instead. */
function looksLikeCode(query: string): boolean {
  return /^[a-z0-9]+-\d{4}$/i.test(query.trim());
}

export async function findButtonResponsesByCodeOrPhone(
  db: SupabaseClient,
  userId: string,
  query: string,
): Promise<ButtonResponse[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  if (looksLikeCode(trimmed)) {
    const { data } = await db
      .from('button_responses')
      .select('*, contact:contacts(*), broadcast:broadcasts(id, name)')
      .eq('user_id', userId)
      .ilike('code', trimmed.toUpperCase());
    return (data as ButtonResponse[] | null) ?? [];
  }

  const digits = normalizePhone(trimmed);
  if (!digits) return [];
  const { data: contacts } = await db
    .from('contacts')
    .select('id')
    .eq('user_id', userId)
    .ilike('phone', `%${digits}%`);
  const contactIds = (contacts ?? []).map((c) => c.id as string);
  if (contactIds.length === 0) return [];

  const { data } = await db
    .from('button_responses')
    .select('*, contact:contacts(*), broadcast:broadcasts(id, name)')
    .eq('user_id', userId)
    .in('contact_id', contactIds)
    .order('responded_at', { ascending: false });
  return (data as ButtonResponse[] | null) ?? [];
}

export interface MarkRedeemedArgs {
  id: string;
  redeemedBy?: string | null;
  billAmount?: number | null;
  now?: Date;
}

export interface MarkRedeemedResult {
  /** False when the row was already redeemed — no second redemption
   *  happened. The `.neq('status','redeemed')` filter below is what
   *  makes this check-and-set atomic at the database level rather
   *  than a separate read-then-write with a race window. */
  updated: boolean;
  response?: ButtonResponse;
}

export async function markRedeemed(
  db: SupabaseClient,
  args: MarkRedeemedArgs,
): Promise<MarkRedeemedResult> {
  const { id, redeemedBy, billAmount, now = new Date() } = args;

  const { data, error } = await db
    .from('button_responses')
    .update({
      status: 'redeemed',
      redeemed_at: now.toISOString(),
      redeemed_by: redeemedBy ?? null,
      bill_amount: billAmount ?? null,
    })
    .eq('id', id)
    .neq('status', 'redeemed')
    .select()
    .maybeSingle();

  if (error) throw new Error(`Failed to mark redeemed: ${error.message}`);
  if (!data) return { updated: false };
  return { updated: true, response: data as ButtonResponse };
}
