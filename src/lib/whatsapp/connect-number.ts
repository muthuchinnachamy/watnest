import type { SupabaseClient } from '@supabase/supabase-js'
import { getPhoneNumberStatus, registerPhoneNumber, subscribeApp, MetaApiError } from './meta-api'
import { encrypt } from './encryption'

export interface ConnectStep {
  step: 'validate' | 'ownership' | 'register' | 'subscribe' | 'save'
  ok: boolean
  message: string
}

export interface ConnectResult {
  success: boolean
  steps: ConnectStep[]
}

export interface ConnectWhatsAppNumberArgs {
  businessId: string
  wabaId: string
  phoneNumberId: string
  /** The platform system user token (WHATSAPP_SYSTEM_TOKEN) — the
   *  partner-shared onboarding path always uses it, never a
   *  business-supplied token. */
  accessToken: string
  /**
   * Admin-supplied 6-digit registration PIN (STATUS.md open item 2:
   * "Finish setup" for API-only clients). A number onboarded through
   * the client's own Embedded Signup may already have WhatsApp's
   * two-step verification PIN set — registering with a freshly
   * generated one then fails. Omit for a brand-new number with no
   * PIN set yet, where a random one is fine.
   */
  pin?: string
}

/** Meta error codes that mean "we don't have permission on this
 *  number yet" — surfaced as the partner-sharing instructions rather
 *  than a raw Meta error string. */
const PERMISSION_ERROR_CODES = new Set([100, 200, 10])

export const PARTNER_SHARE_HINT =
  'Share this WhatsApp account with homebutton.tech as a partner (Full control) and assign it to our system user, then retry.'

/** Exported for embedded-signup.ts's own api_only register step —
 *  same "random PIN unless the caller supplies one" need. */
export function randomSixDigitPin(): string {
  return String(Math.floor(100000 + Math.random() * 900000))
}

/**
 * Runs the M1-4 "Connect number (manual)" flow end-to-end: validate →
 * reject-if-linked-elsewhere → register (if needed) → subscribe app →
 * upsert whatsapp_accounts. Returns every step's outcome so the UI can
 * show live progress — steps stop at the first failure.
 *
 * Idempotent: re-running on an already-connected, already-linked
 * number skips the register call and just refreshes the stored
 * fields (status/name_status/quality_rating/messaging_limit).
 */
export async function connectWhatsAppNumber(
  db: SupabaseClient,
  args: ConnectWhatsAppNumberArgs,
): Promise<ConnectResult> {
  const { businessId, wabaId, phoneNumberId, accessToken, pin: suppliedPin } = args
  const steps: ConnectStep[] = []

  let status
  try {
    status = await getPhoneNumberStatus({ phoneNumberId, accessToken })
  } catch (err) {
    if (err instanceof MetaApiError && err.code !== undefined && PERMISSION_ERROR_CODES.has(err.code)) {
      steps.push({ step: 'validate', ok: false, message: PARTNER_SHARE_HINT })
    } else {
      steps.push({
        step: 'validate',
        ok: false,
        message: err instanceof Error ? err.message : 'Validation failed',
      })
    }
    return { success: false, steps }
  }
  steps.push({
    step: 'validate',
    ok: true,
    message: `Verified ${status.display_phone_number ?? phoneNumberId} (${status.verified_name ?? 'unverified name'})`,
  })

  const { data: existingLink } = await db
    .from('whatsapp_accounts')
    .select('business_id')
    .eq('phone_number_id', phoneNumberId)
    .maybeSingle()
  if (existingLink && (existingLink as { business_id: string }).business_id !== businessId) {
    steps.push({
      step: 'ownership',
      ok: false,
      message: 'This phone number is already connected to a different business.',
    })
    return { success: false, steps }
  }

  let registerPinEncrypted: string | null = null
  if (status.status !== 'CONNECTED') {
    const pin = suppliedPin ?? randomSixDigitPin()
    try {
      await registerPhoneNumber({ phoneNumberId, accessToken, pin })
      registerPinEncrypted = encrypt(pin)
      steps.push({ step: 'register', ok: true, message: 'Number registered on the Cloud API.' })
    } catch (err) {
      steps.push({
        step: 'register',
        ok: false,
        message: err instanceof Error ? err.message : 'Register failed',
      })
      return { success: false, steps }
    }
  } else {
    steps.push({ step: 'register', ok: true, message: 'Already connected — register skipped.' })
  }

  try {
    await subscribeApp({ wabaId, accessToken })
    steps.push({ step: 'subscribe', ok: true, message: 'Subscribed our app to this WABA.' })
  } catch (err) {
    steps.push({
      step: 'subscribe',
      ok: false,
      message: err instanceof Error ? err.message : 'Subscribe failed',
    })
    return { success: false, steps }
  }

  const { data: currentDefault } = await db
    .from('whatsapp_accounts')
    .select('phone_number_id')
    .eq('business_id', businessId)
    .eq('is_default', true)
    .maybeSingle()
  const isDefault =
    !currentDefault || (currentDefault as { phone_number_id: string }).phone_number_id === phoneNumberId

  const row: Record<string, unknown> = {
    business_id: businessId,
    waba_id: wabaId,
    phone_number_id: phoneNumberId,
    display_phone: status.display_phone_number ?? null,
    display_name: status.verified_name ?? null,
    token_source: 'platform_system_user',
    onboarding_type: 'partner_shared',
    status: status.status ?? 'connected',
    name_status: status.name_status ?? null,
    quality_rating: status.quality_rating ?? null,
    messaging_limit: status.whatsapp_business_manager_messaging_limit ?? null,
    is_default: isDefault,
    health_checked_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  if (registerPinEncrypted) row.register_pin_encrypted = registerPinEncrypted

  const { error } = await db.from('whatsapp_accounts').upsert(row, { onConflict: 'phone_number_id' })
  if (error) {
    steps.push({ step: 'save', ok: false, message: error.message })
    return { success: false, steps }
  }
  steps.push({ step: 'save', ok: true, message: 'Saved WhatsApp account.' })

  return { success: true, steps }
}
