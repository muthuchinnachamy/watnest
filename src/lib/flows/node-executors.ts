/**
 * Flow runner — executors for the ORIGINAL (pre-Part B) node types:
 * send_buttons, send_list, handoff, condition. Split out of engine.ts
 * (2026-12-30 refactor, no behavior change). The Part B node types
 * (send_media, show_catalog, send_offer, set_lead, wait,
 * notify_owner, schedule_template) have their own executors in
 * node-handlers.ts / node-handlers-catalog.ts — kept separate rather
 * than merged in here, since those were written against a fake-DB
 * test harness that doesn't need touching.
 */

import type { AdminClient } from "./session-store";
import { endRun, logEvent } from "./session-store";
import { evaluateConditionPredicate } from "./engine-pure";
import {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
} from "./meta-send";
import { resolveNodeText } from "./node-handlers";
import type {
  ConditionNodeConfig,
  FlowNodeRow,
  FlowRunRow,
  SendButtonsNodeConfig,
  SendListNodeConfig,
} from "./types";
import type { I18nText } from "@/lib/i18n/languages";

export async function sendButtonsAndSuspend(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
): Promise<{ outcome: "advanced"; node_key: string }> {
  const cfg = node.config as unknown as SendButtonsNodeConfig;
  // Each resolveNodeText call below does its own contact+business
  // language lookup — a few extra round trips per send, acceptable
  // for v1; worth batching into one lookup if this node type turns
  // out to be a hot path once packs are in real use.
  const { whatsapp_message_id } = await engineSendInteractiveButtons({
    userId: run.user_id,
    conversationId: run.conversation_id!,
    contactId: run.contact_id!,
    bodyText: await resolveNodeText(db, run.contact_id, run.business_id, cfg.text),
    headerText: cfg.header_text ? await resolveNodeText(db, run.contact_id, run.business_id, cfg.header_text) : undefined,
    footerText: cfg.footer_text ? await resolveNodeText(db, run.contact_id, run.business_id, cfg.footer_text) : undefined,
    buttons: await Promise.all(
      cfg.buttons.map(async (b) => ({
        id: b.reply_id,
        title: await resolveNodeText(db, run.contact_id, run.business_id, b.title),
      })),
    ),
  });
  await logEvent(db, run.id, "message_sent", node.node_key, {
    node_type: "send_buttons",
    whatsapp_message_id,
  });
  // Look up our internal message id so we can stash it on the run.
  // Cheap — indexed on `messages.message_id`.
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
  return { outcome: "advanced", node_key: node.node_key };
}

export async function sendListAndSuspend(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
): Promise<{ outcome: "advanced"; node_key: string }> {
  const cfg = node.config as unknown as SendListNodeConfig;
  const resolve = (t: string | I18nText | undefined) =>
    t === undefined ? Promise.resolve(undefined) : resolveNodeText(db, run.contact_id, run.business_id, t);
  const { whatsapp_message_id } = await engineSendInteractiveList({
    userId: run.user_id,
    conversationId: run.conversation_id!,
    contactId: run.contact_id!,
    bodyText: (await resolve(cfg.text)) ?? "",
    buttonLabel: (await resolve(cfg.button_label)) ?? "",
    headerText: await resolve(cfg.header_text),
    footerText: await resolve(cfg.footer_text),
    sections: await Promise.all(
      cfg.sections.map(async (s) => ({
        title: await resolve(s.title),
        rows: await Promise.all(
          s.rows.map(async (r) => ({
            id: r.reply_id,
            title: (await resolve(r.title)) ?? "",
            description: await resolve(r.description),
          })),
        ),
      })),
    ),
  });
  await logEvent(db, run.id, "message_sent", node.node_key, {
    node_type: "send_list",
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
  return { outcome: "advanced", node_key: node.node_key };
}

export async function executeHandoff(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
): Promise<void> {
  const cfg = node.config as { assign_to?: string; note?: string };
  const convUpdate: Record<string, unknown> = {
    status: "pending",
    updated_at: new Date().toISOString(),
  };
  if (cfg.assign_to) convUpdate.assigned_agent_id = cfg.assign_to;
  if (run.conversation_id) {
    await db
      .from("conversations")
      .update(convUpdate)
      .eq("id", run.conversation_id);
  }
  // Pause the bot for this contact for 12h (or until staff closes the
  // conversation, which already flips its status away from 'pending'
  // elsewhere) — otherwise the very next inbound message could
  // auto-start a fresh flow/automation and talk over the human who
  // just took over (INDUSTRY_FLOW_PACKS.md ADDENDUM point 4's pause
  // mechanism, reused here rather than only for the coexistence case
  // it was first written for).
  if (run.contact_id) {
    await db
      .from("contacts")
      .update({ bot_paused_until: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString() })
      .eq("id", run.contact_id);
  }
  await logEvent(db, run.id, "handoff", node.node_key, {
    note: cfg.note ?? null,
    assigned_to: cfg.assign_to ?? null,
  });
  await endRun(db, run.id, "handed_off", "handoff_node");
}

/**
 * Resolve a condition node's subject value from DB / run state, then
 * call the pure `evaluateConditionPredicate`. Splits out so the
 * predicate itself stays unit-testable without a Supabase mock.
 *
 * Subject sources:
 *   - `var` → `flow_runs.vars[subject_key]` (captured by collect_input
 *     or http_fetch in v2).
 *   - `tag` → present iff `contact_tags(contact_id, tag_id)` exists.
 *     `subject_key` IS the tag UUID; the SELECT returns 1 row or 0.
 *   - `contact_field` → one of name/email/phone/company on `contacts`.
 */
export async function evaluateConditionNode(
  db: AdminClient,
  run: FlowRunRow,
  cfg: ConditionNodeConfig,
): Promise<boolean> {
  let subjectValue: string | undefined;
  if (cfg.subject === "var") {
    const v = run.vars[cfg.subject_key];
    subjectValue = typeof v === "string" ? v : v === undefined ? undefined : String(v);
  } else if (cfg.subject === "tag") {
    const { count } = await db
      .from("contact_tags")
      .select("contact_id", { count: "exact", head: true })
      .eq("contact_id", run.contact_id!)
      .eq("tag_id", cfg.subject_key);
    // For tags, "present" really is the only meaningful test — the
    // `present`/`absent` operators are the natural fit. equals/contains
    // against a tag UUID would still work mechanically (compare its
    // existence to the value).
    subjectValue = (count ?? 0) > 0 ? cfg.subject_key : undefined;
  } else {
    const ALLOWED = ["name", "email", "phone", "company"] as const;
    type AllowedField = (typeof ALLOWED)[number];
    if (!ALLOWED.includes(cfg.subject_key as AllowedField)) {
      throw new Error(`unsupported contact_field: ${cfg.subject_key}`);
    }
    const { data } = await db
      .from("contacts")
      .select(cfg.subject_key)
      .eq("id", run.contact_id!)
      .maybeSingle();
    const raw = (data as Record<string, unknown> | null)?.[cfg.subject_key];
    subjectValue = typeof raw === "string" && raw.length > 0 ? raw : undefined;
  }
  return evaluateConditionPredicate({
    operator: cfg.operator,
    subjectValue,
    configValue: cfg.value,
  });
}
