import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PackSettingsInput } from "@/lib/business/pack-settings";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean; role: string | null } | null,
  loaded: null as PackSettingsInput | null,
  saveCalledWith: null as { businessId: string; settings: PackSettingsInput } | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }),
}));

vi.mock("@/lib/business/access", () => ({
  requireAction: async () => state.caller,
}));

vi.mock("@/lib/admin/admin-client", () => ({ supabaseAdmin: () => ({}) }));

vi.mock("@/lib/business/pack-settings", async () => {
  const actual = await vi.importActual<typeof import("@/lib/business/pack-settings")>("@/lib/business/pack-settings");
  return {
    ...actual,
    loadPackSettings: async () => state.loaded,
    savePackSettings: async (_db: unknown, businessId: string, settings: PackSettingsInput) => {
      state.saveCalledWith = { businessId, settings };
    },
  };
});

const { GET, POST } = await import("./route");

const VALID: PackSettingsInput = {
  ownerNotifyPhone: "+919876543210",
  languages: ["en"],
  upiId: null,
  upiQrAssetUrl: null,
  storeAddress: null,
  mapsLink: null,
  timings: null,
  deliveryAreas: [],
  realEstateBudgetRanges: [],
  realEstateLocations: [],
};

function callGet() {
  return GET(new NextRequest("http://localhost/api/business/pack-settings"));
}
function callPost(body: unknown) {
  const request = { json: async () => body } as unknown as Parameters<typeof POST>[0];
  return POST(request);
}

describe("GET /api/business/pack-settings", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.loaded = null;
    state.saveCalledWith = null;
  });

  it("401s when signed out", async () => {
    expect((await callGet()).status).toBe(401);
  });

  it("403s without the business.settings action", async () => {
    state.user = { id: "u1" };
    expect((await callGet()).status).toBe(403);
  });

  it("returns the loaded settings", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.loaded = VALID;
    const body = await (await callGet()).json();
    expect(body.settings).toEqual(VALID);
  });
});

describe("POST /api/business/pack-settings", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.loaded = null;
    state.saveCalledWith = null;
  });

  it("400s invalid input shape", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    expect((await callPost({})).status).toBe(400);
  });

  it("401s when signed out", async () => {
    expect((await callPost(VALID)).status).toBe(401);
  });

  it("403s without the business.settings action", async () => {
    state.user = { id: "u1" };
    expect((await callPost(VALID)).status).toBe(403);
  });

  it("400s a validation failure (bad phone) without saving", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    const res = await callPost({ ...VALID, ownerNotifyPhone: "123" });
    expect(res.status).toBe(400);
    expect(state.saveCalledWith).toBeNull();
  });

  it("saves valid input against the caller's business", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    const res = await callPost(VALID);
    expect(res.status).toBe(200);
    expect(state.saveCalledWith?.businessId).toBe("biz-1");
  });
});
