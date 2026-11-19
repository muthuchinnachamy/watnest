import { describe, it, expect, vi, beforeEach } from "vitest";

// vi.mock factories are hoisted above imports, so any state they close
// over must be created via vi.hoisted() rather than a plain top-level
// const — otherwise it isn't initialized yet when the factory runs.
const state = vi.hoisted(() => ({
  messageIdSeen: new Set<string>(),
  insertCount: 0,
}));

const runAutomationsForTriggerMock = vi.hoisted(() => vi.fn(async () => {}));
const dispatchInboundToFlowsMock = vi.hoisted(() =>
  vi.fn(async () => ({ consumed: true, outcome: "mocked" })),
);

vi.mock("@/lib/automations/engine", () => ({
  runAutomationsForTrigger: runAutomationsForTriggerMock,
}));

vi.mock("@/lib/flows/engine", () => ({
  dispatchInboundToFlows: dispatchInboundToFlowsMock,
}));

// Real decrypt() expects the GCM `iv:ct:tag` format — irrelevant to this
// test, which only cares about message-insert idempotency, so stub it
// out rather than constructing a realistic encrypted token.
vi.mock("@/lib/whatsapp/encryption", () => ({
  decrypt: () => "fake-access-token",
  encrypt: (s: string) => s,
  isLegacyFormat: () => false,
}));

interface Chainable {
  select: (...args: unknown[]) => Chainable;
  eq: (...args: unknown[]) => Chainable;
  in: (...args: unknown[]) => Chainable;
  order: (...args: unknown[]) => Chainable;
  limit: (...args: unknown[]) => Chainable;
  single: (...args: unknown[]) => Chainable;
  maybeSingle: (...args: unknown[]) => Chainable;
  update: (...args: unknown[]) => Chainable;
  insert: (...args: unknown[]) => Chainable;
  upsert: (...args: unknown[]) => Chainable;
  then: <T>(
    resolve: (value: unknown) => T,
    reject?: (reason: unknown) => T,
  ) => Promise<T>;
}

/**
 * Minimal stand-in for the supabase-js fluent query builder. Every
 * chain method just returns the same object; `await`-ing it at any
 * point resolves to the canned `result` for that table. Good enough
 * because this test hardcodes one query shape per table rather than
 * genuinely filtering — see the `from()` switch below.
 */
function chainable(result: unknown): Chainable {
  const obj: Chainable = {
    select: () => obj,
    eq: () => obj,
    in: () => obj,
    order: () => obj,
    limit: () => obj,
    single: () => obj,
    maybeSingle: () => obj,
    update: () => obj,
    insert: () => obj,
    upsert: () => obj,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  return obj;
}

const CONFIG_ROW = {
  user_id: "user-1",
  phone_number_id: "pnid-1",
  access_token: "irrelevant-because-decrypt-is-mocked",
  waba_id: "waba-1",
};

const CONTACT_ROW = {
  id: "contact-1",
  user_id: "user-1",
  phone: "919876543210",
  name: "Test Customer",
};

const CONVERSATION_ROW = {
  id: "conversation-1",
  user_id: "user-1",
  contact_id: "contact-1",
  unread_count: 0,
};

// Simulates the real DB: insert_inbound_message() does
// INSERT ... ON CONFLICT (message_id) DO NOTHING, returning the row on
// a fresh insert and NULL on a replay. messageIdSeen plays the role of
// the partial unique index from migration 014.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from(table: string) {
      switch (table) {
        case "whatsapp_config":
          return chainable({ data: CONFIG_ROW, error: null });
        case "contacts":
          return chainable({ data: [CONTACT_ROW], error: null });
        case "conversations":
          return chainable({ data: CONVERSATION_ROW, error: null });
        case "messages":
          // Only query touching `messages` left in the hot path is the
          // prior-inbound-count check; the actual insert now goes
          // through rpc('insert_inbound_message', ...) below.
          return chainable({ count: 0, error: null });
        case "webhook_events":
          return chainable({ error: null });
        case "broadcast_recipients":
          return chainable({ data: [], error: null });
        default:
          throw new Error(`unexpected table in test: ${table}`);
      }
    },
    rpc(fn: string, args: Record<string, unknown>) {
      if (fn !== "insert_inbound_message") {
        throw new Error(`unexpected rpc in test: ${fn}`);
      }
      const messageId = args.p_message_id as string;
      if (state.messageIdSeen.has(messageId)) {
        return Promise.resolve({ data: null, error: null });
      }
      state.messageIdSeen.add(messageId);
      state.insertCount++;
      return Promise.resolve({
        data: { id: "new-message-id", message_id: messageId },
        error: null,
      });
    },
  }),
}));

const { processWebhook } = await import("./route");

function makeWebhookPayload(messageId: string) {
  return {
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: "919876543210",
                phone_number_id: "pnid-1",
              },
              contacts: [
                { profile: { name: "Test Customer" }, wa_id: "919876543210" },
              ],
              messages: [
                {
                  id: messageId,
                  from: "919876543210",
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: "Hi there" },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

describe("processWebhook replay idempotency", () => {
  beforeEach(() => {
    state.messageIdSeen.clear();
    state.insertCount = 0;
  });

  it("replaying the same webhook body never duplicates a message or triggers automations twice", async () => {
    const payload = makeWebhookPayload("wamid.REPLAY_TEST_1");

    await processWebhook(payload);
    await processWebhook(payload);

    // One message row created across both deliveries.
    expect(state.insertCount).toBe(1);

    // Both the flow runner and the automation dispatcher only ever see
    // the first delivery — the duplicate returns before either runs.
    expect(dispatchInboundToFlowsMock).toHaveBeenCalledTimes(1);
    expect(runAutomationsForTriggerMock).toHaveBeenCalledTimes(1);
  });

  it("two different messages each insert once and each dispatch once", async () => {
    await processWebhook(makeWebhookPayload("wamid.DISTINCT_A"));
    await processWebhook(makeWebhookPayload("wamid.DISTINCT_B"));

    expect(state.insertCount).toBe(2);
    expect(dispatchInboundToFlowsMock).toHaveBeenCalledTimes(2);
    expect(runAutomationsForTriggerMock).toHaveBeenCalledTimes(2);
  });
});
