import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * M1-4's minimal Offers form (M1-3's full redemption flow is
 * postponed). Persists into the same per-business consent_settings row
 * the coupon/QR-optin flow already reads (see
 * src/lib/contacts/consent-settings.ts, src/lib/contacts/qr-optin-webhook.ts)
 * — keyed by business_id (migration 033/034), one row per business
 * regardless of which business_users member last touched the form.
 */

export type WelcomeOfferType = 'amount_off' | 'percent_off'

export interface OffersSettings {
  welcomeOfferEnabled: boolean
  welcomeOfferType: WelcomeOfferType | null
  welcomeOfferValue: number | null
  couponPrefix: string | null
  couponValidityDays: number | null
  qrTag: string | null
}

export interface OffersInput {
  welcomeOfferEnabled: boolean
  welcomeOfferType: string | null
  welcomeOfferValue: number | null
  couponPrefix: string | null
  couponValidityDays: number | null
  qrTag: string | null
}

export class OffersValidationError extends Error {}
export class QrTagTakenError extends Error {
  constructor(tag: string) {
    super(`QR tag "${tag}" is already used by another business.`)
  }
}

const COUPON_PREFIX_RE = /^[A-Z0-9]{1,8}$/
const QR_TAG_RE = /^[a-z0-9]{3,20}$/

/** Throws OffersValidationError on the first problem found; returns a
 *  normalized settings object otherwise (disabled offer always clears
 *  its type/value, so a stale value never lingers once turned off). */
export function validateOffersInput(input: OffersInput): OffersSettings {
  if (input.welcomeOfferEnabled) {
    if (input.welcomeOfferType !== 'amount_off' && input.welcomeOfferType !== 'percent_off') {
      throw new OffersValidationError('Offer type must be "amount_off" or "percent_off".')
    }
    if (!Number.isInteger(input.welcomeOfferValue) || (input.welcomeOfferValue as number) <= 0) {
      throw new OffersValidationError('Offer value must be a positive whole number.')
    }
    if (input.welcomeOfferType === 'percent_off' && (input.welcomeOfferValue as number) > 100) {
      throw new OffersValidationError('Percent off cannot exceed 100.')
    }
  }

  if (input.couponPrefix !== null && !COUPON_PREFIX_RE.test(input.couponPrefix)) {
    throw new OffersValidationError('Coupon prefix must be A-Z / 0-9, max 8 characters.')
  }

  if (
    input.couponValidityDays !== null &&
    (!Number.isInteger(input.couponValidityDays) || input.couponValidityDays <= 0)
  ) {
    throw new OffersValidationError('Validity in days must be a positive whole number.')
  }

  if (input.qrTag !== null && !QR_TAG_RE.test(input.qrTag)) {
    throw new OffersValidationError('QR tag must be lowercase letters/digits, 3-20 characters.')
  }

  return {
    welcomeOfferEnabled: input.welcomeOfferEnabled,
    welcomeOfferType: input.welcomeOfferEnabled ? (input.welcomeOfferType as WelcomeOfferType) : null,
    welcomeOfferValue: input.welcomeOfferEnabled ? input.welcomeOfferValue : null,
    couponPrefix: input.couponPrefix,
    couponValidityDays: input.couponValidityDays,
    qrTag: input.qrTag,
  }
}

interface ConsentSettingsOfferRow {
  welcome_offer_enabled: boolean | null
  welcome_offer_type: WelcomeOfferType | null
  welcome_offer_value: number | null
  coupon_prefix: string | null
  coupon_validity_days: number | null
  qr_tag: string | null
}

export async function loadOffersSettings(db: SupabaseClient, businessId: string): Promise<OffersSettings> {
  const { data } = await db
    .from('consent_settings')
    .select('welcome_offer_enabled, welcome_offer_type, welcome_offer_value, coupon_prefix, coupon_validity_days, qr_tag')
    .eq('business_id', businessId)
    .maybeSingle()

  const row = data as ConsentSettingsOfferRow | null
  return {
    welcomeOfferEnabled: row?.welcome_offer_enabled ?? false,
    welcomeOfferType: row?.welcome_offer_type ?? null,
    welcomeOfferValue: row?.welcome_offer_value ?? null,
    couponPrefix: row?.coupon_prefix ?? null,
    couponValidityDays: row?.coupon_validity_days ?? null,
    qrTag: row?.qr_tag ?? null,
  }
}

/**
 * Upserts the Offers fields into the business's consent_settings row.
 * qr_tag has a global partial-unique index (migration 027) — a unique
 * violation on it is translated into QrTagTakenError rather than a
 * raw Postgres error reaching the UI. `userId` is written as
 * created_by/last-touched-by only — business_id (migration 033/034,
 * with its own UNIQUE constraint — see migration 047) is the actual
 * upsert key, so any business_users member can edit the same row.
 */
export async function saveOffersSettings(
  db: SupabaseClient,
  userId: string,
  businessId: string,
  settings: OffersSettings,
): Promise<void> {
  const { error } = await db.from('consent_settings').upsert(
    {
      user_id: userId,
      business_id: businessId,
      welcome_offer_enabled: settings.welcomeOfferEnabled,
      welcome_offer_type: settings.welcomeOfferType,
      welcome_offer_value: settings.welcomeOfferValue,
      coupon_prefix: settings.couponPrefix,
      coupon_validity_days: settings.couponValidityDays,
      qr_tag: settings.qrTag,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'business_id' },
  )
  if (error) {
    if (error.code === '23505' && settings.qrTag) {
      throw new QrTagTakenError(settings.qrTag)
    }
    throw error
  }
}

/** The wa.me deep link shown under the Offers form — digits-only
 *  phone (Meta's own wa.me convention), "#<tag>" matching the QR
 *  standee flow's "OFFERS #<source>" parsing (src/lib/contacts/qr-optin-webhook.ts). */
export function buildQrLink(displayPhoneDigits: string, qrTag: string): string {
  return `https://wa.me/${displayPhoneDigits}?text=OFFERS%20%23${qrTag}`
}

/** Single place that turns a (type, value) pair into customer-facing
 *  text — every coupon reply and coupon display must go through this
 *  instead of re-deriving "₹X off" / "X% off" locally, so a
 *  percent_off offer never gets shown with the wrong unit. */
export function formatOffer(type: WelcomeOfferType, value: number): string {
  return type === 'percent_off' ? `${value}% off` : `₹${value} off`
}
