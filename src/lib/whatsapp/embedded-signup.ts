import type { SupabaseClient } from '@supabase/supabase-js'
import {
  exchangeEmbeddedSignupCode,
  getWabaPhoneNumbers,
  getPhoneNumberStatus,
  subscribeApp,
  registerPhoneNumber,
  requestSmbAppDataSync,
  getMe,
  assignSystemUserToWaba,
} from './meta-api'
import { encrypt } from './encryption'
import { randomSixDigitPin } from './connect-number'

export interface EmbeddedSignupStep {
  step: 'exchange' | 'ownership' | 'subscribe' | 'register' | 'sync' | 'save'
  ok: boolean
  message: string
}

export interface EmbeddedSignupResult {
  success: boolean
  steps: EmbeddedSignupStep[]
  account?: {
    phoneNumberId: string
    displayPhoneNumber: string | null
    verifiedName: string | null
    connectionType: 'coexistence' | 'api_only'
  }
}

export interface CompleteEmbeddedSignupArgs {
  businessId: string
  /** The code FB.login() returned — 5-minute TTL, exchanged exactly
   *  once here. */
  code: string
  wabaId: string
  phoneNumberId: string
  /** 'coexistence' when the browser's postMessage event was
   *  FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING, 'api_only' for a plain
   *  FINISH — decided client-side, passed through, never re-derived
   *  here (the browser is the only side that saw which event fired). */
  connectionType: 'coexistence' | 'api_only'
}

/**
 * Runs the in-app Embedded Signup v4 flow end-to-end (STATUS.md open
 * item 3, docs/Phase0/COEXISTENCE_EMBEDDED_SIGNUP.md Part D): exchange
 * the code -> verify ownership -> reject-if-linked-elsewhere ->
 * subscribe app -> register (api_only only) -> request contacts+history
 * sync (coexistence only) -> upsert whatsapp_accounts. Returns every
 * step's outcome so the caller can show live progress, same convention
 * as connectWhatsAppNumber (M1-4) — steps stop at the first failure.
 *
 * Deliberately reuses onboarding_type ('embedded'/'coexistence', both
 * pre-declared in migration 023's CHECK) instead of a new
 * connection_type column, and access_token_encrypted (token_source
 * 'business') instead of a new business_token_enc column — see
 * COEXISTENCE_EMBEDDED_SIGNUP.md's "Corrections" section.
 */
export async function completeEmbeddedSignup(
  db: SupabaseClient,
  args: CompleteEmbeddedSignupArgs,
): Promise<EmbeddedSignupResult> {
  const { businessId, code, wabaId, phoneNumberId, connectionType } = args
  const steps: EmbeddedSignupStep[] = []

  let businessToken: string
  try {
    businessToken = await exchangeEmbeddedSignupCode({ code })
  } catch (err) {
    steps.push({
      step: 'exchange',
      ok: false,
      message: err instanceof Error ? err.message : 'Code exchange failed',
    })
    return { success: false, steps }
  }
  steps.push({ step: 'exchange', ok: true, message: 'Exchanged the signup code for a business token.' })

  // Ownership: the reported phone_number_id must actually belong to
  // the reported waba_id, proven with the business's own
  // just-exchanged token — never assumed from client-supplied ids
  // alone. Also fetches display/verified-name/status for the row
  // we'll save below, same call connectWhatsAppNumber uses.
  let phoneNumbers
  let status
  try {
    ;[phoneNumbers, status] = await Promise.all([
      getWabaPhoneNumbers({ wabaId, accessToken: businessToken }),
      getPhoneNumberStatus({ phoneNumberId, accessToken: businessToken }),
    ])
  } catch (err) {
    steps.push({
      step: 'ownership',
      ok: false,
      message: err instanceof Error ? err.message : 'Ownership check failed',
    })
    return { success: false, steps }
  }
  if (!phoneNumbers.some((p) => p.id === phoneNumberId)) {
    steps.push({
      step: 'ownership',
      ok: false,
      message: 'This phone number was not found on the reported WhatsApp Business Account.',
    })
    return { success: false, steps }
  }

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
  const isFirstAccountForBusiness = !existingLink
  steps.push({
    step: 'ownership',
    ok: true,
    message: `Verified ${status.display_phone_number ?? phoneNumberId} (${status.verified_name ?? 'unverified name'}).`,
  })

  try {
    await subscribeApp({ wabaId, accessToken: businessToken })
    steps.push({ step: 'subscribe', ok: true, message: 'Subscribed our app to this WABA.' })
  } catch (err) {
    steps.push({
      step: 'subscribe',
      ok: false,
      message: err instanceof Error ? err.message : 'Subscribe failed',
    })
    return { success: false, steps }
  }

  // api_only: must register (a fresh Cloud API number, never
  // previously registered). coexistence: Meta's own docs say to
  // "skip the phone number registration step, as the number is
  // already registered" — calling it would be a no-op at best and is
  // explicitly not part of the coexistence flow.
  let registerPinEncrypted: string | null = null
  if (connectionType === 'api_only') {
    const pin = randomSixDigitPin()
    try {
      await registerPhoneNumber({ phoneNumberId, accessToken: businessToken, pin })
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
    steps.push({ step: 'register', ok: true, message: 'Coexistence number — registration skipped.' })
  }

  // coexistence only: request contacts + history sync, within 24h of
  // onboarding per Meta's docs. Non-fatal — a failure here is stored
  // and surfaced as a retry option (Part G), never a reason to fail
  // the whole connect, since the number is already fully usable
  // without it.
  let contactsSyncStatus = 'not_started'
  let historySyncStatus = 'not_started'
  if (connectionType === 'coexistence') {
    try {
      await requestSmbAppDataSync({ phoneNumberId, accessToken: businessToken, syncType: 'smb_app_state_sync' })
      contactsSyncStatus = 'requested'
    } catch (err) {
      contactsSyncStatus = 'error'
      console.error('[embedded-signup] contacts sync request failed:', err instanceof Error ? err.message : err)
    }
    try {
      await requestSmbAppDataSync({ phoneNumberId, accessToken: businessToken, syncType: 'history' })
      historySyncStatus = 'requested'
    } catch (err) {
      historySyncStatus = 'error'
      console.error('[embedded-signup] history sync request failed:', err instanceof Error ? err.message : err)
    }
    steps.push({
      step: 'sync',
      ok: contactsSyncStatus === 'requested' && historySyncStatus === 'requested',
      message:
        contactsSyncStatus === 'requested' && historySyncStatus === 'requested'
          ? 'Contacts and chat history sync requested.'
          : 'Sync pending — retry from Settings within 24h of connecting.',
    })
  } else {
    steps.push({ step: 'sync', ok: true, message: 'API-only number — sync not applicable.' })
  }

  // Optional, non-blocking (spec Part D step 8): give our platform
  // system user support-tool access on this WABA too, so admin/debug
  // tools keep working even if the business's own token is later
  // revoked. Logged, never surfaced as a connect failure.
  const systemToken = process.env.WHATSAPP_SYSTEM_TOKEN
  if (systemToken) {
    try {
      const me = await getMe(systemToken)
      await assignSystemUserToWaba({ wabaId, accessToken: businessToken, systemUserId: me.id, tasks: ['MANAGE'] })
    } catch (err) {
      console.warn(
        '[embedded-signup] assigning platform system user to WABA failed (non-blocking):',
        err instanceof Error ? err.message : err,
      )
    }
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
    token_source: 'business',
    access_token_encrypted: encrypt(businessToken),
    onboarding_type: connectionType === 'coexistence' ? 'coexistence' : 'embedded',
    status: status.status ?? 'connected',
    name_status: status.name_status ?? null,
    quality_rating: status.quality_rating ?? null,
    messaging_limit: status.whatsapp_business_manager_messaging_limit ?? null,
    link_status: 'linked',
    disconnected_reason: null,
    disconnected_at: null,
    connected_at: new Date().toISOString(),
    contacts_sync_status: contactsSyncStatus,
    history_sync_status: historySyncStatus,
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

  // A courtesy default for a business's very first connected number
  // only (never overrides a mode the admin/owner already set on an
  // existing business) — coexistence's own phone-app side already
  // handles manual replies, so Broadcast-only avoids double-replying
  // until the owner deliberately opts into Full.
  if (connectionType === 'coexistence' && isFirstAccountForBusiness) {
    await db
      .from('businesses')
      .update({ mode: 'broadcast_only' })
      .eq('id', businessId)
      .eq('mode', 'full')
  }

  return {
    success: true,
    steps,
    account: {
      phoneNumberId,
      displayPhoneNumber: status.display_phone_number ?? null,
      verifiedName: status.verified_name ?? null,
      connectionType,
    },
  }
}
