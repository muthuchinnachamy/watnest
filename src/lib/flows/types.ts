/**
 * Type definitions for the Flows runtime.
 *
 * These mirror the Supabase schema added in migration 010 (`flows`,
 * `flow_nodes`, `flow_runs`, `flow_run_events`) plus the discriminated
 * unions the engine uses to typecheck node configs.
 *
 * Schema invariants enforced here that the DB CHECK constraints don't:
 *   - Each node_type maps to one config shape — adding a new node_type
 *     requires adding the matching config interface AND extending
 *     `FlowNodeConfig` so the engine's exhaustiveness checks light up.
 *   - Edges live INSIDE the config (each button row / list row carries
 *     `next_node_key`). The DB schema doesn't model this — the
 *     validator (PR #3) catches missing or orphan edges at save time.
 *
 * `next_node_key` is the stable string id stored in `flow_nodes.node_key`,
 * not a UUID, so flows can be cloned / templated without rewriting
 * references in JSONB.
 */

import type { I18nText } from "@/lib/i18n/languages";

// ============================================================
// Node configs (discriminated union by node_type)
// ============================================================

export interface StartNodeConfig {
  /** Stable node_key of the first real node to advance to. */
  next_node_key: string;
}

export interface SendMessageNodeConfig {
  /** Plain text sent to the customer; can interpolate {{vars.X}}.
   *  Accepts an I18nText map for pack-authored flows — resolved per
   *  contact at send time (resolveNodeText in node-handlers.ts); a
   *  hand-built flow's plain string passes through unchanged. */
  text: string | I18nText;
  /** Auto-advance target after the message lands at Meta. */
  next_node_key: string;
}

export interface SendButtonsNodeConfig {
  text: string | I18nText;
  /** Optional header / footer lines around the buttons. */
  header_text?: string | I18nText;
  footer_text?: string | I18nText;
  /** 1-3 buttons; Meta cap enforced in meta-api validation. */
  buttons: Array<{
    /** Stable id sent back by Meta when this button is tapped. */
    reply_id: string;
    /** Visible label (≤ 20 chars per Meta). */
    title: string | I18nText;
    /** node_key the runner advances to when this button is tapped. */
    next_node_key: string;
  }>;
}

export interface SendListNodeConfig {
  text: string | I18nText;
  /** Label of the tap-to-expand button on the message bubble. */
  button_label: string | I18nText;
  header_text?: string | I18nText;
  footer_text?: string | I18nText;
  /** 1-10 rows TOTAL across sections; cap enforced in meta-api. */
  sections: Array<{
    title?: string | I18nText;
    rows: Array<{
      reply_id: string;
      title: string | I18nText;
      description?: string | I18nText;
      next_node_key: string;
    }>;
  }>;
}

export interface HandoffNodeConfig {
  /** Optional internal note written to flow_run_events.payload.note. */
  note?: string;
  /**
   * Optional agent user_id to assign on the conversation when this
   * node fires. Leave unset to flip the status without assignment.
   */
  assign_to?: string;
}

/**
 * Captures the customer's next free-text reply into
 * `flow_runs.vars[var_key]`, then advances.
 *
 * `text`/`number`/`date`/`time`/`choice` (INDUSTRY_FLOW_PACKS.md Part
 * B) are validated by validateCollectedInput in node-handlers.ts; a
 * failed validation re-sends `retry_text` (falling back to
 * `prompt_text`) up to `max_retries` times before falling through to
 * the flow's normal fallback policy — same reprompt_count the v1.5
 * engine already tracks, no new counter needed.
 */
export interface CollectInputNodeConfig {
  /** Prompt text sent to the customer before they reply. */
  prompt_text: string | I18nText;
  /**
   * Key under which to store the captured text in
   * `flow_runs.vars`. Stable identifier — used by downstream
   * `condition` nodes and `handoff` notes via interpolation.
   */
  var_key: string;
  validation?: "any" | "email" | "phone" | "regex" | "text" | "number" | "date" | "time" | "choice";
  /** Used only when `validation === 'regex'`. */
  regex?: string;
  /** Used only when `validation === 'choice'` — accepted values
   *  (case-insensitive match against the customer's typed reply). */
  choices?: string[];
  /** Sent instead of re-sending `prompt_text` verbatim on a failed
   *  validation. Falls back to `prompt_text` when unset. */
  retry_text?: string | I18nText;
  /** Defaults to 2 when unset, matching the fallback policy's own
   *  default max_reprompts. */
  max_retries?: number;
  /** Node to advance to after capture. */
  next_node_key: string;
}

export type ConditionOperator =
  | "equals"
  | "contains"
  | "present"
  | "absent";

export type ConditionSubject = "var" | "tag" | "contact_field";

/**
 * Routes the run based on a predicate over the contact's tags,
 * profile fields, or stored vars. Always auto-advances — no Meta
 * call, no customer-side input.
 */
export interface ConditionNodeConfig {
  subject: ConditionSubject;
  /**
   * For `var`: the key in flow_runs.vars.
   * For `tag`: the tag UUID (matched against contact_tags).
   * For `contact_field`: one of 'name' | 'email' | 'phone' | 'company'.
   */
  subject_key: string;
  operator: ConditionOperator;
  /** Compared against `subject` for `equals`/`contains`. Ignored for `present`/`absent`. */
  value?: string;
  /** Node to advance to when the predicate evaluates true. */
  true_next: string;
  /** Node to advance to when it evaluates false. */
  false_next: string;
}

export interface SetTagNodeConfig {
  mode: "add" | "remove";
  /** Tag UUID. The builder picks from the user's existing tags. */
  tag_id: string;
  next_node_key: string;
}

// Terminal nodes carry no config — they just stop the run.
export type EndNodeConfig = Record<string, never>;

// ============================================================
// Flow-pack node configs (INDUSTRY_FLOW_PACKS.md Part B). Text fields
// accept either a plain string (hand-built Flows BETA flows keep
// working unchanged) or an I18nText map (pack-authored flows) —
// resolved at send time by src/lib/i18n/languages.ts's
// resolveI18nText. See src/lib/flows/pack-schema.ts for the
// zod-validated authoring shape these are compiled from.
// ============================================================

export interface SendMediaNodeConfig {
  media_type: "image" | "video" | "document";
  /** Public HTTPS link, or a cached Meta media id string. */
  asset_url: string;
  caption?: string | I18nText;
  /** Required for media_type 'document' — the filename Meta shows. */
  filename?: string;
  next_node_key: string;
}

export interface ShowCatalogNodeConfig {
  /** product_categories.key — omit to show the top-level category list. */
  category?: string;
  /** Auto-advance target once the customer leaves the catalog (e.g.
   *  taps a non-catalog option). Catalog-internal navigation stays
   *  inside the catalog's own reply-id scheme and does not consume
   *  this pointer. */
  next_node_key?: string;
}

export interface SendOfferNodeConfig {
  /** offers.id (or a business-unique key resolved by apply-pack.ts). */
  offer_key: string;
  next_node_key?: string;
}

export interface SetLeadNodeConfig {
  /** Free text, validated at the app layer against the pack's own
   *  stage list (leads.pack_stage, migration 061 — deliberately not a
   *  DB enum so a new pack needs no migration). */
  stage?: string;
  source?: "flow" | "ad" | "qr" | "manual";
  /** Keys into flow_runs.vars to copy into leads.qualification. */
  fields_from_collected: string[];
  next_node_key: string;
}

export interface WaitNodeConfig {
  minutes: number;
  next_node_key: string;
}

export interface NotifyOwnerNodeConfig {
  /** May interpolate {{vars.*}} and {{contact.*}} — see
   *  interpolateTemplateVars in node-handlers.ts. */
  text: string | I18nText;
  next_node_key: string;
}

export interface ScheduleTemplateNodeConfig {
  template_key: string;
  /** Exactly one of these two is set — validated by pack-validate.ts. */
  after?: { hours?: number; days?: number };
  at_collected_date_offset?: { field: string; days: number };
  variables_from_collected?: string[];
  next_node_key: string;
}

/**
 * Total union — every concrete node_type the engine understands.
 * Add new node types here and the engine's switch will flag missing
 * cases via TypeScript's exhaustiveness check.
 */
export type FlowNodeConfig =
  | { node_type: "start"; config: StartNodeConfig }
  | { node_type: "send_message"; config: SendMessageNodeConfig }
  | { node_type: "send_buttons"; config: SendButtonsNodeConfig }
  | { node_type: "send_list"; config: SendListNodeConfig }
  | { node_type: "collect_input"; config: CollectInputNodeConfig }
  | { node_type: "condition"; config: ConditionNodeConfig }
  | { node_type: "set_tag"; config: SetTagNodeConfig }
  | { node_type: "handoff"; config: HandoffNodeConfig }
  | { node_type: "end"; config: EndNodeConfig }
  | { node_type: "send_media"; config: SendMediaNodeConfig }
  | { node_type: "show_catalog"; config: ShowCatalogNodeConfig }
  | { node_type: "send_offer"; config: SendOfferNodeConfig }
  | { node_type: "set_lead"; config: SetLeadNodeConfig }
  | { node_type: "wait"; config: WaitNodeConfig }
  | { node_type: "notify_owner"; config: NotifyOwnerNodeConfig }
  | { node_type: "schedule_template"; config: ScheduleTemplateNodeConfig };

export type FlowNodeType = FlowNodeConfig["node_type"];

// ============================================================
// Triggers (matches `flows.trigger_type` + `trigger_config`)
// ============================================================

export interface KeywordTriggerConfig {
  /** One or more keywords. Match is case-insensitive by default. */
  keywords: string[];
  match_type?: "exact" | "contains";
  case_sensitive?: boolean;
}

// No knobs in v1 — the trigger has a single semantic. Kept as a type
// alias (not an empty interface) for forward compat without tripping
// the no-empty-object-type lint rule.
export type FirstInboundTriggerConfig = Record<string, never>;

/** Matches a tap on a specific interactive button/list reply_id that
 *  did NOT originate from this flow itself (e.g. a broadcast's "Book
 *  a call" button) — lets a pack flow start from a tap the way
 *  `keyword`/`first_inbound_message` start from text. */
export interface ButtonIdTriggerConfig {
  button_id: string;
}

/** Matches the existing QR/standee opt-in tag system
 *  (consent_settings.qr_tag, migration 027) — wiring this into the
 *  webhook's QR branch is pack-specific (Part C), not part of the
 *  generic engine. */
export interface QrTagTriggerConfig {
  qr_tag: string;
}

/** Matches a Click-to-WhatsApp ad referral. No knobs — any ad
 *  referral on this account starts the flow; the referral payload
 *  itself lands on `contacts.ad_referral` (migration 061) for
 *  downstream `set_lead`/`notify_owner` interpolation. */
export type AdReferralTriggerConfig = Record<string, never>;

/** Scheduled, not inbound-driven — evaluated by a cron sweep over
 *  contacts with no active run whose last customer message is older
 *  than `hours`. Outside the 24h window this can only ever use an
 *  approved template (see resolveSendMode in node-handlers.ts). */
export interface InactivityTriggerConfig {
  hours: number;
}

export type FlowTriggerConfig =
  | { trigger_type: "keyword"; config: KeywordTriggerConfig }
  | { trigger_type: "first_inbound_message"; config: FirstInboundTriggerConfig }
  | { trigger_type: "manual"; config: Record<string, never> }
  | { trigger_type: "button_id"; config: ButtonIdTriggerConfig }
  | { trigger_type: "qr_tag"; config: QrTagTriggerConfig }
  | { trigger_type: "ad_referral"; config: AdReferralTriggerConfig }
  | { trigger_type: "inactivity"; config: InactivityTriggerConfig };

export type FlowTriggerType = FlowTriggerConfig["trigger_type"];

// ============================================================
// DB-row shapes (read by the engine via supabaseAdmin)
// ============================================================

export interface FlowRow {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  status: "draft" | "active" | "archived";
  trigger_type: FlowTriggerType;
  trigger_config:
    | KeywordTriggerConfig
    | FirstInboundTriggerConfig
    | ButtonIdTriggerConfig
    | QrTagTriggerConfig
    | AdReferralTriggerConfig
    | InactivityTriggerConfig
    | Record<string, unknown>;
  entry_node_id: string | null;
  fallback_policy: FlowFallbackPolicy;
  execution_count: number;
  last_executed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FlowNodeRow {
  id: string;
  flow_id: string;
  node_key: string;
  node_type: FlowNodeType;
  config: Record<string, unknown>;
  position_x: number;
  position_y: number;
  created_at: string;
}

export interface FlowRunRow {
  id: string;
  flow_id: string;
  user_id: string;
  /** Populated by a DB trigger on INSERT (migration 035) — always
   *  present, never written by the engine itself. */
  business_id: string;
  contact_id: string | null;
  conversation_id: string | null;
  status:
    | "active"
    | "completed"
    | "handed_off"
    | "timed_out"
    | "paused_by_agent"
    | "failed";
  current_node_key: string | null;
  last_prompt_message_id: string | null;
  vars: Record<string, unknown>;
  reprompt_count: number;
  started_at: string;
  last_advanced_at: string;
  ended_at: string | null;
  end_reason: string | null;
}

// ============================================================
// Fallback policy (matches flows.fallback_policy JSONB)
// ============================================================

export interface FlowFallbackPolicy {
  /** What to do when the customer reply doesn't match any option. */
  on_unknown_reply: "reprompt" | "handoff" | "ignore";
  /** Max reprompts before applying `on_exhaust`. */
  max_reprompts: number;
  /** Stale-run sweep cutoff. */
  on_timeout_hours: number;
  /** What to do once max_reprompts has been hit. */
  on_exhaust: "handoff" | "end";
}

export const DEFAULT_FALLBACK_POLICY: FlowFallbackPolicy = {
  on_unknown_reply: "reprompt",
  max_reprompts: 2,
  on_timeout_hours: 24,
  on_exhaust: "handoff",
};

// ============================================================
// Engine input — what `dispatchInboundToFlows` accepts
// ============================================================

/**
 * Normalised view of an inbound message that the runner needs. The
 * webhook lifts this out of the raw Meta payload before invoking the
 * runner; keeps the runner free of any WhatsApp-API specifics.
 */
export type ParsedInbound =
  | {
      kind: "text";
      /** The user's typed message body. */
      text: string;
      /** Meta's `messages[0].id` — used for idempotency. */
      meta_message_id: string;
    }
  | {
      kind: "interactive_reply";
      /** The reply_id of the tapped button or list row. */
      reply_id: string;
      /** The visible title of the tapped option (for logging). */
      reply_title: string;
      meta_message_id: string;
    };

export interface DispatchInboundInput {
  userId: string;
  contactId: string;
  conversationId: string;
  message: ParsedInbound;
}

export interface DispatchInboundResult {
  /**
   * True iff the runner handled the message — it either advanced an
   * existing run or started a new one matching a flow trigger.
   * Webhook uses this to decide whether to also fire automations.
   */
  consumed: boolean;
  /** For diagnostics / logging — null when not consumed. */
  flow_run_id?: string;
  /** For diagnostics. */
  outcome?:
    | "advanced"
    | "started"
    | "completed"
    | "handed_off"
    | "fallback_fired"
    | "duplicate_inbound_ignored"
    | "no_match";
}

// ============================================================
// Helpers — exhaustiveness assertions
// ============================================================

/**
 * Throws a typed compile-time error if the switch over a discriminated
 * union forgets a case. Used in the engine's node-type switch.
 */
export function assertNever(x: never): never {
  throw new Error(`Unhandled node type: ${JSON.stringify(x)}`);
}
