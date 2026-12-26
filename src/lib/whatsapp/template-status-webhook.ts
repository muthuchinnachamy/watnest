import type { SupabaseClient } from '@supabase/supabase-js'
import { reportError } from '@/lib/errors/report'

/**
 * Meta's template lifecycle, TitleCase to match the DB's existing
 * convention (migration 046 widens the CHECK constraint to carry all
 * of these as distinct values — PAUSED/DISABLED/PENDING_DELETION used
 * to collapse into Rejected/Pending via the sync route's own
 * normalizer; this is now the one shared implementation both sync
 * (src/app/api/whatsapp/templates/sync/route.ts) and the webhook use,
 * so the two can never disagree about what a given Meta status means).
 */
export type TemplateStatus = 'Draft' | 'Pending' | 'Approved' | 'Rejected' | 'Paused' | 'Disabled' | 'Pending_deletion'

export function normalizeTemplateStatus(meta: string): TemplateStatus {
  switch (meta.toUpperCase()) {
    case 'APPROVED':
      return 'Approved'
    case 'PENDING':
    case 'IN_APPEAL':
      return 'Pending'
    case 'PENDING_DELETION':
      return 'Pending_deletion'
    case 'REJECTED':
      return 'Rejected'
    case 'PAUSED':
      return 'Paused'
    case 'DISABLED':
      return 'Disabled'
    default:
      return 'Draft'
  }
}

export type TemplateQualityScore = 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN'

function normalizeQualityScore(meta: string | undefined): TemplateQualityScore | null {
  const upper = (meta ?? '').toUpperCase()
  return upper === 'GREEN' || upper === 'YELLOW' || upper === 'RED' || upper === 'UNKNOWN' ? upper : null
}

/** Fields present on both message_template_status_update and
 *  message_template_quality_update payloads — everything needed to
 *  identify which local row a webhook event is about. */
export interface TemplateWebhookIdentity {
  message_template_id?: string | number
  message_template_name?: string
  message_template_language?: string
}

export interface TemplateStatusUpdateValue extends TemplateWebhookIdentity {
  event?: string
  /** 'NONE' when not rejected; an actual reason code (e.g. INVALID_FORMAT) when rejected. */
  reason?: string
}

export interface TemplateQualityUpdateValue extends TemplateWebhookIdentity {
  new_quality_score?: string
}

/**
 * Matches a webhook event to a local message_templates row:
 * message_template_id first (globally unique, set by both the create
 * and sync routes on every Meta-submitted template), falling back to
 * (waba_id, name, language) for the rare row that predates
 * meta_template_id being populated. waba_id is what actually scopes
 * the fallback to the right business — two businesses' templates
 * with the same name+language never collide because each row's
 * waba_id is its own business's WABA, never the other's.
 */
async function findTemplateForWebhookEvent(
  db: SupabaseClient,
  wabaId: string,
  identity: TemplateWebhookIdentity,
): Promise<{ id: string; business_id: string; name: string } | null> {
  if (identity.message_template_id != null) {
    const { data } = await db
      .from('message_templates')
      .select('id, business_id, name')
      .eq('meta_template_id', String(identity.message_template_id))
      .maybeSingle()
    if (data) return data as { id: string; business_id: string; name: string }
  }

  if (identity.message_template_name && identity.message_template_language) {
    const { data } = await db
      .from('message_templates')
      .select('id, business_id, name')
      .eq('waba_id', wabaId)
      .eq('name', identity.message_template_name)
      .eq('language', identity.message_template_language)
      .maybeSingle()
    if (data) return data as { id: string; business_id: string; name: string }
  }

  return null
}

function templateEventLogId(identity: TemplateWebhookIdentity): string {
  return identity.message_template_id != null
    ? String(identity.message_template_id)
    : `${identity.message_template_name ?? '?'}/${identity.message_template_language ?? '?'}`
}

/**
 * message_template_status_update — idempotent by construction: it's
 * a deterministic UPDATE keyed by the matched row's id, so a Meta
 * redelivery of the same event just writes the same values again.
 * Unknown template (never created/synced locally, or a stale id from
 * before a rename) logs the id and returns without erroring — the
 * caller's webhook route still acks Meta with 200 either way.
 */
export async function handleTemplateStatusUpdate(
  db: SupabaseClient,
  wabaId: string,
  value: TemplateStatusUpdateValue,
): Promise<{ matched: boolean }> {
  const template = await findTemplateForWebhookEvent(db, wabaId, value)
  if (!template) {
    console.warn('[webhook] message_template_status_update for unknown template:', templateEventLogId(value))
    return { matched: false }
  }

  const status = normalizeTemplateStatus(value.event ?? '')
  const rejectionReason = status === 'Rejected' && value.reason && value.reason !== 'NONE' ? value.reason : null

  const { error } = await db
    .from('message_templates')
    .update({ status, rejection_reason: rejectionReason, updated_at: new Date().toISOString() })
    .eq('id', template.id)

  if (error) throw new Error(`template status update failed: ${error.message}`)

  if (status === 'Rejected') {
    // Never put the template's body/content here — code + reason only.
    reportError({
      source: 'webhook',
      code: 'template_rejected',
      message: `Template "${template.name}" was rejected${rejectionReason ? ` (${rejectionReason})` : ''}`,
      businessId: template.business_id,
      context: { template_id: template.id, reason: rejectionReason },
    }).catch(() => {})
  }

  return { matched: true }
}

/** message_template_quality_update — same matching + unknown-template
 *  handling as status updates, cheap because it's the same single
 *  UPDATE shape with a different column. */
export async function handleTemplateQualityUpdate(
  db: SupabaseClient,
  wabaId: string,
  value: TemplateQualityUpdateValue,
): Promise<{ matched: boolean }> {
  const template = await findTemplateForWebhookEvent(db, wabaId, value)
  if (!template) {
    console.warn('[webhook] message_template_quality_update for unknown template:', templateEventLogId(value))
    return { matched: false }
  }

  const { error } = await db
    .from('message_templates')
    .update({ quality_score: normalizeQualityScore(value.new_quality_score), updated_at: new Date().toISOString() })
    .eq('id', template.id)

  if (error) throw new Error(`template quality update failed: ${error.message}`)
  return { matched: true }
}
