import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean; role: string | null } | null,
  leads: [] as Array<Record<string, unknown>>,
  runs: [] as Array<Record<string, unknown>>,
  listError: null as { message: string } | null,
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
      if (table === "leads") {
        return {
          select: () => ({
            eq: () => ({ not: () => ({ order: async () => ({ data: state.leads, error: state.listError }) }) }),
          }),
        };
      }
      if (table === "flow_runs") {
        return { select: () => ({ in: async () => ({ data: state.runs }) }) };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));

const { GET } = await import("./route");

function call() {
  return GET(new Request("http://localhost/api/leads?businessId=biz-1"));
}

describe("GET /api/leads", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.leads = [];
    state.runs = [];
    state.listError = null;
  });

  it("401s when signed out", async () => {
    expect((await call()).status).toBe(401);
  });

  it("403s without the contacts.view action", async () => {
    state.user = { id: "u1" };
    expect((await call()).status).toBe(403);
  });

  it("resolves each lead's conversation via its flow_run_id", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.leads = [
      {
        id: "lead-1",
        contact_id: "contact-1",
        name: "Asha",
        phone: "+919876543210",
        pack_key: "real_estate",
        pack_stage: "New",
        lead_source: "flow",
        qualification: { budget: "50L-75L" },
        flow_run_id: "run-1",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ];
    state.runs = [{ id: "run-1", conversation_id: "conv-1" }];
    const res = await call();
    const body = await res.json();
    expect(body.leads[0]).toMatchObject({ id: "lead-1", packStage: "New", conversationId: "conv-1" });
  });

  it("leaves conversationId null when the lead has no flow_run_id", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.leads = [
      {
        id: "lead-2",
        contact_id: "contact-2",
        name: null,
        phone: "+919876500000",
        pack_key: "real_estate",
        pack_stage: "New",
        lead_source: "manual",
        qualification: {},
        flow_run_id: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ];
    const body = await (await call()).json();
    expect(body.leads[0].conversationId).toBeNull();
  });

  it("500s on a list error", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.listError = { message: "db down" };
    expect((await call()).status).toBe(500);
  });
});
