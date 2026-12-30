/**
 * Zod schema for a pack-authored flow definition
 * (INDUSTRY_FLOW_PACKS.md Part B1) — the shape a pack's TS config
 * writes directly, before apply-pack.ts compiles it into `flows` +
 * `flow_nodes` rows. Structural validation (targets exist, no
 * unreachable steps, button/list limits, i18n completeness) lives in
 * pack-validate.ts; this file is only the parseable shape.
 *
 * Step `id` here becomes `flow_nodes.node_key`; a step's `next`/
 * `goto` becomes the node config's `next_node_key`. One step type is
 * missing on purpose: `tag_contact` and `handover_to_staff` from the
 * original spec are authored as `set_tag`/`handoff` directly — they
 * already exist as flow_nodes node types (migration 010); giving them
 * a second pack-only name would just be two words for one thing.
 */

import { z } from "zod";

const i18nText = z.union([z.string(), z.record(z.string(), z.string())]);

const keywordTrigger = z.object({
  type: z.literal("keyword"),
  keywords: z.array(z.string().min(1)).min(1),
  match_type: z.enum(["exact", "contains"]).optional(),
});

const buttonIdTrigger = z.object({
  type: z.literal("button_id"),
  button_id: z.string().min(1),
});

const qrTagTrigger = z.object({
  type: z.literal("qr_tag"),
  qr_tag: z.string().min(1),
});

const adReferralTrigger = z.object({ type: z.literal("ad_referral") });

const firstMessageTrigger = z.object({ type: z.literal("first_message") });

const inactivityTrigger = z.object({
  type: z.literal("inactivity"),
  hours: z.number().positive(),
});

export const packTriggerSchema = z.discriminatedUnion("type", [
  firstMessageTrigger,
  keywordTrigger,
  buttonIdTrigger,
  qrTagTrigger,
  adReferralTrigger,
  inactivityTrigger,
]);

const buttonRow = z.object({
  id: z.string().min(1),
  title: i18nText,
  next: z.string().min(1),
});

const listRow = z.object({
  id: z.string().min(1),
  title: i18nText,
  description: i18nText.optional(),
  next: z.string().min(1),
});

const baseStep = z.object({ id: z.string().min(1) });

export const packStepSchema = z.discriminatedUnion("type", [
  baseStep.extend({ type: z.literal("send_text"), text: i18nText, next: z.string() }),
  baseStep.extend({
    type: z.literal("send_media"),
    media_type: z.enum(["image", "video", "document"]),
    asset_key: z.string().min(1),
    caption: i18nText.optional(),
    next: z.string(),
  }),
  baseStep.extend({
    type: z.literal("buttons"),
    text: i18nText,
    options: z.array(buttonRow).min(1).max(3),
  }),
  baseStep.extend({
    type: z.literal("list"),
    text: i18nText,
    button_label: i18nText,
    rows: z.array(listRow).min(1).max(10),
  }),
  baseStep.extend({
    type: z.literal("show_catalog"),
    category: z.string().optional(),
    next: z.string().optional(),
  }),
  baseStep.extend({ type: z.literal("send_offer"), offer_key: z.string().min(1), next: z.string().optional() }),
  baseStep.extend({
    type: z.literal("collect_input"),
    field: z.string().min(1),
    prompt: i18nText,
    validation: z.enum(["text", "number", "date", "time", "phone", "choice", "email", "regex", "any"]),
    choices: z.array(z.string()).optional(),
    regex: z.string().optional(),
    retry_text: i18nText.optional(),
    max_retries: z.number().int().min(0).max(5).default(2),
    next: z.string(),
  }),
  baseStep.extend({ type: z.literal("tag_contact"), tag: z.string().min(1), next: z.string().optional() }),
  baseStep.extend({
    type: z.literal("set_lead"),
    stage: z.string().optional(),
    source: z.enum(["flow", "ad", "qr", "manual"]).optional(),
    fields_from_collected: z.array(z.string()).default([]),
    next: z.string(),
  }),
  baseStep.extend({ type: z.literal("wait"), minutes: z.number().positive(), next: z.string() }),
  baseStep.extend({ type: z.literal("notify_owner"), text: i18nText, next: z.string().optional() }),
  baseStep.extend({ type: z.literal("handover_to_staff"), text: i18nText }),
  baseStep.extend({
    type: z.literal("schedule_template"),
    template_key: z.string().min(1),
    after: z.object({ hours: z.number().optional(), days: z.number().optional() }).optional(),
    at_collected_date_offset: z.object({ field: z.string(), days: z.number() }).optional(),
    variables_from_collected: z.array(z.string()).optional(),
    next: z.string(),
  }),
  baseStep.extend({ type: z.literal("goto"), step_id: z.string().min(1) }),
  baseStep.extend({ type: z.literal("end"), text: i18nText.optional() }),
]);

export type PackStep = z.infer<typeof packStepSchema>;
export type PackTrigger = z.infer<typeof packTriggerSchema>;

export const packFlowSchema = z.object({
  key: z.string().min(1),
  name: i18nText,
  description: i18nText.optional(),
  trigger: packTriggerSchema,
  steps: z.array(packStepSchema).min(1),
  active_default: z.boolean().default(true),
});

export type PackFlow = z.infer<typeof packFlowSchema>;

export const packDefinitionSchema = z.object({
  key: z.string().min(1),
  name: i18nText,
  description: i18nText.optional(),
  flows: z.array(packFlowSchema).min(1),
});

export type PackDefinition = z.infer<typeof packDefinitionSchema>;
