/**
 * Flow runner — entry-trigger matching (which active flow, if any,
 * should start for this inbound). Split out of engine.ts (2026-12-30
 * refactor, no behavior change).
 */

import type { AdminClient } from "./session-store";
import { matchesKeywordTrigger } from "./engine-pure";
import type {
  ButtonIdTriggerConfig,
  FlowRow,
  KeywordTriggerConfig,
  ParsedInbound,
} from "./types";

export async function findEntryFlow(
  db: AdminClient,
  userId: string,
  message: ParsedInbound,
  isFirstInbound: boolean,
): Promise<FlowRow | null> {
  // Pull all active flows for this user. Active set is bounded (the
  // builder discourages double-trigger overlap; partial index makes
  // the lookup index-supported).
  const { data: flows, error } = await db
    .from("flows")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "active")
    .order("created_at", { ascending: true });
  if (error || !flows) return null;

  const typed = flows as FlowRow[];

  // An interactive reply only ever starts a flow via the `button_id`
  // trigger (e.g. a broadcast's own button, not one this engine sent
  // — those are mid-run replies, handled by handleReplyForActiveRun
  // instead). Every other trigger type only matches typed text.
  if (message.kind === "interactive_reply") {
    for (const flow of typed) {
      if (
        flow.trigger_type === "button_id" &&
        (flow.trigger_config as ButtonIdTriggerConfig).button_id === message.reply_id
      ) {
        return flow;
      }
    }
    return null;
  }

  for (const flow of typed) {
    if (flow.trigger_type === "keyword") {
      if (matchesKeywordTrigger(
        message.text,
        flow.trigger_config as KeywordTriggerConfig,
      )) {
        return flow;
      }
    } else if (flow.trigger_type === "first_inbound_message" && isFirstInbound) {
      return flow;
    }
    // 'manual', 'qr_tag', 'ad_referral' and 'inactivity' triggers do
    // not auto-start from a plain inbound text message — qr_tag/
    // ad_referral need payload the webhook doesn't thread through to
    // this entry point yet (pack-specific wiring, Part C); inactivity
    // is cron-driven, never inbound-driven.
  }
  return null;
}
