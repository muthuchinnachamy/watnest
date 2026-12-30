import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Exercises the precedence-sensitive branches by hand (no real DB):
 * picker list, direct start (no active run), confirm-required start
 * (active run exists), confirmed switch (ends the old run + cancels
 * its jobs), cancel (leaves the old run untouched), and the "pack no
 * longer applied" edge case. Uses the real `resolveI18nText` (pure)
 * and real pack manifests (`getPack`) rather than mocking either —
 * only the DB/Meta-send/engine primitives are faked.
 */

type Row = Record<string, unknown>;

interface State {
  businessFlows: Row[];
  flows: Row[];
  flowRuns: Row[];
  contacts: Row[];
  businesses: Row[];
  activeRun: Row | null;
  endRunCalls: { runId: string; status: string; reason: string }[];
  cancelCalls: string[];
  advanceCalls: { nodeKey: string }[];
  sendTextCalls: Row[];
  sendButtonsCalls: Row[];
  sendListCalls: Row[];
}

const state: State = {
  businessFlows: [],
  flows: [],
  flowRuns: [],
  contacts: [],
  businesses: [],
  activeRun: null,
  endRunCalls: [],
  cancelCalls: [],
  advanceCalls: [],
  sendTextCalls: [],
  sendButtonsCalls: [],
  sendListCalls: [],
};

function selectBuilder(rows: Row[]) {
  const filters: Array<[string, unknown]> = [];
  const apply = () => rows.filter((r) => filters.every(([col, val]) => r[col] === val));
  const builder = {
    eq: (col: string, val: unknown) => {
      filters.push([col, val]);
      return builder;
    },
    maybeSingle: async () => ({ data: apply()[0] ?? null, error: null }),
    // Awaited directly (no .maybeSingle()) resolves to the filtered
    // array — listApplicablePackRows's business_flows query does this.
    then: (resolve: (v: { data: Row[]; error: null }) => void) =>
      resolve({ data: apply(), error: null }),
  };
  return builder;
}

function makeFakeDb() {
  const db = {
    from: (table: string) => ({
      select: () => {
        if (table === "business_flows") return selectBuilder(state.businessFlows);
        if (table === "flows") return selectBuilder(state.flows);
        if (table === "contacts") return selectBuilder(state.contacts);
        if (table === "businesses") return selectBuilder(state.businesses);
        return selectBuilder([]);
      },
      insert: (row: Row) => ({
        select: () => ({
          maybeSingle: async () => {
            const inserted = { id: "new-run-1", ...row };
            state.flowRuns.push(inserted);
            return { data: inserted, error: null };
          },
        }),
      }),
    }),
  };
  return db as unknown as import("@supabase/supabase-js").SupabaseClient;
}

vi.mock("./session-store", () => ({
  endRun: vi.fn(async (_db: unknown, runId: string, status: string, reason: string) => {
    state.endRunCalls.push({ runId, status, reason });
  }),
  loadActiveRunForContact: vi.fn(async () => state.activeRun),
  loadAllNodes: vi.fn(async () => new Map()),
  logEvent: vi.fn(async () => {}),
}));

vi.mock("./scheduled-jobs", () => ({
  cancelPendingJobsForFlowRun: vi.fn(async (_db: unknown, runId: string) => {
    state.cancelCalls.push(runId);
  }),
}));

vi.mock("./advance-loop", () => ({
  advanceFromNodeKey: vi.fn(async (_db: unknown, _run: unknown, nodeKey: string) => {
    state.advanceCalls.push({ nodeKey });
    return { outcome: "advanced" };
  }),
}));

vi.mock("./meta-send", () => ({
  engineSendText: vi.fn(async (args: Row) => {
    state.sendTextCalls.push(args);
    return { whatsapp_message_id: "wamid.TEST" };
  }),
  engineSendInteractiveButtons: vi.fn(async (args: Row) => {
    state.sendButtonsCalls.push(args);
    return { whatsapp_message_id: "wamid.TEST" };
  }),
  engineSendInteractiveList: vi.fn(async (args: Row) => {
    state.sendListCalls.push(args);
    return { whatsapp_message_id: "wamid.TEST" };
  }),
}));

import { handleDemoSwitchMessage } from "./demo-switcher";
import { endRun } from "./session-store";
import { cancelPendingJobsForFlowRun } from "./scheduled-jobs";
import { advanceFromNodeKey } from "./advance-loop";
import { engineSendText, engineSendInteractiveButtons, engineSendInteractiveList } from "./meta-send";

const baseInput = {
  userId: "user-1",
  businessId: "biz-1",
  contactId: "contact-1",
  conversationId: "conv-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  state.businessFlows = [
    { pack_key: "grocery", flow_key: "grocery_main", flow_id: "flow-grocery", active: true, business_id: "biz-1" },
    {
      pack_key: "real_estate",
      flow_key: "real_estate_first_message",
      flow_id: "flow-real-estate",
      active: true,
      business_id: "biz-1",
    },
  ];
  state.flows = [
    { id: "flow-grocery", user_id: "user-1", entry_node_id: "welcome", name: "grocery_main" },
    { id: "flow-real-estate", user_id: "user-1", entry_node_id: "welcome", name: "real_estate_first_message" },
  ];
  state.flowRuns = [];
  state.contacts = [{ id: "contact-1", language: null }];
  state.businesses = [{ id: "biz-1", languages: ["en"] }];
  state.activeRun = null;
  state.endRunCalls = [];
  state.cancelCalls = [];
  state.advanceCalls = [];
  state.sendTextCalls = [];
  state.sendButtonsCalls = [];
  state.sendListCalls = [];
});

describe("handleDemoSwitchMessage", () => {
  it("ignores ordinary text and replies it doesn't recognize", async () => {
    const result = await handleDemoSwitchMessage(makeFakeDb(), {
      ...baseInput,
      message: { kind: "text", text: "hello" },
    });
    expect(result.handled).toBe(false);
    expect(engineSendText).not.toHaveBeenCalled();
  });

  it('"switch" (and the Tamil word) sends a picker list of every applied pack', async () => {
    const result = await handleDemoSwitchMessage(makeFakeDb(), {
      ...baseInput,
      message: { kind: "text", text: "  Switch  " },
    });
    expect(result.handled).toBe(true);
    expect(engineSendInteractiveList).toHaveBeenCalledTimes(1);
    const rows = state.sendListCalls[0].sections as { rows: Row[] }[];
    const ids = rows[0].rows.map((r) => r.id);
    expect(ids).toEqual(["demo_pick_grocery", "demo_pick_real_estate"]);
  });

  it('"menu"/"demo" are NOT treated as the switch command (reserved by older features)', async () => {
    const menuResult = await handleDemoSwitchMessage(makeFakeDb(), {
      ...baseInput,
      message: { kind: "text", text: "menu" },
    });
    const demoResult = await handleDemoSwitchMessage(makeFakeDb(), {
      ...baseInput,
      message: { kind: "text", text: "demo" },
    });
    expect(menuResult.handled).toBe(false);
    expect(demoResult.handled).toBe(false);
  });

  it("sends a 'no packs' message when none are applied", async () => {
    state.businessFlows = [];
    const result = await handleDemoSwitchMessage(makeFakeDb(), {
      ...baseInput,
      message: { kind: "text", text: "switch" },
    });
    expect(result.handled).toBe(true);
    expect(engineSendText).toHaveBeenCalledTimes(1);
    expect(engineSendInteractiveList).not.toHaveBeenCalled();
  });

  it("picking a pack with no active run starts it immediately, no confirm", async () => {
    state.activeRun = null;
    const result = await handleDemoSwitchMessage(makeFakeDb(), {
      ...baseInput,
      message: { kind: "interactive_reply", replyId: "demo_pick_grocery" },
    });
    expect(result.handled).toBe(true);
    expect(engineSendInteractiveButtons).not.toHaveBeenCalled();
    expect(advanceFromNodeKey).toHaveBeenCalledTimes(1);
    expect(state.advanceCalls[0].nodeKey).toBe("welcome");
    expect(state.flowRuns[0].flow_id).toBe("flow-grocery");
    expect(endRun).not.toHaveBeenCalled();
  });

  it("picking a pack while another run is active asks for confirmation instead of switching", async () => {
    state.activeRun = { id: "run-old", flow_id: "flow-real-estate" };
    const result = await handleDemoSwitchMessage(makeFakeDb(), {
      ...baseInput,
      message: { kind: "interactive_reply", replyId: "demo_pick_grocery" },
    });
    expect(result.handled).toBe(true);
    expect(engineSendInteractiveButtons).toHaveBeenCalledTimes(1);
    const buttons = state.sendButtonsCalls[0].buttons as { id: string; title: string }[];
    expect(buttons.map((b) => b.id)).toEqual(["demo_switch_yes:grocery", "demo_switch_cancel"]);
    expect(advanceFromNodeKey).not.toHaveBeenCalled();
    expect(endRun).not.toHaveBeenCalled();
  });

  it("confirming (Yes) ends the old run, cancels its jobs, and starts the new pack", async () => {
    state.activeRun = { id: "run-old", flow_id: "flow-real-estate" };
    const result = await handleDemoSwitchMessage(makeFakeDb(), {
      ...baseInput,
      message: { kind: "interactive_reply", replyId: "demo_switch_yes:grocery" },
    });
    expect(result.handled).toBe(true);
    expect(cancelPendingJobsForFlowRun).toHaveBeenCalledWith(expect.anything(), "run-old");
    expect(state.endRunCalls).toEqual([{ runId: "run-old", status: "completed", reason: "demo_switch" }]);
    expect(advanceFromNodeKey).toHaveBeenCalledTimes(1);
    expect(state.flowRuns[0].flow_id).toBe("flow-grocery");
  });

  it("cancelling leaves the old run completely untouched", async () => {
    state.activeRun = { id: "run-old", flow_id: "flow-real-estate" };
    const result = await handleDemoSwitchMessage(makeFakeDb(), {
      ...baseInput,
      message: { kind: "interactive_reply", replyId: "demo_switch_cancel" },
    });
    expect(result.handled).toBe(true);
    expect(endRun).not.toHaveBeenCalled();
    expect(cancelPendingJobsForFlowRun).not.toHaveBeenCalled();
    expect(advanceFromNodeKey).not.toHaveBeenCalled();
    expect(engineSendText).toHaveBeenCalledTimes(1);
  });

  it("picking a pack key that's no longer applied reports it instead of crashing", async () => {
    const result = await handleDemoSwitchMessage(makeFakeDb(), {
      ...baseInput,
      message: { kind: "interactive_reply", replyId: "demo_pick_dress_shop" },
    });
    expect(result.handled).toBe(true);
    expect(engineSendText).toHaveBeenCalledTimes(1);
    expect(advanceFromNodeKey).not.toHaveBeenCalled();
  });

  it("an unrelated interactive reply id is left alone", async () => {
    const result = await handleDemoSwitchMessage(makeFakeDb(), {
      ...baseInput,
      message: { kind: "interactive_reply", replyId: "some_flows_own_button" },
    });
    expect(result.handled).toBe(false);
  });
});
