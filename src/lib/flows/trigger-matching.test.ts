import { describe, it, expect } from "vitest";
import { findEntryFlow } from "./trigger-matching";
import type { FlowRow, ParsedInbound } from "./types";

/**
 * Part E (INDUSTRY_FLOW_PACKS.md): "Engine: trigger priority." The
 * spec's own B3 names an idealized tier order (button_id > qr_tag >
 * keyword > ad_referral > first_message), but qr_tag/ad_referral
 * aren't wired into a plain-text entry point yet (trigger-matching.ts's
 * own comment — Part C, payload threading not built). What's actually
 * implemented: an interactive reply only ever matches button_id;
 * everything else matches by scanning flows in the query's own
 * order (created_at ascending) and returning the first hit — so
 * "priority" in practice is creation order among keyword/
 * first_inbound_message flows, not a trigger-type tier. These tests
 * cover the real behavior, not the aspirational one.
 */

function fakeDb(flows: FlowRow[]) {
  return {
    from: (table: string) => {
      if (table !== "flows") throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              order: async () => ({ data: flows, error: null }),
            }),
          }),
        }),
      };
    },
  } as unknown as Parameters<typeof findEntryFlow>[0];
}

function keywordFlow(id: string, keywords: string[]): FlowRow {
  return {
    id,
    user_id: "user-1",
    name: id,
    description: null,
    status: "active",
    trigger_type: "keyword",
    trigger_config: { keywords },
    entry_node_id: "entry",
    fallback_policy: {} as FlowRow["fallback_policy"],
    execution_count: 0,
    last_executed_at: null,
    created_at: "2026-01-01T00:00:00Z",
  } as FlowRow;
}

function firstInboundFlow(id: string): FlowRow {
  return { ...keywordFlow(id, []), trigger_type: "first_inbound_message", trigger_config: {} } as FlowRow;
}

function buttonIdFlow(id: string, buttonId: string): FlowRow {
  return { ...keywordFlow(id, []), trigger_type: "button_id", trigger_config: { button_id: buttonId } } as FlowRow;
}

const textMessage = (text: string): ParsedInbound => ({ kind: "text", text, meta_message_id: "wamid.1" });
const tapMessage = (replyId: string): ParsedInbound => ({
  kind: "interactive_reply",
  reply_id: replyId,
  reply_title: "title",
  meta_message_id: "wamid.1",
});

describe("findEntryFlow", () => {
  it("matches a keyword trigger against typed text", async () => {
    const flow = keywordFlow("f1", ["hi", "menu"]);
    const result = await findEntryFlow(fakeDb([flow]), "user-1", textMessage("hi there"), false);
    expect(result?.id).toBe("f1");
  });

  it("matches first_inbound_message only when this is the contact's first ever inbound", async () => {
    const flow = firstInboundFlow("f1");
    expect(await findEntryFlow(fakeDb([flow]), "user-1", textMessage("hello"), true)).not.toBeNull();
    expect(await findEntryFlow(fakeDb([flow]), "user-1", textMessage("hello"), false)).toBeNull();
  });

  it("an interactive reply only ever matches button_id, never a keyword/first_inbound flow", async () => {
    const flows = [keywordFlow("f1", ["book"]), firstInboundFlow("f2"), buttonIdFlow("f3", "BOOK_CALL")];
    const result = await findEntryFlow(fakeDb(flows), "user-1", tapMessage("BOOK_CALL"), true);
    expect(result?.id).toBe("f3");
  });

  it("an interactive reply that matches no button_id trigger starts nothing", async () => {
    const flows = [buttonIdFlow("f1", "OTHER")];
    const result = await findEntryFlow(fakeDb(flows), "user-1", tapMessage("BOOK_CALL"), true);
    expect(result).toBeNull();
  });

  it("priority among text-matching flows is creation order, not trigger-type tier: the earlier-created flow wins even when a later one would also match", async () => {
    // first_inbound_message flow created before the keyword flow —
    // on this contact's first message, which also happens to contain
    // the keyword, the earlier-created flow wins regardless of type.
    const earlierFirstInbound = { ...firstInboundFlow("f1"), created_at: "2026-01-01T00:00:00Z" };
    const laterKeyword = { ...keywordFlow("f2", ["hi"]), created_at: "2026-01-02T00:00:00Z" };
    const result = await findEntryFlow(fakeDb([earlierFirstInbound, laterKeyword]), "user-1", textMessage("hi"), true);
    expect(result?.id).toBe("f1");
  });

  it("manual/qr_tag/ad_referral/inactivity triggers never auto-start from a plain inbound text message", async () => {
    const flows: FlowRow[] = [
      { ...keywordFlow("f1", []), trigger_type: "manual", trigger_config: {} } as FlowRow,
      { ...keywordFlow("f2", []), trigger_type: "qr_tag", trigger_config: { qr_tag: "expo" } } as FlowRow,
      { ...keywordFlow("f3", []), trigger_type: "ad_referral", trigger_config: {} } as FlowRow,
      { ...keywordFlow("f4", []), trigger_type: "inactivity", trigger_config: {} } as FlowRow,
    ];
    const result = await findEntryFlow(fakeDb(flows), "user-1", textMessage("anything"), true);
    expect(result).toBeNull();
  });

  it("returns null when the flows query errors", async () => {
    const db = {
      from: () => ({
        select: () => ({ eq: () => ({ eq: () => ({ order: async () => ({ data: null, error: { message: "db down" } }) }) }) }),
      }),
    } as unknown as Parameters<typeof findEntryFlow>[0];
    expect(await findEntryFlow(db, "user-1", textMessage("hi"), true)).toBeNull();
  });
});
