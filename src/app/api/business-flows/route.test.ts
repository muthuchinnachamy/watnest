import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean; role: string | null } | null,
  businessFlows: [] as Array<Record<string, unknown>>,
  flows: [] as Array<Record<string, unknown>>,
  listError: null as { message: string } | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }),
}));

vi.mock("@/lib/business/access", () => ({
  requireBusinessRoleAccess: async () => state.caller,
}));

vi.mock("@/lib/admin/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === "business_flows") {
        return { select: () => ({ eq: () => ({ order: async () => ({ data: state.businessFlows, error: state.listError }) }) }) };
      }
      if (table === "flows") {
        return { select: () => ({ in: async () => ({ data: state.flows }) }) };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));

const { GET } = await import("./route");

function call() {
  return GET(new Request("http://localhost/api/business-flows"));
}

describe("GET /api/business-flows", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.businessFlows = [];
    state.flows = [];
    state.listError = null;
  });

  it("401s when signed out", async () => {
    expect((await call()).status).toBe(401);
  });

  it("403s without business access", async () => {
    state.user = { id: "u1" };
    expect((await call()).status).toBe(403);
  });

  it("joins business_flows with their flows row for name/status", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.businessFlows = [
      { id: "bf1", pack_key: "dress_shop", flow_key: "welcome", flow_id: "flow1", active: true, edited_texts: { "s1.text": "x" } },
    ];
    state.flows = [{ id: "flow1", name: "Welcome", status: "active", execution_count: 3 }];
    const res = await call();
    const body = await res.json();
    expect(body.flows[0]).toMatchObject({ id: "bf1", name: "Welcome", status: "active", executionCount: 3, editedTextCount: 1 });
  });

  it("500s on a list error", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.listError = { message: "db down" };
    expect((await call()).status).toBe(500);
  });
});
