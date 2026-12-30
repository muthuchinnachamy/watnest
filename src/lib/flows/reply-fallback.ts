/**
 * Flow runner — what happens when a customer reply doesn't match any
 * option on the current node (no button/list/collect_input match,
 * and not a pack-authored collect_input's own max_retries override —
 * see engine.ts's handleReplyForActiveRun for those). Split out of
 * engine.ts (2026-12-30 refactor, no behavior change).
 */

import type { AdminClient } from "./session-store";
import { endRun, loadFlow, logEvent } from "./session-store";
import { decideFallback, resolveFallbackPolicy } from "./fallback";
import { interpolateVars } from "./engine-pure";
import { engineSendText } from "./meta-send";
import { resolveNodeText } from "./node-handlers";
import { sendButtonsAndSuspend, sendListAndSuspend } from "./node-executors";
import type { CollectInputNodeConfig, DispatchInboundResult, FlowNodeRow, FlowRunRow } from "./types";

export async function runFallbackForReply(
  db: AdminClient,
  run: FlowRunRow,
  currentNode: FlowNodeRow,
): Promise<DispatchInboundResult> {
  const policy = resolveFallbackPolicy(
    (await loadFlow(db, run.flow_id))?.fallback_policy,
  );
  const newReprompts = run.reprompt_count + 1;
  await db
    .from("flow_runs")
    .update({ reprompt_count: newReprompts })
    .eq("id", run.id);

  const action = decideFallback({ policy, reprompt_count: newReprompts });
  await logEvent(db, run.id, "fallback_fired", run.current_node_key, {
    action: action.type,
    reprompt_count: newReprompts,
  });
  if (action.type === "ignore") {
    // Don't consume — let automations have a shot at it.
    return { consumed: false, flow_run_id: run.id, outcome: "no_match" };
  }
  if (action.type === "reprompt") {
    // Re-send the same prompt. Same node, no current_node_key change.
    if (currentNode.node_type === "send_buttons") {
      await sendButtonsAndSuspend(db, run, currentNode);
    } else if (currentNode.node_type === "send_list") {
      await sendListAndSuspend(db, run, currentNode);
    } else if (currentNode.node_type === "collect_input") {
      // Customer typed something we couldn't accept (empty after trim,
      // or var_key missing — rare). Re-send the prompt so they try again.
      const cfg = currentNode.config as unknown as CollectInputNodeConfig;
      try {
        const resolvedPrompt = await resolveNodeText(db, run.contact_id, run.business_id, cfg.prompt_text);
        await engineSendText({
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(resolvedPrompt, run.vars),
        });
      } catch (err) {
        await logEvent(db, run.id, "error", currentNode.node_key, {
          reason: "reprompt_send_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { consumed: true, flow_run_id: run.id, outcome: "fallback_fired" };
  }
  if (action.type === "handoff") {
    if (run.conversation_id) {
      await db
        .from("conversations")
        .update({ status: "pending", updated_at: new Date().toISOString() })
        .eq("id", run.conversation_id);
    }
    await logEvent(db, run.id, "handoff", run.current_node_key, {
      reason: "fallback_exhausted",
    });
    await endRun(db, run.id, "handed_off", "fallback_exhausted");
    return { consumed: true, flow_run_id: run.id, outcome: "handed_off" };
  }
  // action.type === 'end'
  await endRun(db, run.id, "completed", "fallback_exhausted_end");
  return { consumed: true, flow_run_id: run.id, outcome: "completed" };
}
