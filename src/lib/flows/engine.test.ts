import { describe, it, expect, beforeEach, vi } from "vitest";
import type { FlowNodeRow, FlowRow, FlowRunRow } from "./types";

/**
 * Part E (INDUSTRY_FLOW_PACKS.md): dedicated tests for
 * dispatchInboundToFlows's own orchestration — handover pause,
 * per-wamid idempotency, session advance, wait-cancelled-on-reply,
 * and collect_input retry exhaustion. Everything this file delegates
 * to (trigger-matching, advance-loop, reply-fallback, session-store,
 * scheduled-jobs) is mocked as a spy — those have (or, with this PR,
 * now have) their own test files; this one is only about engine.ts's
 * own branching.
 *
 * "'Hi' restart" and "fallback once per 24h" (also named in Part E)
 * are legacy hand-built-flow/automations-engine concepts, already
 * covered by src/app/api/whatsapp/webhook/route.test.ts for that
 * flow — the generic pack engine tested here uses reprompt_count
 * (fallback.test.ts), not a wall-clock throttle, and has no
 * "restart mid-run on a keyword" behavior of its own (a reply while
 * an active run exists always goes through handleReplyForActiveRun,
 * never back through findEntryFlow). See STATUS.md's Part E entry.
 */

const state = vi.hoisted(() => ({
  pauseRow: null as { bot_paused_until: string | null } | null,
  activeRun: null as FlowRunRow | null,
  isDuplicate: false,
  nodes: new Map<string, FlowNodeRow>(),
  entryFlow: null as FlowRow | null,
  advanceResult: { outcome: "advanced" as const },
  cancelCalls: [] as string[],
  endRunCalls: [] as Array<{ runId: string; status: string; reason: string }>,
  flowRunsUpdates: [] as Record<string, unknown>[],
  conversationUpdates: [] as Record<string, unknown>[],
  insertedRun: null as FlowRunRow | null,
  rpcCalls: [] as string[],
}));

vi.mock("./admin-client", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === "contacts") {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.pauseRow }) }) }) };
      }
      if (table === "flow_runs") {
        return {
          update: (patch: Record<string, unknown>) => ({
            eq: async () => {
              state.flowRunsUpdates.push(patch);
              return { error: null };
            },
          }),
          insert: () => ({
            select: () => ({ maybeSingle: async () => ({ data: state.insertedRun, error: null }) }),
          }),
        };
      }
      if (table === "conversations") {
        return {
          update: (patch: Record<string, unknown>) => ({
            eq: async () => {
              state.conversationUpdates.push(patch);
              return { error: null };
            },
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
    rpc: async (name: string) => {
      state.rpcCalls.push(name);
      return { error: null };
    },
  }),
}));

vi.mock("./scheduled-jobs", () => ({
  cancelPendingJobsForFlowRun: async (_db: unknown, flowRunId: string) => {
    state.cancelCalls.push(flowRunId);
  },
}));

const advanceFromNodeKey = vi.fn(async (..._args: unknown[]) => state.advanceResult);
vi.mock("./advance-loop", () => ({ advanceFromNodeKey }));

const runFallbackForReply = vi.fn(async () => ({ consumed: true, outcome: "fallback_fired" as const }));
vi.mock("./reply-fallback", () => ({ runFallbackForReply }));

vi.mock("./trigger-matching", () => ({ findEntryFlow: async () => state.entryFlow }));

vi.mock("./session-store", () => ({
  loadActiveRunForContact: async () => state.activeRun,
  isDuplicateInbound: async () => state.isDuplicate,
  loadAllNodes: async () => state.nodes,
  logEvent: async () => {},
  endRun: async (_db: unknown, runId: string, status: string, reason: string) => {
    state.endRunCalls.push({ runId, status, reason });
  },
}));

vi.mock("./meta-send", () => ({ engineSendText: vi.fn(async () => {}) }));
vi.mock("./node-handlers-catalog", () => ({ matchShowCatalogReply: () => null }));

const { dispatchInboundToFlows } = await import("./engine");

function run(overrides: Partial<FlowRunRow> = {}): FlowRunRow {
  return {
    id: "run-1",
    flow_id: "flow-1",
    user_id: "user-1",
    business_id: "biz-1",
    contact_id: "contact-1",
    conversation_id: "conv-1",
    status: "active",
    current_node_key: "n1",
    last_prompt_message_id: null,
    vars: {},
    reprompt_count: 0,
    started_at: "2026-01-01T00:00:00Z",
    last_advanced_at: "2026-01-01T00:00:00Z",
    ended_at: null,
    end_reason: null,
    ...overrides,
  };
}

function node(overrides: Partial<FlowNodeRow> = {}): FlowNodeRow {
  return {
    id: "node-1",
    flow_id: "flow-1",
    node_key: "n1",
    node_type: "collect_input",
    config: {},
    position_x: 0,
    position_y: 0,
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

const textInput = (contactId = "contact-1") => ({
  userId: "user-1",
  contactId,
  conversationId: "conv-1",
  message: { kind: "text" as const, text: "hello", meta_message_id: "wamid.1" },
  isFirstInboundMessage: false,
});

beforeEach(() => {
  state.pauseRow = null;
  state.activeRun = null;
  state.isDuplicate = false;
  state.nodes = new Map();
  state.entryFlow = null;
  state.advanceResult = { outcome: "advanced" };
  state.cancelCalls = [];
  state.endRunCalls = [];
  state.flowRunsUpdates = [];
  state.conversationUpdates = [];
  state.insertedRun = null;
  state.rpcCalls = [];
  advanceFromNodeKey.mockClear();
  runFallbackForReply.mockClear();
});

describe("dispatchInboundToFlows — handover pause", () => {
  it("does nothing at all while bot_paused_until is in the future", async () => {
    state.pauseRow = { bot_paused_until: new Date(Date.now() + 60_000).toISOString() };
    const result = await dispatchInboundToFlows(textInput());
    expect(result).toEqual({ consumed: false, outcome: "no_match" });
    expect(advanceFromNodeKey).not.toHaveBeenCalled();
  });

  it("proceeds normally once bot_paused_until is in the past", async () => {
    state.pauseRow = { bot_paused_until: new Date(Date.now() - 60_000).toISOString() };
    state.activeRun = null;
    state.entryFlow = null;
    const result = await dispatchInboundToFlows(textInput());
    expect(result).toEqual({ consumed: false, outcome: "no_match" });
  });
});

describe("dispatchInboundToFlows — per-wamid idempotency", () => {
  it("ignores a duplicate inbound on an active run without advancing or falling back", async () => {
    state.activeRun = run();
    state.isDuplicate = true;
    const result = await dispatchInboundToFlows(textInput());
    expect(result).toEqual({ consumed: true, flow_run_id: "run-1", outcome: "duplicate_inbound_ignored" });
    expect(advanceFromNodeKey).not.toHaveBeenCalled();
    expect(runFallbackForReply).not.toHaveBeenCalled();
  });
});

describe("dispatchInboundToFlows — session advance", () => {
  it("captures a valid collect_input reply, resets reprompt_count, and advances to next_node_key", async () => {
    state.activeRun = run({ current_node_key: "n1", reprompt_count: 1 });
    state.nodes = new Map([
      ["n1", node({ node_key: "n1", node_type: "collect_input", config: { prompt_text: "Name?", var_key: "name", next_node_key: "n2" } })],
    ]);
    const result = await dispatchInboundToFlows(textInput());
    expect(result).toEqual({ consumed: true, flow_run_id: "run-1", outcome: "advanced" });
    expect(advanceFromNodeKey).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "run-1" }), "n2", state.nodes);
    expect(state.flowRunsUpdates[0]).toMatchObject({ vars: { name: "hello" }, reprompt_count: 0 });
  });

  it("starts a new run when an entry trigger matches and no active run exists, bumping the execution counter", async () => {
    state.activeRun = null;
    state.entryFlow = {
      id: "flow-1",
      user_id: "user-1",
      name: "Welcome",
      description: null,
      status: "active",
      trigger_type: "first_inbound_message",
      trigger_config: {},
      entry_node_id: "n1",
      fallback_policy: { on_unknown_reply: "reprompt", max_reprompts: 2, on_timeout_hours: 24, on_exhaust: "handoff" },
      execution_count: 0,
      last_executed_at: null,
      created_at: "2026-01-01T00:00:00Z",
    } as FlowRow;
    state.nodes = new Map([["n1", node({ node_key: "n1" })]]);
    state.insertedRun = run({ id: "run-new", current_node_key: "n1" });
    state.advanceResult = { outcome: "advanced" };

    const result = await dispatchInboundToFlows({ ...textInput(), isFirstInboundMessage: true });
    expect(result).toEqual({ consumed: true, flow_run_id: "run-new", outcome: "started" });
    expect(state.rpcCalls).toEqual(["increment_flow_execution_count"]);
    expect(advanceFromNodeKey).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "run-new" }), "n1", state.nodes);
  });

  it("falls through to no_match when no active run and no entry trigger matches", async () => {
    state.activeRun = null;
    state.entryFlow = null;
    const result = await dispatchInboundToFlows(textInput());
    expect(result).toEqual({ consumed: false, outcome: "no_match" });
  });
});

describe("dispatchInboundToFlows — wait cancelled on reply", () => {
  it("cancels the run's pending scheduled jobs and advances immediately when replying while at a wait node", async () => {
    state.activeRun = run({ current_node_key: "n1" });
    state.nodes = new Map([["n1", node({ node_key: "n1", node_type: "wait", config: { minutes: 60, next_node_key: "n2" } })]]);
    const result = await dispatchInboundToFlows(textInput());
    expect(state.cancelCalls).toEqual(["run-1"]);
    expect(advanceFromNodeKey).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "run-1" }), "n2", state.nodes);
    expect(result.outcome).toBe("advanced");
  });
});

describe("dispatchInboundToFlows — collect_input retry exhaustion", () => {
  it("re-prompts (does not hand off) while under max_retries on an invalid reply", async () => {
    state.activeRun = run({ current_node_key: "n1", reprompt_count: 0 });
    state.nodes = new Map([
      [
        "n1",
        node({
          node_key: "n1",
          node_type: "collect_input",
          config: { prompt_text: "Email?", var_key: "email", validation: "email", max_retries: 2 },
        }),
      ],
    ]);
    const result = await dispatchInboundToFlows(textInput());
    expect(result).toEqual({ consumed: true, flow_run_id: "run-1", outcome: "fallback_fired" });
    expect(state.endRunCalls).toEqual([]);
  });

  it("hands off once a pack-authored collect_input's max_retries is exceeded on invalid input", async () => {
    state.activeRun = run({ current_node_key: "n1", reprompt_count: 2 });
    state.nodes = new Map([
      [
        "n1",
        node({
          node_key: "n1",
          node_type: "collect_input",
          config: { prompt_text: "Email?", var_key: "email", validation: "email", max_retries: 2 },
        }),
      ],
    ]);
    const result = await dispatchInboundToFlows(textInput());
    expect(result).toEqual({ consumed: true, flow_run_id: "run-1", outcome: "handed_off" });
    expect(state.endRunCalls).toEqual([{ runId: "run-1", status: "handed_off", reason: "collect_input_max_retries" }]);
    expect(state.conversationUpdates[0]).toMatchObject({ status: "pending" });
  });
});
