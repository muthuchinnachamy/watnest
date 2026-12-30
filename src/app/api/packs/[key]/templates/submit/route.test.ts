import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean; role: string | null } | null,
  client: null as { wabaId: string | null; token: string } | null,
  clientThrows: false,
  submitResults: [] as Array<Record<string, unknown>>,
  auditLogs: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }),
}));

vi.mock("@/lib/business/access", () => ({
  requireAction: async () => state.caller,
}));

vi.mock("@/lib/admin/admin-client", () => ({ supabaseAdmin: () => ({}) }));

vi.mock("@/lib/whatsapp/account-resolver", () => ({
  getWhatsAppClient: async () => {
    if (state.clientThrows) throw new Error("not configured");
    return state.client;
  },
}));

vi.mock("@/lib/packs/submit-templates", () => ({
  submitPackTemplates: async () => state.submitResults,
}));

vi.mock("@/lib/audit/log", () => ({
  writeAuditLog: async (_db: unknown, entry: Record<string, unknown>) => {
    state.auditLogs.push(entry);
  },
}));

const { POST } = await import("./route");

function call(key: string, body: unknown = {}) {
  const request = { json: async () => body } as unknown as Parameters<typeof POST>[0];
  return POST(request, { params: Promise.resolve({ key }) });
}

describe("POST /api/packs/[key]/templates/submit", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.client = null;
    state.clientThrows = false;
    state.submitResults = [];
    state.auditLogs = [];
  });

  it("404s an unknown pack key", async () => {
    expect((await call("not_a_pack")).status).toBe(404);
  });

  it("401s when signed out", async () => {
    expect((await call("dress_shop")).status).toBe(401);
  });

  it("403s without the templates.manage action", async () => {
    state.user = { id: "u1" };
    expect((await call("dress_shop")).status).toBe(403);
  });

  it("400s when the business has no WABA id yet", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.client = { wabaId: null, token: "x" };
    expect((await call("dress_shop")).status).toBe(400);
  });

  it("400s when WhatsApp isn't connected at all", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.clientThrows = true;
    expect((await call("dress_shop")).status).toBe(400);
  });

  it("submits and returns the per-template-per-language results", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.client = { wabaId: "waba-1", token: "tok" };
    state.submitResults = [{ templateKey: "a", language: "en", name: "dress_shop_a", success: true }];
    const res = await call("dress_shop", { templateKeys: ["a"] });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.results).toEqual(state.submitResults);
    expect(state.auditLogs[0]).toMatchObject({ action: "pack_templates_submitted" });
  });
});
