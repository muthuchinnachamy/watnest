import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean; role: string | null } | null,
  lead: null as Record<string, unknown> | null,
  updateError: null as { message: string } | null,
  updatedPatch: null as Record<string, unknown> | null,
  cancelCalledWith: null as string | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }),
}));

vi.mock("@/lib/business/access", () => ({
  requireAction: async () => state.caller,
}));

vi.mock("@/lib/flows/scheduled-jobs", () => ({
  cancelPendingJobsForFlowRun: async (_db: unknown, flowRunId: string) => {
    state.cancelCalledWith = flowRunId;
  },
}));

vi.mock("@/lib/admin/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table !== "leads") throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.lead }) }) }),
        update: (patch: Record<string, unknown>) => ({
          eq: async () => {
            state.updatedPatch = patch;
            return { error: state.updateError };
          },
        }),
      };
    },
  }),
}));

const { PATCH } = await import("./route");

function call(body: unknown, id = "lead-1") {
  const request = { json: async () => body } as unknown as Parameters<typeof PATCH>[0];
  return PATCH(request, { params: Promise.resolve({ id }) });
}

describe("PATCH /api/leads/[id]", () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.lead = null;
    state.updateError = null;
    state.updatedPatch = null;
    state.cancelCalledWith = null;
  });

  it("400s invalid input", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    expect((await call({})).status).toBe(400);
  });

  it("401s when signed out", async () => {
    expect((await call({ stage: "Won" })).status).toBe(401);
  });

  it("403s without the contacts.write action", async () => {
    state.user = { id: "u1" };
    expect((await call({ stage: "Won" })).status).toBe(403);
  });

  it("404s a lead that doesn't belong to the caller's business", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.lead = { id: "lead-1", business_id: "biz-OTHER", flow_run_id: "run-1" };
    expect((await call({ stage: "Won" })).status).toBe(404);
  });

  it("updates pack_stage and does not cancel jobs for a non-terminal stage", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.lead = { id: "lead-1", business_id: "biz-1", flow_run_id: "run-1" };
    const res = await call({ stage: "Visit booked" });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(state.updatedPatch).toEqual({ pack_stage: "Visit booked" });
    expect(body.cancelledFollowUps).toBe(false);
    expect(state.cancelCalledWith).toBeNull();
  });

  it("cancels pending jobs for the lead's flow run when moved to a terminal stage", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.lead = { id: "lead-1", business_id: "biz-1", flow_run_id: "run-1" };
    const body = await (await call({ stage: "Won" })).json();
    expect(body.cancelledFollowUps).toBe(true);
    expect(state.cancelCalledWith).toBe("run-1");
  });

  it("does not try to cancel jobs when the lead has no flow_run_id", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.lead = { id: "lead-1", business_id: "biz-1", flow_run_id: null };
    const body = await (await call({ stage: "Lost" })).json();
    expect(body.cancelledFollowUps).toBe(false);
    expect(state.cancelCalledWith).toBeNull();
  });

  it("500s on an update error", async () => {
    state.user = { id: "u1" };
    state.caller = { userId: "u1", businessId: "biz-1", isPlatformAdmin: false, role: "owner" };
    state.lead = { id: "lead-1", business_id: "biz-1", flow_run_id: "run-1" };
    state.updateError = { message: "db down" };
    expect((await call({ stage: "Won" })).status).toBe(500);
  });
});
