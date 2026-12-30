/**
 * Flow runner — the synchronous advance loop. Walks through
 * auto-advance nodes until it hits one that suspends
 * (send_buttons/send_list/collect_input/show_catalog/wait) or
 * terminates (handoff/end). Each suspending node persists the new
 * current_node_key before returning. Split out of engine.ts
 * (2026-12-30 refactor, no behavior change) — this is the single
 * biggest piece of the old file, and the one every inbound/resume
 * path (dispatchInboundToFlows, handleReplyForActiveRun, startNewRun,
 * resumeFlowRunAfterWait) ultimately calls into.
 */

import type { AdminClient } from "./session-store";
import { advanceCurrentNodeKey, endRun, loadBusinessFlowForRun, logEvent } from "./session-store";
import { interpolateVars } from "./engine-pure";
import { engineSendText } from "./meta-send";
import {
  resolveNodeText,
  executeSendMedia,
  executeSendOffer,
  executeSetLead,
  executeNotifyOwner,
  executeScheduleTemplate,
  scheduleWaitJob,
} from "./node-handlers";
import { sendShowCatalogList } from "./node-handlers-catalog";
import {
  evaluateConditionNode,
  executeHandoff,
  sendButtonsAndSuspend,
  sendListAndSuspend,
} from "./node-executors";
import type {
  CollectInputNodeConfig,
  ConditionNodeConfig,
  FlowNodeRow,
  FlowRunRow,
  SendMessageNodeConfig,
  SetTagNodeConfig,
  StartNodeConfig,
  WaitNodeConfig,
} from "./types";

export async function advanceFromNodeKey(
  db: AdminClient,
  run: FlowRunRow,
  startNodeKey: string,
  nodes: Map<string, FlowNodeRow>,
): Promise<{ outcome: "advanced" | "completed" | "handed_off" }> {
  let currentKey: string | null = startNodeKey;
  // Defensive cap — if a flow has a cycle (which the validator
  // SHOULD catch but doesn't yet in v1), we bail rather than loop.
  for (let safety = 0; safety < 64; safety += 1) {
    if (!currentKey) {
      await logEvent(db, run.id, "error", null, {
        reason: "next_node_key was null mid-advance",
      });
      await endRun(db, run.id, "failed", "missing_next_node");
      return { outcome: "completed" };
    }
    const node: FlowNodeRow | null = nodes.get(currentKey) ?? null;
    if (!node) {
      await logEvent(db, run.id, "error", currentKey, {
        reason: "node_not_found",
      });
      await endRun(db, run.id, "failed", "node_not_found");
      return { outcome: "completed" };
    }
    await logEvent(db, run.id, "node_entered", node.node_key, {
      node_type: node.node_type,
    });

    if (node.node_type === "start") {
      currentKey = (node.config as unknown as StartNodeConfig).next_node_key;
      continue;
    }
    if (node.node_type === "send_message") {
      const cfg = node.config as unknown as SendMessageNodeConfig;
      try {
        const resolvedText = await resolveNodeText(db, run.contact_id, run.business_id, cfg.text);
        const { whatsapp_message_id } = await engineSendText({
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(resolvedText, run.vars),
        });
        await logEvent(db, run.id, "message_sent", node.node_key, {
          node_type: "send_message",
          whatsapp_message_id,
        });
      } catch (err) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "send_text_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "send_text_failed");
        return { outcome: "completed" };
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === "collect_input") {
      // Send the prompt and suspend. Customer's next TEXT reply will
      // wake us up via handleReplyForActiveRun's collect_input branch.
      const cfg = node.config as unknown as CollectInputNodeConfig;
      try {
        const resolvedPrompt = await resolveNodeText(db, run.contact_id, run.business_id, cfg.prompt_text);
        const { whatsapp_message_id } = await engineSendText({
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(resolvedPrompt, run.vars),
        });
        await logEvent(db, run.id, "message_sent", node.node_key, {
          node_type: "collect_input",
          whatsapp_message_id,
        });
        const { data: msg } = await db
          .from("messages")
          .select("id")
          .eq("message_id", whatsapp_message_id)
          .maybeSingle();
        await db
          .from("flow_runs")
          .update({
            last_prompt_message_id: (msg as { id: string } | null)?.id ?? null,
          })
          .eq("id", run.id);
      } catch (err) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "collect_input_prompt_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "collect_input_prompt_failed");
        return { outcome: "completed" };
      }
      const advanced = await advanceCurrentNodeKey(
        db,
        run.id,
        run.current_node_key,
        node.node_key,
      );
      if (!advanced) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "lost_race_during_advance",
        });
      }
      return { outcome: "advanced" };
    }
    if (node.node_type === "condition") {
      const cfg = node.config as unknown as ConditionNodeConfig;
      let branch: "true" | "false";
      try {
        branch = (await evaluateConditionNode(db, run, cfg))
          ? "true"
          : "false";
      } catch (err) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "condition_evaluation_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "condition_evaluation_failed");
        return { outcome: "completed" };
      }
      currentKey =
        branch === "true" ? cfg.true_next : cfg.false_next;
      await logEvent(db, run.id, "node_entered", node.node_key, {
        condition_result: branch,
        advancing_to: currentKey,
      });
      continue;
    }
    if (node.node_type === "set_tag") {
      const cfg = node.config as unknown as SetTagNodeConfig;
      try {
        if (cfg.mode === "add") {
          await db
            .from("contact_tags")
            .upsert(
              { contact_id: run.contact_id!, tag_id: cfg.tag_id },
              { onConflict: "contact_id,tag_id" },
            );
        } else {
          await db
            .from("contact_tags")
            .delete()
            .eq("contact_id", run.contact_id!)
            .eq("tag_id", cfg.tag_id);
        }
      } catch (err) {
        // Non-fatal — log + advance. A tag-write failure shouldn't
        // strand the customer mid-flow.
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "set_tag_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (
      node.node_type === "send_media" ||
      node.node_type === "send_offer" ||
      node.node_type === "set_lead" ||
      node.node_type === "notify_owner" ||
      node.node_type === "schedule_template"
    ) {
      try {
        if (node.node_type === "send_media") {
          await executeSendMedia(db, run, node, run.business_id);
        } else if (node.node_type === "send_offer") {
          await executeSendOffer(db, run, node, run.business_id);
        } else if (node.node_type === "set_lead") {
          const businessFlow = await loadBusinessFlowForRun(db, run);
          await executeSetLead(db, run, node, run.business_id, businessFlow?.pack_key ?? null);
        } else if (node.node_type === "notify_owner") {
          await executeNotifyOwner(db, run, node, run.business_id);
        } else {
          await executeScheduleTemplate(db, run, node, run.business_id);
        }
      } catch (err) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: `${node.node_type}_failed`,
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", `${node.node_type}_failed`);
        return { outcome: "completed" };
      }
      currentKey = (node.config as { next_node_key: string }).next_node_key;
      continue;
    }
    if (node.node_type === "wait") {
      const cfg = node.config as unknown as WaitNodeConfig;
      try {
        await scheduleWaitJob(db, run, node, run.business_id);
      } catch (err) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "wait_schedule_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "wait_schedule_failed");
        return { outcome: "completed" };
      }
      const advanced = await advanceCurrentNodeKey(db, run.id, run.current_node_key, node.node_key);
      if (!advanced) {
        await logEvent(db, run.id, "error", node.node_key, { reason: "lost_race_during_advance" });
      }
      await logEvent(db, run.id, "message_sent", node.node_key, {
        node_type: "wait",
        minutes: cfg.minutes,
      });
      return { outcome: "advanced" };
    }
    if (node.node_type === "show_catalog") {
      const sent = await sendShowCatalogList(db, run, node, run.business_id);
      if (!sent) {
        // Empty catalog — nothing to show. Fall through to next_node_key
        // immediately rather than suspend on a message that never sent.
        const cfg = node.config as { next_node_key?: string };
        if (!cfg.next_node_key) {
          await endRun(db, run.id, "completed", "empty_catalog");
          return { outcome: "completed" };
        }
        currentKey = cfg.next_node_key;
        continue;
      }
      await logEvent(db, run.id, "message_sent", node.node_key, {
        node_type: "show_catalog",
        whatsapp_message_id: sent.whatsapp_message_id,
      });
      const advanced = await advanceCurrentNodeKey(db, run.id, run.current_node_key, node.node_key);
      if (!advanced) {
        await logEvent(db, run.id, "error", node.node_key, { reason: "lost_race_during_advance" });
      }
      return { outcome: "advanced" };
    }
    if (node.node_type === "send_buttons") {
      await sendButtonsAndSuspend(db, run, node);
      // Persist the new current_node_key via optimistic UPDATE.
      const advanced = await advanceCurrentNodeKey(
        db,
        run.id,
        run.current_node_key,
        node.node_key,
      );
      if (!advanced) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "lost_race_during_advance",
        });
      }
      return { outcome: "advanced" };
    }
    if (node.node_type === "send_list") {
      await sendListAndSuspend(db, run, node);
      const advanced = await advanceCurrentNodeKey(
        db,
        run.id,
        run.current_node_key,
        node.node_key,
      );
      if (!advanced) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "lost_race_during_advance",
        });
      }
      return { outcome: "advanced" };
    }
    if (node.node_type === "handoff") {
      await executeHandoff(db, run, node);
      return { outcome: "handed_off" };
    }
    if (node.node_type === "end") {
      await logEvent(db, run.id, "completed", node.node_key);
      await endRun(db, run.id, "completed", "end_node");
      return { outcome: "completed" };
    }
    // Unknown node type — shouldn't happen given the CHECK constraint.
    await logEvent(db, run.id, "error", node.node_key, {
      reason: `unknown_node_type:${node.node_type}`,
    });
    await endRun(db, run.id, "failed", "unknown_node_type");
    return { outcome: "completed" };
  }
  // Safety break — log + fail.
  await logEvent(db, run.id, "error", currentKey, {
    reason: "advance_loop_safety_break",
  });
  await endRun(db, run.id, "failed", "advance_loop_overflow");
  return { outcome: "completed" };
}
