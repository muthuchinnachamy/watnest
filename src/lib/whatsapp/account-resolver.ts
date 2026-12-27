import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from './encryption'

/**
 * The only place a WhatsApp token is ever read. Every send path
 * (webhook, automations, flows, broadcasts, greeting/demo-video,
 * coupon flow, button replies, reactions, media proxy) must resolve
 * its phoneNumberId/wabaId/token through getWhatsAppClient — never a
 * direct whatsapp_config/whatsapp_accounts query of its own.
 *
 * Takes the caller's own service-role client rather than owning a
 * singleton of its own — every current caller (webhook route, worker,
 * automations/flows meta-send) already has one in scope, and passing
 * it through keeps this function fully testable with a fake db (same
 * convention as resolveBusinessName/resolveConsentSettings elsewhere
 * in this codebase) instead of hitting a real Supabase project.
 * Must be a service-role client: the token columns on whatsapp_accounts
 * are REVOKEd from the `authenticated` role by design (migration 023).
 */

export type WhatsAppClientLookup = { businessId: string } | { phoneNumberId: string }

export interface WhatsAppClient {
  phoneNumberId: string
  wabaId: string | null
  token: string
  /** 'coexistence' drives the broadcast worker's lower per-mps clamp
   *  (STATUS.md open item 3, Part F) — Meta's documented 20 mps cap
   *  for a number shared with the WhatsApp Business app. Null for the
   *  env-fallback client (local/dev only). */
  onboardingType: string | null
  /** "Is this number still linked to us" (migration 058's link_status,
   *  independent of the free-text `status` health field) — the
   *  broadcast worker's pre-send check (Part F point 3). Defaults to
   *  'linked' for the env-fallback client. */
  linkStatus: string
}

interface WhatsAppAccountRow {
  phone_number_id: string
  waba_id: string | null
  token_source: 'platform_system_user' | 'business'
  access_token_encrypted: string | null
  onboarding_type: string | null
  link_status: string
}

function requireEnv(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

function envFallbackClient(): WhatsAppClient {
  console.warn(
    '[account-resolver] No whatsapp_accounts row found — falling back to META_* env vars ' +
      '(ALLOW_ENV_WHATSAPP_FALLBACK=true). This path is for local/dev use only.',
  )
  return {
    phoneNumberId: requireEnv('META_PHONE_NUMBER_ID'),
    wabaId: process.env.META_WABA_ID ?? null,
    token: requireEnv('META_ACCESS_TOKEN'),
    onboardingType: null,
    linkStatus: 'linked',
  }
}

/**
 * Resolves a WhatsApp send client for a business or a phone number.
 * Never logs or returns the token except inside the returned object
 * — callers must not log it either.
 */
export async function getWhatsAppClient(
  db: SupabaseClient,
  lookup: WhatsAppClientLookup,
): Promise<WhatsAppClient> {
  const query = db
    .from('whatsapp_accounts')
    .select('phone_number_id, waba_id, token_source, access_token_encrypted, onboarding_type, link_status')

  const { data, error } =
    'businessId' in lookup
      ? await query.eq('business_id', lookup.businessId).eq('is_default', true).maybeSingle()
      : await query.eq('phone_number_id', lookup.phoneNumberId).maybeSingle()

  const row = data as WhatsAppAccountRow | null

  if (error || !row) {
    if (process.env.ALLOW_ENV_WHATSAPP_FALLBACK === 'true') {
      return envFallbackClient()
    }
    throw new Error(`No WhatsApp account found for ${JSON.stringify(lookup)}`)
  }

  const token =
    row.token_source === 'platform_system_user'
      ? requireEnv('WHATSAPP_SYSTEM_TOKEN')
      : decrypt(row.access_token_encrypted!)

  return {
    phoneNumberId: row.phone_number_id,
    wabaId: row.waba_id,
    token,
    onboardingType: row.onboarding_type,
    linkStatus: row.link_status,
  }
}

/**
 * Resolves the business a user belongs to, for callers that only
 * have a userId (automations, flows, broadcasts, manual-send routes)
 * — they still pass businessId to getWhatsAppClient, this is just the
 * userId -> businessId step. Picks the first business deterministically
 * when a user belongs to more than one; a business-switcher UI for
 * that case is future work — every current caller only ever had one
 * business per user anyway.
 */
export async function getBusinessIdForUser(db: SupabaseClient, userId: string): Promise<string> {
  const { data, error } = await db
    .from('business_users')
    .select('business_id')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()

  if (error || !data) {
    throw new Error(`No business found for user ${userId}`)
  }
  return data.business_id as string
}

/**
 * whatsapp_accounts.status has been written in both casings across
 * the codebase — the manual-connect path writes lowercase 'connected'
 * (its own DEFAULT), while connect-number.ts stores Meta's own
 * phone-number status field verbatim, which is uppercase ('CONNECTED').
 * Every "is this account connected" check must compare case-
 * insensitively against this single helper instead of its own
 * ad-hoc === 'connected'.
 */
export function isConnectedStatus(status: string | null | undefined): boolean {
  return (status ?? '').toUpperCase() === 'CONNECTED'
}

/**
 * Whether the current user's business has a connected default
 * WhatsApp account — the single source of truth for "is WhatsApp
 * connected" banners/checklists. Reads whatsapp_accounts_public
 * (not the legacy whatsapp_config table), scoped to the user's own
 * business via getBusinessIdForUser, so it works with the caller's
 * own RLS-scoped client — no service role needed.
 */
export async function hasConnectedWhatsAppAccount(db: SupabaseClient, userId: string): Promise<boolean> {
  const businessId = await getBusinessIdForUser(db, userId).catch(() => null)
  if (!businessId) return false

  const { data } = await db
    .from('whatsapp_accounts_public')
    .select('status')
    .eq('business_id', businessId)
    .eq('is_default', true)
    .maybeSingle()

  return isConnectedStatus((data as { status: string } | null)?.status)
}
