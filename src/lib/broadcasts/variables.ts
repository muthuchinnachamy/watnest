import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contact, MessageTemplate } from '@/types';

/**
 * Variable mapping — each template placeholder (by key, usually "1",
 * "2", …) is resolved at send time. `field` maps to a built-in contact
 * field (name/phone/email/company/first_name); `custom_field` maps to
 * a contact_custom_values.value row keyed by the custom_fields.id
 * stored in `value`.
 *
 * Moved here (T6) from use-broadcast-sending.ts (a 'use client' hook)
 * so the worker — which now does the actual Meta send server-side,
 * not the browser — can resolve the same per-contact params.
 */
export type VariableMapping =
  | { type: 'static'; value: string }
  | { type: 'field'; value: string }
  | { type: 'custom_field'; value: string };

/** contactId → (customFieldId → value). */
export type CustomValueIndex = Map<string, Map<string, string>>;

/**
 * Shown when a contact has no name at all and the mapping is
 * `field: 'first_name'` (T7's offer_image_v1 convention for {{1}}).
 * There's no per-contact language signal anywhere in this app today
 * (consent replies pick EN/TA by *detecting* the inbound message's
 * script — see detectReplyLanguage in consent-webhook.ts — which
 * doesn't exist for an outbound broadcast with nothing to detect
 * from), so the fallback is bilingual by default; the broadcaster can
 * still repoint {{1}} at a plain static value instead if they'd
 * rather pick one language outright.
 */
export const DEFAULT_FIRST_NAME_FALLBACK = 'there / நண்பரே';

/** First whitespace-separated token of contact.name, or ''. */
function firstNameOf(contact: Contact): string {
  const first = contact.name?.trim().split(/\s+/)[0];
  return first || '';
}

/**
 * Resolves a single mapping. The one place that knows how every
 * mapping `type` turns into a string — `resolveVariables` below is
 * just this applied across a sorted key list, and callers that only
 * need one value at a time (the wizard's live preview) can call this
 * directly instead of round-tripping through a whole `variables`
 * record.
 */
export function resolveVariable(
  mapping: VariableMapping | undefined,
  contact: Contact,
  customValues?: Map<string, string>,
): string {
  if (!mapping) return '';

  if (mapping.type === 'static') return mapping.value;

  if (mapping.type === 'field') {
    if (mapping.value === 'first_name') {
      return firstNameOf(contact) || DEFAULT_FIRST_NAME_FALLBACK;
    }
    const fieldMap: Record<string, string | undefined> = {
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      company: contact.company,
    };
    return fieldMap[mapping.value] ?? '';
  }

  // custom_field
  return customValues?.get(mapping.value) ?? '';
}

/**
 * Per-contact resolution of every mapped placeholder, in `{{n}}`
 * order. Static and built-in-field mappings resolve synchronously;
 * custom fields read from a pre-built index to avoid N+1 queries
 * during the send loop.
 */
export function resolveVariables(
  variables: Record<string, VariableMapping>,
  contact: Contact,
  customValues?: Map<string, string>,
): string[] {
  // Keys are typically "1","2",... — numeric-aware sort keeps
  // {{1}} before {{10}}.
  const keys = Object.keys(variables).sort((a, b) => {
    const an = Number(a);
    const bn = Number(b);
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return a.localeCompare(b);
  });

  return keys.map((key) => resolveVariable(variables[key], contact, customValues));
}

/**
 * Stand-in contact for the wizard's live preview steps (step3 falls
 * back to this when the account has no real contacts yet; the new
 * image-header step — T7 — always uses it, per spec, rather than a
 * real contact's data).
 */
export const SAMPLE_CONTACT: Contact = {
  id: 'sample',
  user_id: '',
  name: 'John Doe',
  phone: '+1234567890',
  email: 'john@example.com',
  company: 'Acme Corp',
  opt_in_status: 'yes',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

/**
 * Fills `template.body_text`'s `{{n}}` placeholders for a live
 * preview. An unmapped (or empty-static) placeholder renders as the
 * literal `{{n}}` text rather than blank — a deliberate cue so the
 * wizard's "still missing {{n}}" validation banner and the preview
 * agree with each other.
 */
export function buildPreviewText(
  template: Pick<MessageTemplate, 'body_text'>,
  variables: Record<string, VariableMapping>,
  contact: Contact,
  customValues?: Map<string, string>,
): string {
  const matches = template.body_text.match(/\{\{(\d+)\}\}/g);
  const placeholders = matches ? [...new Set(matches)] : [];

  let text = template.body_text;
  for (const placeholder of placeholders) {
    const key = placeholder.replace(/^\{\{|\}\}$/g, '');
    const resolved = resolveVariable(variables[key], contact, customValues);
    text = text.replaceAll(placeholder, resolved || placeholder);
  }
  return text;
}

/**
 * Bulk-fetch contact_custom_values for a set of contacts. Returns an
 * index keyed by contact_id → field_id → value.
 */
export async function fetchCustomValueIndex(
  supabase: SupabaseClient,
  contactIds: string[],
): Promise<CustomValueIndex> {
  const index: CustomValueIndex = new Map();
  if (contactIds.length === 0) return index;

  // Supabase PostgREST caps the .in(...) IN-clause roughly at 1000
  // values. Page through to stay safe.
  const PAGE = 500;
  for (let i = 0; i < contactIds.length; i += PAGE) {
    const slice = contactIds.slice(i, i + PAGE);
    const { data } = await supabase
      .from('contact_custom_values')
      .select('contact_id, custom_field_id, value')
      .in('contact_id', slice);

    for (const row of data ?? []) {
      const bucket = index.get(row.contact_id) ?? new Map<string, string>();
      bucket.set(row.custom_field_id, row.value ?? '');
      index.set(row.contact_id, bucket);
    }
  }
  return index;
}
