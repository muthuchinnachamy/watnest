import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean; role: string | null } | null,
  row: null as { id: string; business_id: string; flow_id: string | null; active: boolean } | null,
  businessFlowUpdates: [] as Record<string, unknown>[],
  flowUpdates: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }),
}));

vi.mock("@/lib/business/access", () => ({
  requireAction: async () => state.caller,
}));

vi.mock("@/lib/admin/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === "business_flows") {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.row, error: null }) }) }),
          update: (patch: Record<string, unknown>) => ({
            eq: async () => {
              state.businessFlowUpdates.push(patch);
              return { error: null };
            },
          }),
        };
      }
      if (table === "flows") {
        return {
          update: (patch: Record<string, unknown>) => ({
            eq: async () => {
              state.flowUpdates.push(patch);
              return { error: null };
            },
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));

const { PATCH } = await import("./route");

function call(id: string, body: unknown) {
  const request = { json: async () => body } as unknown as Parameters<typeof PATCH>[0];
  return PATCH(request, { params: Promise.resolve({ id }) });
}

describe("PATCH /api/business-flows/[id]", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.row = null;
    state.businessFlowUpdates = [];
    state.flowUpdates = [];
  });

  it("401s when signed out", async () => {
    expect((await call("bf1", { active: false })).status).toBe(401);
  });

  it("403s without the automations.manage action", async () => {
    state.user = { id: "u1" };
    expect((await call("bf1", { active: false })).status).toBe(403);
  });

  it("404s a business_flow that isn't this caller's", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = { id: "bf1", business_id: "biz-OTHER", flow_id: "flow1", active: true };
    expect((await call("bf1", { active: false })).status).toBe(404);
  });

  it("flips both business_flows.active and flows.status together", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = { id: "bf1", business_id: "biz-1", flow_id: "flow1", active: true };
    const res = await call("bf1", { active: false });
    expect(res.status).toBe(200);
    expect(state.businessFlowUpdates[0]).toEqual({ active: false });
    expect(state.flowUpdates[0]).toEqual({ status: "draft" });
  });

  it("skips the flows update when there's no compiled flow yet", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = { id: "bf1", business_id: "biz-1", flow_id: null, active: true };
    await call("bf1", { active: true });
    expect(state.flowUpdates).toHaveLength(0);
  });
});
