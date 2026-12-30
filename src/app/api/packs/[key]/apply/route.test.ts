import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean; role: string | null } | null,
  applyResults: [] as Array<{ ok: true; flowId: string } | { ok: false; issues: unknown[] }>,
  upserted: [] as Record<string, unknown>[],
  businessUpdates: [] as Record<string, unknown>[],
  auditLogs: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }),
}));

vi.mock("@/lib/business/access", () => ({
  requireAction: async () => state.caller,
}));

vi.mock("@/lib/flows/apply-pack", () => ({
  applyPackFlow: async () => state.applyResults.shift() ?? { ok: true, flowId: "flow-x" },
}));

vi.mock("@/lib/audit/log", () => ({
  writeAuditLog: async (_db: unknown, entry: Record<string, unknown>) => {
    state.auditLogs.push(entry);
  },
}));

vi.mock("@/lib/admin/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === "product_categories") {
        return { upsert: (rows: Record<string, unknown>[]) => {
          state.upserted.push(...rows);
          return Promise.resolve({ error: null });
        } };
      }
      if (table === "businesses") {
        return {
          update: (patch: Record<string, unknown>) => ({
            eq: (_col: string, _id: string) => {
              state.businessUpdates.push(patch);
              return Promise.resolve({ error: null });
            },
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));

const { POST } = await import("./route");

function call(key: string, body: unknown = {}) {
  const request = { json: async () => body } as unknown as Parameters<typeof POST>[0];
  return POST(request, { params: Promise.resolve({ key }) });
}

describe("POST /api/packs/[key]/apply", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.applyResults = [];
    state.upserted = [];
    state.businessUpdates = [];
    state.auditLogs = [];
  });

  it("404s an unknown pack key", async () => {
    expect((await call("not_a_pack")).status).toBe(404);
  });

  it("401s when signed out", async () => {
    expect((await call("dress_shop")).status).toBe(401);
  });

  it("403s without the automations.manage action", async () => {
    state.user = { id: "u1" };
    expect((await call("dress_shop")).status).toBe(403);
  });

  it("applies every flow, upserts catalog categories, and stamps the business's industry", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    const res = await call("dress_shop");
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.flows.length).toBeGreaterThan(0);
    expect(state.upserted.length).toBeGreaterThan(0);
    expect(state.businessUpdates[0]).toMatchObject({ industry: "dress_shop" });
    expect(state.auditLogs[0]).toMatchObject({ action: "pack_applied", businessId: "biz-1" });
  });

  it("returns 207 and reports which flow failed validation", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.applyResults = [{ ok: false, issues: [{ path: "x", message: "bad" }] }];
    const res = await call("dress_shop");
    const body = await res.json();
    expect(res.status).toBe(207);
    expect(body.ok).toBe(false);
    expect(body.flows[0].ok).toBe(false);
  });
});
