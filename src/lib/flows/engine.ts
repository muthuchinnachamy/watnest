/**
 * Flow runner — orchestrator.
 *
 * The single entry point `dispatchInboundToFlows` is called by the
 * WhatsApp webhook on every inbound message *for an account that has
 * opted into the Flows beta*. It decides whether the message belongs
 * to an active conversation flow (advance it) or matches the entry
 * trigger of an active flow (start a new run) — and reports back to
 * the webhook so the webhook knows whether to also fire automations.
 *
 * Architecture in a sentence: the runner walks the customer through
 * a DB-stored node graph, suspending only at nodes that need
 * customer input. Each tap or text reply wakes it back up.
 *
 * This file is the thin orchestrator; the actual work is split
 * across (2026-12-30 refactor, no behavior change — see git history
 * for the pre-split version if you need it):
 *   - `engine-pure.ts` — pure decision logic (no DB/Meta).
 *   - `trigger-matching.ts` — which flow's entry trigger matches.
 *   - `session-store.ts` — flow_runs/flow_nodes/flow_run_events I/O.
 *   - `node-executors.ts` — original node types' executors
 *     (send_buttons/send_list/handoff/condition); Part B's node types
 *     have their own in `node-handlers.ts`/`node-handlers-catalog.ts`.
 *   - `advance-loop.ts` — the per-node-type advance switch.
 *   - `reply-fallback.ts` — the no-match fallback policy.
 *   - `wait-scheduler.ts` — resumeFlowRunAfterWait (cron-driven, not
 *     inbound-driven, so it's not part of this file's own flow).
 *   - `fallback.ts` — fallback-policy resolution (pure).
 *   - `types.ts` — type definitions.
 *
 * Concurrency model:
 *   - Idempotency on `meta_message_id`: the runner refuses to advance
 *     an active run twice for the same Meta message — protects against
 *     Meta's retries.
 *   - Optimistic UPDATE with `current_node_key` precondition: two
 *     simultaneous taps for the same run collide at the DB layer; the
 *     second is a no-op.
 *   - Partial unique index `idx_one_active_run_per_contact`: two
 *     simultaneous starts for the same contact collide; the second
 *     INSERT raises 23505 and the runner catches & exits.
 */

import { supabaseAdmin } from "./admin-client";
import { advanceFromNodeKey } from "./advance-loop";
import { runFallbackForReply } from "./reply-fallback";
import { findEntryFlow } from "./trigger-matching";
import {
  endRun,
  isDuplicateInbound,
  loadActiveRunForContact,
  loadAllNodes,
  logEvent,
} from "./session-store";
import { interpolateVars, matchReplyId } from "./engine-pure";
import { engineSendText } from "./meta-send";
import {
  type CollectInputNodeConfig,
  type DispatchInboundInput,
  type DispatchInboundResult,
  type FlowNodeRow,
  type FlowRow,
  type FlowRunRow,
  type ParsedInbound,
  type WaitNodeConfig,
} from "./types";
import { resolveNodeText, validateCollectedInput } from "./node-handlers";
import { matchShowCatalogReply } from "./node-handlers-catalog";

type AdminClient = ReturnType<typeof supabaseAdmin>;

// ============================================================
// Public entry point — the webhook calls this on every inbound.
// ============================================================

export async function dispatchInboundToFlows(
  input: DispatchInboundInput & { isFirstInboundMessage: boolean },
): Promise<DispatchInboundResult> {
  const db = supabaseAdmin();
  try {
    // `contacts.bot_paused_until` (migration 038, reused per
    // INDUSTRY_FLOW_PACKS.md's ADDENDUM point 4) — set by a
    // `handover_to_staff` node or by a Coexistence owner-reply echo.
    // While paused, the engine does nothing at all for this contact:
    // no advance, no new run. Fails open (proceeds normally) on a
    // lookup error so a transient DB hiccup never silently mutes the
    // bot for every contact.
    const { data: pauseRow } = await db
      .from("contacts")
      .select("bot_paused_until")
      .eq("id", input.contactId)
      .maybeSingle();
    const pausedUntil = (pauseRow as { bot_paused_until?: string | null } | null)?.bot_paused_until;
    if (pausedUntil && new Date(pausedUntil).getTime() > Date.now()) {
      return { consumed: false, outcome: "no_match" };
    }

    const activeRun = await loadActiveRunForContact(
      db,
      input.userId,
      input.contactId,
    );

    // Idempotency — only matters if there's already a run for this
    // contact. For new runs, the partial unique index catches duplicate
    // starts at INSERT time.
    if (activeRun) {
      const dupe = await isDuplicateInbound(
        db,
        input.userId,
        input.contactId,
        input.message.meta_message_id,
      );
      if (dupe) {
        return {
          consumed: true,
          flow_run_id: activeRun.id,
          outcome: "duplicate_inbound_ignored",
        };
      }
      // One SELECT for the whole flow's nodes — advance loop is now
      // in-memory. See loadAllNodes.
      const nodes = await loadAllNodes(db, activeRun.flow_id);
      return handleReplyForActiveRun(db, activeRun, input.message, nodes);
    }

    // No active run → look for a flow whose entry trigger matches.
    const flow = await findEntryFlow(
      db,
      input.userId,
      input.message,
      input.isFirstInboundMessage,
    );
    if (!flow || !flow.entry_node_id) {
      return { consumed: false, outcome: "no_match" };
    }
    const nodes = await loadAllNodes(db, flow.id);
    return startNewRun(db, flow, input, nodes);
  } catch (err) {
    console.error(
      "[flows] dispatchInboundToFlows threw:",
      err instanceof Error ? err.message : err,
    );
    return { consumed: false, outcome: "no_match" };
  }
}

async function handleReplyForActiveRun(
  db: AdminClient,
  run: FlowRunRow,
  message: ParsedInbound,
  nodes: Map<string, FlowNodeRow>,
): Promise<DispatchInboundResult> {
  // Note: we intentionally do NOT persist the raw customer text. A
  // `collect_input` prompt that asks "what's your card number?" would
  // otherwise leave the PAN sitting in flow_run_events.payload forever,
  // visible to anyone with access to the runs viewer or the events
  // table. Length is enough for "did they actually reply?" debugging;
  // for the captured value itself, the `node_entered` event already
  // records `captured_key` + `captured_length` after the var is stored.
  await logEvent(db, run.id, "reply_received", run.current_node_key, {
    meta_message_id: message.meta_message_id,
    reply_kind: message.kind,
    reply_id: message.kind === "interactive_reply" ? message.reply_id : null,
    text_length: message.kind === "text" ? message.text.length : null,
  });

  if (!run.current_node_key) {
    // Defensive — a run with status='active' but no current node is
    // malformed. Fail the run rather than spin.
    await endRun(db, run.id, "failed", "active_run_missing_current_node");
    return {
      consumed: true,
      flow_run_id: run.id,
      outcome: "no_match",
    };
  }

  const currentNode = nodes.get(run.current_node_key) ?? null;
  if (!currentNode) {
    await endRun(db, run.id, "failed", "current_node_not_found");
    return { consumed: true, flow_run_id: run.id, outcome: "no_match" };
  }

  // Two ways a reply can advance:
  //   1. Interactive button/list tap on a send_buttons/send_list node.
  //   2. Text reply on a collect_input node — capture into vars.
  //
  // Everything else falls through to the fallback policy below.
  let matched: string | null = null;
  if (
    message.kind === "interactive_reply" &&
    (currentNode.node_type === "send_buttons" ||
      currentNode.node_type === "send_list" ||
      currentNode.node_type === "show_catalog")
  ) {
    matched = matchReplyId(currentNode, message.reply_id);
    if (matched && currentNode.node_type === "show_catalog") {
      const selection = matchShowCatalogReply(message.reply_id);
      if (selection) {
        const newVars = { ...run.vars, show_catalog_selection: selection };
        const { error } = await db.from("flow_runs").update({ vars: newVars }).eq("id", run.id);
        if (!error) run.vars = newVars;
      }
    }
  } else if (
    message.kind === "text" &&
    currentNode.node_type === "collect_input"
  ) {
    const cfg = currentNode.config as unknown as CollectInputNodeConfig;
    // validateCollectedInput passes any non-empty text through
    // unchanged for the pre-existing 'any'/undefined validation, so
    // hand-built flows authored before pack-schema's richer
    // validation types existed behave exactly as before.
    const result = validateCollectedInput(cfg, message.text);
    if (result.ok && cfg.var_key) {
      // Persist captured value + reset reprompt count atomically.
      const newVars = { ...run.vars, [cfg.var_key]: result.value };
      const { error: capErr } = await db
        .from("flow_runs")
        .update({
          vars: newVars,
          reprompt_count: 0,
        })
        .eq("id", run.id);
      if (!capErr) {
        // Mirror the UPDATE in-memory so downstream interpolation in
        // the advance loop sees the captured var without us having to
        // re-SELECT the whole row.
        run.vars = newVars;
        run.reprompt_count = 0;
        await logEvent(db, run.id, "node_entered", currentNode.node_key, {
          captured_key: cfg.var_key,
          captured_length: result.value.length,
        });
        matched = cfg.next_node_key;
      }
    }
  }

  if (matched) {
    // Reset reprompt count on a successful match. Skip the write when
    // already 0 — the collect_input capture branch above already
    // zeroed it, and interactive-reply matches against a fresh run
    // (post-prior-reset) are also already 0. The previous re-read of
    // the whole row was needed only because we weren't mirroring the
    // capture UPDATE into the in-memory `run`; now that we do, the
    // local copy is the source of truth.
    if (run.reprompt_count !== 0) {
      const { error } = await db
        .from("flow_runs")
        .update({ reprompt_count: 0 })
        .eq("id", run.id);
      if (!error) run.reprompt_count = 0;
    }
    const outcome = await advanceFromNodeKey(db, run, matched, nodes);
    return {
      consumed: true,
      flow_run_id: run.id,
      outcome: outcome.outcome,
    };
  }

  // Re-engaging while a `wait` node is pending satisfies the wait —
  // cancel its scheduled job (B4: "cancel pending wait jobs when the
  // contact replies") and advance immediately rather than making the
  // customer sit through the generic fallback/reprompt path, which
  // has nothing to resend for a node that sent no prompt in the
  // first place.
  if (currentNode.node_type === "wait") {
    const cfg = currentNode.config as unknown as WaitNodeConfig;
    await db
      .from("flow_scheduled_jobs")
      .update({ status: "cancelled" })
      .eq("flow_run_id", run.id)
      .eq("status", "pending");
    const outcome = await advanceFromNodeKey(db, run, cfg.next_node_key, nodes);
    return { consumed: true, flow_run_id: run.id, outcome: outcome.outcome };
  }

  // A pack-authored collect_input with its own max_retries/retry_text
  // (INDUSTRY_FLOW_PACKS.md B1) overrides the flow-level fallback
  // policy for this one node — a hand-built flow's collect_input
  // never sets max_retries, so it falls straight through to
  // runFallbackForReply (the generic policy) exactly as before.
  if (
    currentNode.node_type === "collect_input" &&
    message.kind === "text" &&
    (currentNode.config as unknown as CollectInputNodeConfig).max_retries !== undefined
  ) {
    const cfg = currentNode.config as unknown as CollectInputNodeConfig;
    const maxRetries = cfg.max_retries ?? 2;
    const newReprompts = run.reprompt_count + 1;
    await db.from("flow_runs").update({ reprompt_count: newReprompts }).eq("id", run.id);
    await logEvent(db, run.id, "fallback_fired", currentNode.node_key, {
      action: newReprompts > maxRetries ? "handoff" : "reprompt",
      reprompt_count: newReprompts,
    });
    if (newReprompts > maxRetries) {
      if (run.conversation_id) {
        await db
          .from("conversations")
          .update({ status: "pending", updated_at: new Date().toISOString() })
          .eq("id", run.conversation_id);
      }
      await endRun(db, run.id, "handed_off", "collect_input_max_retries");
      return { consumed: true, flow_run_id: run.id, outcome: "handed_off" };
    }
    const retryText = await resolveNodeText(
      db,
      run.contact_id,
      run.business_id,
      cfg.retry_text ?? cfg.prompt_text,
    );
    try {
      await engineSendText({
        userId: run.user_id,
        conversationId: run.conversation_id!,
        contactId: run.contact_id!,
        text: interpolateVars(retryText, run.vars),
      });
    } catch (err) {
      await logEvent(db, run.id, "error", currentNode.node_key, {
        reason: "reprompt_send_failed",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
    return { consumed: true, flow_run_id: run.id, outcome: "fallback_fired" };
  }

  // No match → fallback. Apply the policy.
  return runFallbackForReply(db, run, currentNode);
}

async function startNewRun(
  db: AdminClient,
  flow: FlowRow,
  input: DispatchInboundInput,
  nodes: Map<string, FlowNodeRow>,
): Promise<DispatchInboundResult> {
  // INSERT — partial unique index `idx_one_active_run_per_contact`
  // catches concurrent inserts with 23505. We catch and return as
  // consumed:true (the parallel webhook handles it).
  const { data: inserted, error: insErr } = await db
    .from("flow_runs")
    .insert({
      flow_id: flow.id,
      user_id: flow.user_id,
      contact_id: input.contactId,
      conversation_id: input.conversationId,
      status: "active",
      current_node_key: flow.entry_node_id,
    })
    .select("*")
    .maybeSingle();
  if (insErr) {
    // 23505 = unique_violation → another webhook is starting the run.
    const msg = insErr.message ?? "";
    if (msg.includes("23505") || msg.includes("duplicate key")) {
      return { consumed: true, outcome: "duplicate_inbound_ignored" };
    }
    console.error("[flows] startNewRun insert error:", insErr.message);
    return { consumed: false, outcome: "no_match" };
  }
  const run = inserted as FlowRunRow;
  await logEvent(db, run.id, "started", flow.entry_node_id, {
    flow_id: flow.id,
    trigger_type: flow.trigger_type,
    meta_message_id: input.message.meta_message_id,
  });
  // Bump the flow's execution counter — used by the builder UI to
  // surface "X runs since activation" on the flow card.
  //
  // Atomic RPC (migration 012) rather than read-modify-write: two
  // concurrent webhooks starting runs for different contacts on the
  // same flow would otherwise both read N and both write N+1, losing
  // a count. Mirrors the automations engine's use of
  // `increment_automation_execution_count` (migration 007).
  const { error: incErr } = await db.rpc("increment_flow_execution_count", {
    p_flow_id: flow.id,
  });
  if (incErr) {
    // Non-fatal — the run itself succeeded; only the counter is off.
    console.error("[flows] execution_count rpc error:", incErr.message);
  }

  // Run the advance loop starting from the entry node.
  const outcome = await advanceFromNodeKey(db, run, flow.entry_node_id!, nodes);
  return {
    consumed: true,
    flow_run_id: run.id,
    outcome: outcome.outcome === "advanced" ? "started" : outcome.outcome,
  };
}
