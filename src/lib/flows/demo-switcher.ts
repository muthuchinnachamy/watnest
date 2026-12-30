/**
 * Lets ONE WhatsApp number (HomeButton's own demo/pilot number —
 * gated by `businesses.is_demo_number`, migration 063) demo any of
 * the 5 industry packs on request.
 *
 * This is deliberately NOT built as a per-pack keyword trigger
 * (pack-schema.ts's `keyword` trigger type). The generic engine
 * (engine.ts's `dispatchInboundToFlows`) always checks "does this
 * contact have an active run?" before it ever looks at triggers
 * again — an active run wins unconditionally, so a keyword trigger
 * could only ever fire on a contact's genuine first-ever message.
 * Mid-demo, typing a pack name would just be misread as an answer to
 * whatever question that demo is currently asking. See
 * docs/flows/README.md's "How the engine works" section.
 *
 * So this module runs as its own precedence tier in the webhook
 * (src/app/api/whatsapp/webhook/route.ts), at the same level as the
 * built-in STOP/START keywords — checked, and able to act, before
 * the engine's active-run check ever runs.
 *
 * Command word is "switch" / "மாற்று" (exact match) — NOT "menu" or
 * "demo": both of those are already reserved on this exact business
 * by older features (src/lib/leads/lead-return.ts's DEMO_KEYWORD_RE,
 * and the legacy catalog demo flow's "MENU"/"மெனு" jump-back).
 *
 * Flow:
 *   1. "switch" → send a list of every pack currently applied to
 *      this business (business_flows, active=true).
 *   2. Tap a row (`demo_pick_<packKey>`) → no active run: start that
 *      pack's flow immediately. An active run exists: ask for a
 *      Yes/Cancel confirm — the target pack key travels inside the
 *      Yes button's own id (`demo_switch_yes:<packKey>`), so no extra
 *      table or expiry logic is needed to remember what was picked
 *      between the two messages.
 *   3. Tap "Yes" → end the current run (+ cancel its pending
 *      scheduled jobs) and start the target pack's flow. Tap
 *      "Cancel" → leave the current demo untouched.
 */

import { getPack } from "@/lib/packs";
import { resolveI18nText } from "@/lib/i18n/languages";
import { supabaseAdmin } from "./admin-client";
import { endRun, loadActiveRunForContact, loadAllNodes, logEvent } from "./session-store";
import { cancelPendingJobsForFlowRun } from "./scheduled-jobs";
import { advanceFromNodeKey } from "./advance-loop";
import { engineSendInteractiveButtons, engineSendInteractiveList, engineSendText } from "./meta-send";
import type { FlowRow, FlowRunRow } from "./types";

type AdminClient = ReturnType<typeof supabaseAdmin>;

export const SWITCH_KEYWORD_RE = /^(switch|மாற்று)$/i;

const PICK_PREFIX = "demo_pick_";
const CONFIRM_YES_PREFIX = "demo_switch_yes:";
const CONFIRM_CANCEL_ID = "demo_switch_cancel";

export interface DemoSwitchMessage {
  kind: "text" | "interactive_reply";
  text?: string;
  replyId?: string;
}

export interface DemoSwitchInput {
  userId: string;
  businessId: string;
  contactId: string;
  conversationId: string;
  message: DemoSwitchMessage;
}

export interface DemoSwitchResult {
  handled: boolean;
}

export async function handleDemoSwitchMessage(
  db: AdminClient,
  input: DemoSwitchInput,
): Promise<DemoSwitchResult> {
  const { message } = input;

  if (message.kind === "text" && SWITCH_KEYWORD_RE.test((message.text ?? "").trim())) {
    await sendPackPicker(db, input);
    return { handled: true };
  }

  if (message.kind === "interactive_reply" && message.replyId) {
    const replyId = message.replyId;
    if (replyId.startsWith(PICK_PREFIX)) {
      await handlePackPicked(db, input, replyId.slice(PICK_PREFIX.length));
      return { handled: true };
    }
    if (replyId.startsWith(CONFIRM_YES_PREFIX)) {
      await handleConfirmedSwitch(db, input, replyId.slice(CONFIRM_YES_PREFIX.length));
      return { handled: true };
    }
    if (replyId === CONFIRM_CANCEL_ID) {
      await engineSendText({
        userId: input.userId,
        conversationId: input.conversationId,
        contactId: input.contactId,
        text: "Okay, continuing your current demo.",
      });
      return { handled: true };
    }
  }

  return { handled: false };
}

async function resolveContactLanguage(
  db: AdminClient,
  businessId: string,
  contactId: string,
): Promise<{ preferred: string | null; businessLanguages: string[] }> {
  const [{ data: contact }, { data: business }] = await Promise.all([
    db.from("contacts").select("language").eq("id", contactId).maybeSingle(),
    db.from("businesses").select("languages").eq("id", businessId).maybeSingle(),
  ]);
  return {
    preferred: (contact as { language?: string | null } | null)?.language ?? null,
    businessLanguages: (business as { languages?: string[] } | null)?.languages ?? [],
  };
}

async function listApplicablePackRows(
  db: AdminClient,
  businessId: string,
  contactId: string,
): Promise<{ id: string; title: string; description?: string }[]> {
  const { preferred, businessLanguages } = await resolveContactLanguage(db, businessId, contactId);
  const { data } = await db
    .from("business_flows")
    .select("pack_key")
    .eq("business_id", businessId)
    .eq("active", true);
  const packKeys = Array.from(
    new Set(((data ?? []) as { pack_key: string }[]).map((r) => r.pack_key)),
  );
  const rows: { id: string; title: string; description?: string }[] = [];
  for (const key of packKeys) {
    const pack = getPack(key);
    if (!pack) continue;
    rows.push({
      id: `${PICK_PREFIX}${key}`,
      title: resolveI18nText(pack.name, preferred, businessLanguages).slice(0, 24),
      description: pack.description
        ? resolveI18nText(pack.description, preferred, businessLanguages).slice(0, 72)
        : undefined,
    });
  }
  return rows;
}

async function sendPackPicker(db: AdminClient, input: DemoSwitchInput): Promise<void> {
  const rows = await listApplicablePackRows(db, input.businessId, input.contactId);
  if (rows.length === 0) {
    await engineSendText({
      userId: input.userId,
      conversationId: input.conversationId,
      contactId: input.contactId,
      text: "No demo packs are set up on this number yet.",
    });
    return;
  }
  await engineSendInteractiveList({
    userId: input.userId,
    conversationId: input.conversationId,
    contactId: input.contactId,
    bodyText: "Which demo would you like to see?",
    buttonLabel: "Pick a demo",
    sections: [{ rows }],
  });
}

async function resolvePackMainFlow(
  db: AdminClient,
  businessId: string,
  packKey: string,
): Promise<FlowRow | null> {
  const pack = getPack(packKey);
  const mainFlowKey = pack?.definition.flows[0]?.key;
  if (!mainFlowKey) return null;
  const { data: bf } = await db
    .from("business_flows")
    .select("flow_id")
    .eq("business_id", businessId)
    .eq("pack_key", packKey)
    .eq("flow_key", mainFlowKey)
    .eq("active", true)
    .maybeSingle();
  const flowId = (bf as { flow_id?: string | null } | null)?.flow_id;
  if (!flowId) return null;
  const { data: flow } = await db.from("flows").select("*").eq("id", flowId).maybeSingle();
  return (flow as FlowRow | null) ?? null;
}

async function startFlowRunForContact(
  db: AdminClient,
  flow: FlowRow,
  input: DemoSwitchInput,
): Promise<void> {
  if (!flow.entry_node_id) return;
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
  if (insErr || !inserted) {
    // 23505 (another webhook/tap already started a run for this
    // contact) or any other insert failure — nothing more to do here.
    return;
  }
  const run = inserted as FlowRunRow;
  await logEvent(db, run.id, "started", flow.entry_node_id, {
    flow_id: flow.id,
    trigger_type: "demo_switch",
  });
  const nodes = await loadAllNodes(db, flow.id);
  await advanceFromNodeKey(db, run, flow.entry_node_id, nodes);
}

async function handlePackPicked(
  db: AdminClient,
  input: DemoSwitchInput,
  packKey: string,
): Promise<void> {
  const flow = await resolvePackMainFlow(db, input.businessId, packKey);
  if (!flow) {
    await engineSendText({
      userId: input.userId,
      conversationId: input.conversationId,
      contactId: input.contactId,
      text: "That demo isn't available anymore.",
    });
    return;
  }
  const activeRun = await loadActiveRunForContact(db, input.userId, input.contactId);
  if (!activeRun) {
    await startFlowRunForContact(db, flow, input);
    return;
  }
  const pack = getPack(packKey);
  const label = pack ? resolveI18nText(pack.name, null, []) : packKey;
  await engineSendInteractiveButtons({
    userId: input.userId,
    conversationId: input.conversationId,
    contactId: input.contactId,
    bodyText: `Switch to the ${label} demo? This will end your current session.`,
    buttons: [
      { id: `${CONFIRM_YES_PREFIX}${packKey}`, title: "Yes, switch" },
      { id: CONFIRM_CANCEL_ID, title: "Cancel" },
    ],
  });
}

async function handleConfirmedSwitch(
  db: AdminClient,
  input: DemoSwitchInput,
  packKey: string,
): Promise<void> {
  const flow = await resolvePackMainFlow(db, input.businessId, packKey);
  if (!flow) {
    await engineSendText({
      userId: input.userId,
      conversationId: input.conversationId,
      contactId: input.contactId,
      text: "That demo isn't available anymore.",
    });
    return;
  }
  const activeRun = await loadActiveRunForContact(db, input.userId, input.contactId);
  if (activeRun) {
    await cancelPendingJobsForFlowRun(db, activeRun.id);
    await endRun(db, activeRun.id, "completed", "demo_switch");
  }
  await startFlowRunForContact(db, flow, input);
}
