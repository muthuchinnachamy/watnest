import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean; role: string | null } | null,
  row: null as {
    id: string;
    business_id: string;
    pack_key: string;
    flow_key: string;
    flow_id: string | null;
    edited_texts: Record<string, string>;
    active: boolean;
  } | null,
  businessFlowUpdates: [] as Record<string, unknown>[],
  applyResult: { ok: true, flowId: "flow-x" } as { ok: true; flowId: string } | { ok: false; issues: unknown[] },
  applyCalledWith: null as { active: boolean } | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }),
}));

vi.mock("@/lib/business/access", () => ({
  requireAction: async () => state.caller,
}));

vi.mock("@/lib/flows/apply-pack", () => ({
  applyPackFlow: async (input: { active: boolean }) => {
    state.applyCalledWith = { active: input.active };
    return state.applyResult;
  },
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
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));

const { POST } = await import("./route");

function call(id: string, body: unknown = {}) {
  const request = { json: async () => body } as unknown as Parameters<typeof POST>[0];
  return POST(request, { params: Promise.resolve({ id }) });
}

describe("POST /api/business-flows/[id]/reset", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.row = null;
    state.businessFlowUpdates = [];
    state.applyResult = { ok: true, flowId: "flow-x" };
    state.applyCalledWith = null;
  });

  it("404s when the business_flow isn't this caller's", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = {
      id: "bf1",
      business_id: "biz-OTHER",
      pack_key: "dress_shop",
      flow_key: "welcome",
      flow_id: "flow1",
      edited_texts: {},
      active: true,
    };
    expect((await call("bf1")).status).toBe(404);
  });

  it("clears every override and re-applies, preserving the current active state", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    const pack = (await import("@/lib/packs")).getPack("dress_shop")!;
    state.row = {
      id: "bf1",
      business_id: "biz-1",
      pack_key: "dress_shop",
      flow_key: pack.definition.flows[0].key,
      flow_id: "flow1",
      edited_texts: { "s1.text": "edited" },
      active: false,
    };
    const res = await call("bf1");
    expect(res.status).toBe(200);
    expect(state.businessFlowUpdates[0].edited_texts).toEqual({});
    expect(state.applyCalledWith).toEqual({ active: false });
  });

  it("clears only the given keys, keeping the rest", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    const pack = (await import("@/lib/packs")).getPack("dress_shop")!;
    state.row = {
      id: "bf1",
      business_id: "biz-1",
      pack_key: "dress_shop",
      flow_key: pack.definition.flows[0].key,
      flow_id: "flow1",
      edited_texts: { "s1.text": "edited", "s2.text": "keep" },
      active: true,
    };
    await call("bf1", { keys: ["s1.text"] });
    expect(state.businessFlowUpdates[0].edited_texts).toEqual({ "s2.text": "keep" });
  });

  it("409s when the pack or flow no longer exists in the registry", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = {
      id: "bf1",
      business_id: "biz-1",
      pack_key: "not_a_pack",
      flow_key: "x",
      flow_id: "flow1",
      edited_texts: {},
      active: true,
    };
    expect((await call("bf1")).status).toBe(409);
  });

  it("422s when the re-apply reports validation issues", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    const pack = (await import("@/lib/packs")).getPack("dress_shop")!;
    state.row = {
      id: "bf1",
      business_id: "biz-1",
      pack_key: "dress_shop",
      flow_key: pack.definition.flows[0].key,
      flow_id: "flow1",
      edited_texts: {},
      active: true,
    };
    state.applyResult = { ok: false, issues: [{ path: "x", message: "bad" }] };
    expect((await call("bf1")).status).toBe(422);
  });
});
