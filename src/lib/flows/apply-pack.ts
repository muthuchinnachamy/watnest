/**
 * Applies one pack flow (pack-schema.ts's PackFlow) to a business:
 * compiles it into `flows` + `flow_nodes` rows (the one executable
 * graph — see migration 061's header) and records provenance in
 * `business_flows`. Re-applying is idempotent and keyed on
 * (business_id, flow_key):
 *   - the `flows` row is updated in place (same id, so `flow_runs`
 *     already pointing at it keep working);
 *   - `flow_nodes` rows are replaced wholesale — safe because
 *     `flow_runs.current_node_key` is the stable `node_key` string,
 *     not a node UUID (migration 010's design, see its header);
 *   - `business_flows.edited_texts` overrides are re-applied on top
 *     of the pack's own text on every re-apply, so an owner's wording
 *     change survives a pack version bump.
 *
 * Plan/entitlement gating (which pack, how many active flows) is the
 * caller's job (the apply API route) — this module only compiles and
 * writes.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { validatePackFlow, type ValidationIssue } from "./pack-validate";
import { compilePackStep, type CompiledNode } from "./compile-pack-step";
import type { PackFlow, PackTrigger } from "./pack-schema";

type AdminClient = SupabaseClient;

const OVERRIDABLE_TEXT_KEYS = ["text", "prompt_text", "caption", "button_label", "retry_text"] as const;

function applyEditedTexts(
  nodeKey: string,
  config: Record<string, unknown>,
  editedTexts: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...config };
  for (const key of OVERRIDABLE_TEXT_KEYS) {
    const override = editedTexts[`${nodeKey}.${key}`];
    if (override !== undefined) result[key] = override;
  }
  return result;
}

function compileTrigger(trigger: PackTrigger): { trigger_type: string; trigger_config: Record<string, unknown> } {
  switch (trigger.type) {
    case "first_message":
      return { trigger_type: "first_inbound_message", trigger_config: {} };
    case "keyword":
      return {
        trigger_type: "keyword",
        trigger_config: { keywords: trigger.keywords, match_type: trigger.match_type },
      };
    case "button_id":
      return { trigger_type: "button_id", trigger_config: { button_id: trigger.button_id } };
    case "qr_tag":
      return { trigger_type: "qr_tag", trigger_config: { qr_tag: trigger.qr_tag } };
    case "ad_referral":
      return { trigger_type: "ad_referral", trigger_config: {} };
    case "inactivity":
      return { trigger_type: "inactivity", trigger_config: { hours: trigger.hours } };
  }
}

export interface ApplyPackFlowInput {
  db: AdminClient;
  userId: string;
  businessId: string;
  packKey: string;
  flow: PackFlow;
  /** Whether this flow should be live after applying — the caller
   *  (apply API route) decides this against the plan's entitlement. */
  active: boolean;
  definitionVersion: number;
}

export type ApplyPackFlowResult =
  | { ok: true; flowId: string }
  | { ok: false; issues: ValidationIssue[] };

export async function applyPackFlow(input: ApplyPackFlowInput): Promise<ApplyPackFlowResult> {
  const { db, userId, businessId, packKey, flow, active, definitionVersion } = input;

  const issues = validatePackFlow(flow);
  if (issues.length > 0) return { ok: false, issues };

  const { data: existing } = await db
    .from("business_flows")
    .select("id, flow_id, edited_texts")
    .eq("business_id", businessId)
    .eq("flow_key", flow.key)
    .maybeSingle();
  const editedTexts = (existing as { edited_texts?: Record<string, unknown> } | null)?.edited_texts ?? {};

  const { trigger_type, trigger_config } = compileTrigger(flow.trigger);
  const entryNodeId = flow.steps[0].id;
  const flowRow = {
    user_id: userId,
    business_id: businessId,
    name: typeof flow.name === "string" ? flow.name : (flow.name.en ?? flow.key),
    description: flow.description ? (typeof flow.description === "string" ? flow.description : flow.description.en) : null,
    status: active ? "active" : "draft",
    trigger_type,
    trigger_config,
    entry_node_id: entryNodeId,
  };

  let flowId = (existing as { flow_id?: string } | null)?.flow_id ?? null;
  if (flowId) {
    const { error } = await db.from("flows").update(flowRow).eq("id", flowId);
    if (error) throw new Error(`apply-pack: flows update failed: ${error.message}`);
  } else {
    const { data: inserted, error } = await db.from("flows").insert(flowRow).select("id").single();
    if (error || !inserted) throw new Error(`apply-pack: flows insert failed: ${error?.message}`);
    flowId = (inserted as { id: string }).id;
  }

  const resolveTagId = async (tagName: string): Promise<string> => {
    const { data: tag } = await db
      .from("tags")
      .select("id")
      .eq("business_id", businessId)
      .eq("name", tagName)
      .maybeSingle();
    if (tag) return (tag as { id: string }).id;
    const { data: created, error } = await db
      .from("tags")
      .insert({ user_id: userId, business_id: businessId, name: tagName })
      .select("id")
      .single();
    if (error || !created) throw new Error(`apply-pack: tag create failed: ${error?.message}`);
    return (created as { id: string }).id;
  };

  const compiled: CompiledNode[] = [];
  for (const step of flow.steps) {
    compiled.push(...(await compilePackStep(step, resolveTagId)));
  }

  const { error: deleteErr } = await db.from("flow_nodes").delete().eq("flow_id", flowId);
  if (deleteErr) throw new Error(`apply-pack: flow_nodes delete failed: ${deleteErr.message}`);

  const nodeRows = compiled.map((n) => ({
    flow_id: flowId,
    node_key: n.node_key,
    node_type: n.node_type,
    config: applyEditedTexts(n.node_key, n.config, editedTexts),
  }));
  const { error: insertErr } = await db.from("flow_nodes").insert(nodeRows);
  if (insertErr) throw new Error(`apply-pack: flow_nodes insert failed: ${insertErr.message}`);

  const { error: bfErr } = await db.from("business_flows").upsert(
    {
      business_id: businessId,
      pack_key: packKey,
      flow_key: flow.key,
      flow_id: flowId,
      definition_version: definitionVersion,
      edited_texts: editedTexts,
      active,
      created_by: userId,
    },
    { onConflict: "business_id,flow_key" },
  );
  if (bfErr) throw new Error(`apply-pack: business_flows upsert failed: ${bfErr.message}`);

  return { ok: true, flowId: flowId! };
}
