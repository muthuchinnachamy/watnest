import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  validatePackSettingsInput,
  loadPackSettings,
  savePackSettings,
  PackSettingsValidationError,
  type PackSettingsInput,
} from "./pack-settings";

const VALID: PackSettingsInput = {
  ownerNotifyPhone: "+919876543210",
  languages: ["en", "ta"],
  upiId: "shop@okaxis",
  upiQrAssetUrl: null,
  storeAddress: "12 Main Rd",
  mapsLink: "https://maps.google.com/?q=12+Main+Rd",
  timings: "Mon-Sat 10am-8pm",
  deliveryAreas: [" Anna Nagar ", "", "Velachery"],
  realEstateBudgetRanges: [],
  realEstateLocations: [],
};

describe("validatePackSettingsInput", () => {
  it("accepts a fully valid input and trims/drops blank list entries", () => {
    const result = validatePackSettingsInput(VALID);
    expect(result.deliveryAreas).toEqual(["Anna Nagar", "Velachery"]);
  });

  it("rejects a malformed owner notify phone", () => {
    expect(() => validatePackSettingsInput({ ...VALID, ownerNotifyPhone: "98765" })).toThrow(
      PackSettingsValidationError,
    );
  });

  it("allows a null owner notify phone (not set yet)", () => {
    expect(() => validatePackSettingsInput({ ...VALID, ownerNotifyPhone: null })).not.toThrow();
  });

  it("rejects an empty language list", () => {
    expect(() => validatePackSettingsInput({ ...VALID, languages: [] })).toThrow(PackSettingsValidationError);
  });

  it("rejects a disabled/unknown language code", () => {
    expect(() => validatePackSettingsInput({ ...VALID, languages: ["ml"] })).toThrow(PackSettingsValidationError);
  });

  it("rejects a maps link that isn't a URL", () => {
    expect(() => validatePackSettingsInput({ ...VALID, mapsLink: "12 Main Rd" })).toThrow(
      PackSettingsValidationError,
    );
  });
});

function fakeDb(row: Record<string, unknown> | null): SupabaseClient {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }),
    }),
  } as unknown as SupabaseClient;
}

describe("loadPackSettings", () => {
  it("defaults to english and empty lists for a business with nothing set yet", async () => {
    const settings = await loadPackSettings(fakeDb({ owner_notify_phone: null, languages: null, pack_settings: {} }), "biz-1");
    expect(settings).toMatchObject({ ownerNotifyPhone: null, languages: ["en"], deliveryAreas: [] });
  });

  it("reads pack_settings' nested fields back out", async () => {
    const settings = await loadPackSettings(
      fakeDb({
        owner_notify_phone: "+919876543210",
        languages: ["en", "ta"],
        pack_settings: { upiId: "shop@okaxis", deliveryAreas: ["Velachery"] },
      }),
      "biz-1",
    );
    expect(settings.upiId).toBe("shop@okaxis");
    expect(settings.deliveryAreas).toEqual(["Velachery"]);
  });
});

describe("savePackSettings", () => {
  it("writes owner_notify_phone/languages at the top level and the rest under pack_settings", async () => {
    let captured: Record<string, unknown> | undefined;
    const db = {
      from: () => ({
        update: (patch: Record<string, unknown>) => ({
          eq: async () => {
            captured = patch;
            return { error: null };
          },
        }),
      }),
    } as unknown as SupabaseClient;

    await savePackSettings(db, "biz-1", VALID);
    expect(captured).toMatchObject({ owner_notify_phone: VALID.ownerNotifyPhone, languages: VALID.languages });
    expect((captured!.pack_settings as Record<string, unknown>).upiId).toBe(VALID.upiId);
  });

  it("throws when the update errors", async () => {
    const db = {
      from: () => ({ update: () => ({ eq: async () => ({ error: { message: "db down" } }) }) }),
    } as unknown as SupabaseClient;
    await expect(savePackSettings(db, "biz-1", VALID)).rejects.toThrow("db down");
  });
});
