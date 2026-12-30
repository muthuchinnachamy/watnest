import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean; role: string | null } | null,
  row: null as { id: string; business_id: string; flow_id: string | null; edited_texts: Record<string, string>; active: boolean } | null,
  nodes: [] as Array<{ id: string; node_key: string; config: Record<string, unknown> }>,
  businessFlowUpdates: [] as Record<string, unknown>[],
  nodeUpdates: [] as Record<string, unknown>[],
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
      if (table === "flow_nodes") {
        return {
          select: () => ({ eq: () => ({ in: async () => ({ data: state.nodes }) }) }),
          update: (patch: Record<string, unknown>) => ({
            eq: async () => {
              state.nodeUpdates.push(patch);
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

describe("PATCH /api/business-flows/[id]/texts", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.row = null;
    state.nodes = [];
    state.businessFlowUpdates = [];
    state.nodeUpdates = [];
  });

  it("400s an override key that doesn't match <nodeKey>.<overridable field>", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    const res = await call("bf1", { overrides: { "s1.not_a_real_field": "x" } });
    expect(res.status).toBe(400);
  });

  it("400s an empty overrides object", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    expect((await call("bf1", { overrides: {} })).status).toBe(400);
  });

  it("404s when the business_flow isn't this caller's", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = { id: "bf1", business_id: "biz-OTHER", flow_id: "flow1", edited_texts: {}, active: true };
    expect((await call("bf1", { overrides: { "s1.text": "hi" } })).status).toBe(404);
  });

  it("merges the override into edited_texts and patches the live node's config", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = { id: "bf1", business_id: "biz-1", flow_id: "flow1", edited_texts: { "other.text": "keep me" }, active: true };
    state.nodes = [{ id: "node-1", node_key: "s1", config: { text: "old", next_node_key: "s2" } }];

    const res = await call("bf1", { overrides: { "s1.text": "New text" } });
    expect(res.status).toBe(200);
    expect(state.businessFlowUpdates[0].edited_texts).toEqual({ "other.text": "keep me", "s1.text": "New text" });
    expect(state.nodeUpdates[0]).toEqual({ config: { text: "New text", next_node_key: "s2" } });
  });
});
