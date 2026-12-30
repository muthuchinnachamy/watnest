import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean; role: string | null } | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }),
}));

vi.mock("@/lib/business/access", () => ({
  requireBusinessRoleAccess: async () => state.caller,
}));

const { GET } = await import("./route");

function call(key: string) {
  const request = new Request(`http://localhost/api/packs/${key}`);
  return GET(request, { params: Promise.resolve({ key }) });
}

describe("GET /api/packs/[key]", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
  });

  it("401s when signed out", async () => {
    expect((await call("dress_shop")).status).toBe(401);
  });

  it("403s without business access", async () => {
    state.user = { id: "u1" };
    expect((await call("dress_shop")).status).toBe(403);
  });

  it("404s an unknown pack key", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    expect((await call("not_a_pack")).status).toBe(404);
  });

  it("returns the full manifest for a known pack", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    const res = await call("dress_shop");
    const body = await res.json();
    expect(body.pack.key).toBe("dress_shop");
    expect(body.pack.definition.flows.length).toBeGreaterThan(0);
  });
});
