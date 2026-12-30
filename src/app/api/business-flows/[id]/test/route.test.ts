import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean; role: string | null } | null,
  row: null as { id: string; business_id: string; flow_id: string | null } | null,
  business: null as { owner_notify_phone: string | null } | null,
  flow: null as { entry_node_id: string | null } | null,
  node: null as { config: Record<string, unknown> } | null,
  client: { phoneNumberId: "pnid-1", wabaId: "waba-1", token: "tok" } as { phoneNumberId: string; wabaId: string | null; token: string } | null,
  clientThrows: false,
  sendCalls: [] as Array<{ to: string; text: string }>,
  sendThrows: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }),
}));

vi.mock("@/lib/business/access", () => ({
  requireAction: async () => state.caller,
}));

vi.mock("@/lib/whatsapp/account-resolver", () => ({
  getWhatsAppClient: async () => {
    if (state.clientThrows) throw new Error("not configured");
    return state.client;
  },
}));

vi.mock("@/lib/whatsapp/meta-api", () => ({
  sendTextMessage: async (args: { to: string; text: string }) => {
    if (state.sendThrows) throw new Error("meta rejected");
    state.sendCalls.push({ to: args.to, text: args.text });
    return { success: true };
  },
}));

vi.mock("@/lib/admin/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === "business_flows") {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.row, error: null }) }) }) };
      }
      if (table === "businesses") {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.business }) }) }) };
      }
      if (table === "flows") {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.flow }) }) }) };
      }
      if (table === "flow_nodes") {
        return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.node }) }) }) }) };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));

const { POST } = await import("./route");

function call(id: string) {
  const request = { json: async () => ({}) } as unknown as Parameters<typeof POST>[0];
  return POST(request, { params: Promise.resolve({ id }) });
}

describe("POST /api/business-flows/[id]/test", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.row = null;
    state.business = null;
    state.flow = null;
    state.node = null;
    state.client = { phoneNumberId: "pnid-1", wabaId: "waba-1", token: "tok" };
    state.clientThrows = false;
    state.sendCalls = [];
    state.sendThrows = false;
  });

  it("404s when the business_flow isn't this caller's", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = { id: "bf1", business_id: "biz-OTHER", flow_id: "flow1" };
    expect((await call("bf1")).status).toBe(404);
  });

  it("400s when owner_notify_phone isn't set", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = { id: "bf1", business_id: "biz-1", flow_id: "flow1" };
    state.business = { owner_notify_phone: null };
    expect((await call("bf1")).status).toBe(400);
  });

  it("sends the entry node's text to the owner's test number", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = { id: "bf1", business_id: "biz-1", flow_id: "flow1" };
    state.business = { owner_notify_phone: "+919876543210" };
    state.flow = { entry_node_id: "s1" };
    state.node = { config: { text: "Welcome!", next_node_key: "s2" } };
    const res = await call("bf1");
    expect(res.status).toBe(200);
    expect(state.sendCalls[0]).toEqual({ to: "+919876543210", text: "Welcome!" });
  });

  it("falls back to a placeholder when the entry node has no plain text", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = { id: "bf1", business_id: "biz-1", flow_id: "flow1" };
    state.business = { owner_notify_phone: "+919876543210" };
    state.flow = { entry_node_id: "s1" };
    state.node = { config: { minutes: 5, next_node_key: "s2" } };
    await call("bf1");
    expect(state.sendCalls[0].text).toContain("pack preview");
  });

  it("502s when WhatsApp isn't connected", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.row = { id: "bf1", business_id: "biz-1", flow_id: "flow1" };
    state.business = { owner_notify_phone: "+919876543210" };
    state.flow = { entry_node_id: "s1" };
    state.node = { config: { text: "Hi" } };
    state.clientThrows = true;
    expect((await call("bf1")).status).toBe(502);
  });
});
