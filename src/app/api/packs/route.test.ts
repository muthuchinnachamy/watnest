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

function call(url = "http://localhost/api/packs") {
  return GET(new Request(url));
}

describe("GET /api/packs", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
  });

  it("401s when signed out", async () => {
    const res = await call();
    expect(res.status).toBe(401);
  });

  it("403s without business access", async () => {
    state.user = { id: "u1" };
    const res = await call();
    expect(res.status).toBe(403);
  });

  it("lists all 5 pack summaries without their flow/template bodies", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    const res = await call();
    const body = await res.json();
    expect(body.packs).toHaveLength(5);
    expect(body.packs[0]).toHaveProperty("key");
    expect(body.packs[0]).not.toHaveProperty("definition");
  });
});
