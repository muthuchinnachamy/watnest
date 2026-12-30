/**
 * Part D3's "Settings fields the packs need" — owner_notify_phone and
 * languages are their own businesses columns (migration 061); the
 * rest (UPI, store address/maps/timings, delivery areas, real-estate
 * budget/location lists) live inside businesses.pack_settings (the
 * same migration's JSONB column, added for exactly this so a new
 * field never needs a migration). A flow pack reads these at send
 * time; this module is only the settings-form side.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isValidE164 } from "@/lib/whatsapp/phone-utils";
import { ENABLED_LANGUAGE_CODES } from "@/lib/i18n/languages";

export interface PackSettingsInput {
  ownerNotifyPhone: string | null;
  languages: string[];
  upiId: string | null;
  upiQrAssetUrl: string | null;
  storeAddress: string | null;
  mapsLink: string | null;
  timings: string | null;
  deliveryAreas: string[];
  realEstateBudgetRanges: string[];
  realEstateLocations: string[];
}

export class PackSettingsValidationError extends Error {}

/** Validates and normalizes the form input. Throws
 *  PackSettingsValidationError with a field-attributable message on
 *  the first problem found. */
export function validatePackSettingsInput(input: PackSettingsInput): PackSettingsInput {
  if (input.ownerNotifyPhone && !isValidE164(input.ownerNotifyPhone)) {
    throw new PackSettingsValidationError("Owner notify phone must be in E.164 format, e.g. +919876543210.");
  }
  if (input.languages.length === 0) {
    throw new PackSettingsValidationError("Choose at least one language.");
  }
  for (const code of input.languages) {
    if (!ENABLED_LANGUAGE_CODES.includes(code)) {
      throw new PackSettingsValidationError(`"${code}" isn't an enabled language yet.`);
    }
  }
  if (input.mapsLink && !/^https?:\/\//.test(input.mapsLink)) {
    throw new PackSettingsValidationError("Maps link must be a full URL (https://...).");
  }
  return {
    ...input,
    deliveryAreas: input.deliveryAreas.map((s) => s.trim()).filter(Boolean),
    realEstateBudgetRanges: input.realEstateBudgetRanges.map((s) => s.trim()).filter(Boolean),
    realEstateLocations: input.realEstateLocations.map((s) => s.trim()).filter(Boolean),
  };
}

export async function loadPackSettings(db: SupabaseClient, businessId: string): Promise<PackSettingsInput> {
  const { data } = await db
    .from("businesses")
    .select("owner_notify_phone, languages, pack_settings")
    .eq("id", businessId)
    .maybeSingle();
  const row = data as {
    owner_notify_phone?: string | null;
    languages?: string[] | null;
    pack_settings?: Record<string, unknown> | null;
  } | null;
  const ps = row?.pack_settings ?? {};
  return {
    ownerNotifyPhone: row?.owner_notify_phone ?? null,
    languages: row?.languages ?? ["en"],
    upiId: (ps.upiId as string | undefined) ?? null,
    upiQrAssetUrl: (ps.upiQrAssetUrl as string | undefined) ?? null,
    storeAddress: (ps.storeAddress as string | undefined) ?? null,
    mapsLink: (ps.mapsLink as string | undefined) ?? null,
    timings: (ps.timings as string | undefined) ?? null,
    deliveryAreas: (ps.deliveryAreas as string[] | undefined) ?? [],
    realEstateBudgetRanges: (ps.realEstateBudgetRanges as string[] | undefined) ?? [],
    realEstateLocations: (ps.realEstateLocations as string[] | undefined) ?? [],
  };
}

export async function savePackSettings(
  db: SupabaseClient,
  businessId: string,
  settings: PackSettingsInput,
): Promise<void> {
  const { error } = await db
    .from("businesses")
    .update({
      owner_notify_phone: settings.ownerNotifyPhone,
      languages: settings.languages,
      pack_settings: {
        upiId: settings.upiId,
        upiQrAssetUrl: settings.upiQrAssetUrl,
        storeAddress: settings.storeAddress,
        mapsLink: settings.mapsLink,
        timings: settings.timings,
        deliveryAreas: settings.deliveryAreas,
        realEstateBudgetRanges: settings.realEstateBudgetRanges,
        realEstateLocations: settings.realEstateLocations,
      },
    })
    .eq("id", businessId);
  if (error) throw new Error(`savePackSettings: ${error.message}`);
}
