/**
 * Executors for the flow-pack node types added on top of the v1.5
 * Flows BETA engine (INDUSTRY_FLOW_PACKS.md Part B). Kept out of
 * engine.ts (already at the file-size budget CLAUDE.md sets) — each
 * function here is a drop-in case body that engine.ts's
 * `advanceFromNodeKey` switch calls into.
 *
 * send_offer's current limitation: the only coupon-issuance mechanism
 * that exists today (getOrCreateCoupon, src/lib/contacts/
 * qr-optin-webhook.ts) keeps a SINGLE latest coupon per contact, not
 * one per named offer — so until a real multi-offer table ships
 * (flagged for Part C, which is where packs first need more than one
 * distinct named offer per business), `offer_key` is accepted and
 * logged but every send_offer node issues the business's one
 * consent_settings welcome offer.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  engineSendImage,
  engineSendVideo,
  engineSendDocument,
} from "@/lib/automations/meta-send";
import { getOrCreateCoupon } from "@/lib/contacts/qr-optin-webhook";
import { resolveConsentSettings } from "@/lib/contacts/consent-settings";
import { writeAuditLog } from "@/lib/audit/log";
import { resolveI18nText, type I18nText } from "@/lib/i18n/languages";
import { getWhatsAppClient } from "@/lib/whatsapp/account-resolver";
import { sendTextMessage } from "@/lib/whatsapp/meta-api";
import { sanitizePhoneForMeta, isValidE164 } from "@/lib/whatsapp/phone-utils";
import type {
  FlowRunRow,
  FlowNodeRow,
  SendMediaNodeConfig,
  SendOfferNodeConfig,
  SetLeadNodeConfig,
  NotifyOwnerNodeConfig,
  ScheduleTemplateNodeConfig,
  WaitNodeConfig,
  CollectInputNodeConfig,
} from "./types";

type AdminClient = SupabaseClient;

/**
 * Resolves a node's i18n text field for the contact it's running
 * for. Looks up `contacts.language`, falling back to the business's
 * configured languages (businesses.languages, migration 061).
 */
export async function resolveNodeText(
  db: AdminClient,
  contactId: string | null,
  businessId: string,
  text: string | I18nText,
): Promise<string> {
  if (typeof text === "string") return text;
  const [{ data: contact }, { data: business }] = await Promise.all([
    contactId
      ? db.from("contacts").select("language").eq("id", contactId).maybeSingle()
      : Promise.resolve({ data: null }),
    db.from("businesses").select("languages").eq("id", businessId).maybeSingle(),
  ]);
  const preferred = (contact as { language?: string } | null)?.language ?? null;
  const businessLanguages =
    ((business as { languages?: string[] } | null)?.languages as string[] | undefined) ?? [];
  return resolveI18nText(text, preferred, businessLanguages);
}

/** Rate guard: at most 5 engine-sent messages per contact per minute
 *  (INDUSTRY_FLOW_PACKS.md B3). Applied to the new send paths added
 *  here; the pre-existing send_message/send_buttons/send_list paths
 *  are unchanged to limit risk to working, tested code. */
export async function underRateLimit(
  db: AdminClient,
  conversationId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const since = new Date(now.getTime() - 60 * 1000).toISOString();
  const { count, error } = await db
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId)
    .eq("sender_type", "bot")
    .gte("created_at", since);
  if (error) return true; // fail open — a lookup error must not strand the run
  return (count ?? 0) < 5;
}

export async function executeSendMedia(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  businessId: string,
): Promise<void> {
  const cfg = node.config as unknown as SendMediaNodeConfig;
  if (!(await underRateLimit(db, run.conversation_id!))) return;
  const caption = cfg.caption
    ? await resolveNodeText(db, run.contact_id, businessId, cfg.caption)
    : undefined;
  const ref = cfg.asset_url.startsWith("http") ? { link: cfg.asset_url } : { id: cfg.asset_url };
  const base = { userId: run.user_id, conversationId: run.conversation_id!, contactId: run.contact_id! };
  if (cfg.media_type === "image") {
    await engineSendImage({ ...base, imageUrl: cfg.asset_url, caption });
  } else if (cfg.media_type === "video") {
    await engineSendVideo({ ...base, video: ref, caption });
  } else {
    await engineSendDocument({ ...base, document: ref, caption, filename: cfg.filename });
  }
}

export async function executeSendOffer(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  businessId: string,
  now: Date = new Date(),
): Promise<void> {
  const cfg = node.config as unknown as SendOfferNodeConfig;
  const settings = await resolveConsentSettings(db, businessId);
  await getOrCreateCoupon(
    db,
    run.user_id,
    businessId,
    run.contact_id!,
    cfg.offer_key,
    settings.couponAmount,
    settings.couponType,
    settings.couponValidityDays,
    now,
  );
}

export async function executeSetLead(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  businessId: string,
  packKey: string | null,
): Promise<void> {
  const cfg = node.config as unknown as SetLeadNodeConfig;
  const qualification: Record<string, unknown> = {};
  for (const key of cfg.fields_from_collected) {
    if (key in run.vars) qualification[key] = run.vars[key];
  }
  const { data: contact } = await db
    .from("contacts")
    .select("phone, name")
    .eq("id", run.contact_id!)
    .maybeSingle();
  await db.from("leads").upsert(
    {
      business_id: businessId,
      contact_id: run.contact_id!,
      phone: (contact as { phone?: string } | null)?.phone ?? "",
      name: (contact as { name?: string } | null)?.name ?? null,
      pack_key: packKey,
      pack_stage: cfg.stage ?? null,
      lead_source: cfg.source ?? "flow",
      qualification,
      flow_run_id: run.id,
    },
    { onConflict: "contact_id" },
  );
}

/**
 * WhatsApp to `businesses.owner_notify_phone` when set; otherwise an
 * audit_log row (MVP substitute for a dedicated in-app notification
 * inbox, which doesn't exist yet — visible today via Settings →
 * Activity). Sent directly via the Graph API (not through a contact/
 * conversation row) — an owner ping isn't a customer conversation and
 * shouldn't create one or count against the plan's contact limit.
 * Never throws — a notify failure must not strand the customer
 * mid-flow.
 */
export async function executeNotifyOwner(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  businessId: string,
): Promise<void> {
  const cfg = node.config as unknown as NotifyOwnerNodeConfig;
  try {
    const [{ data: business }, { data: contact }] = await Promise.all([
      db.from("businesses").select("owner_notify_phone").eq("id", businessId).maybeSingle(),
      db.from("contacts").select("name, phone").eq("id", run.contact_id!).maybeSingle(),
    ]);
    const text = await resolveNodeText(db, run.contact_id, businessId, cfg.text);
    const interpolated = interpolateTemplateVars(text, run.vars, contact as Record<string, unknown> | null);
    const ownerPhone = (business as { owner_notify_phone?: string } | null)?.owner_notify_phone;
    const sanitized = ownerPhone ? sanitizePhoneForMeta(ownerPhone) : null;
    if (sanitized && isValidE164(sanitized)) {
      const client = await getWhatsAppClient(db, { businessId });
      await sendTextMessage({
        phoneNumberId: client.phoneNumberId,
        accessToken: client.token,
        to: sanitized,
        text: interpolated,
      });
      return;
    }
    await writeAuditLog(db, {
      actorUserId: null,
      actorEmail: null,
      actorRole: "system",
      action: "flow.notify_owner",
      businessId,
      targetType: "contact",
      targetId: run.contact_id,
      metadata: { text: interpolated, flow_run_id: run.id, node_key: node.node_key },
    });
  } catch (err) {
    console.error("[flows] executeNotifyOwner failed:", err instanceof Error ? err.message : err);
  }
}

/** `{{vars.x}}` and `{{contact.x}}` interpolation — a superset of the
 *  engine's own `interpolateVars` (vars-only), used by notify_owner
 *  which also needs the contact's own fields. */
export function interpolateTemplateVars(
  template: string,
  vars: Record<string, unknown>,
  contact: Record<string, unknown> | null,
): string {
  if (!template) return "";
  return template.replace(/\{\{(vars|contact)\.([a-zA-Z0-9_]+)\}\}/g, (_, scope, key) => {
    const source = scope === "contact" ? contact : vars;
    const v = source?.[key];
    return v === undefined || v === null ? "" : String(v);
  });
}

export async function executeScheduleTemplate(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  businessId: string,
  now: Date = new Date(),
): Promise<void> {
  const cfg = node.config as unknown as ScheduleTemplateNodeConfig;
  const runAt = await resolveScheduleRunAt(db, cfg, run.vars, now);
  if (!runAt) return; // malformed config — logged by the caller as node_entered only
  const variables: Record<string, unknown> = {};
  for (const key of cfg.variables_from_collected ?? []) {
    if (key in run.vars) variables[key] = run.vars[key];
  }
  await db.from("flow_scheduled_jobs").insert({
    business_id: businessId,
    flow_run_id: run.id,
    contact_id: run.contact_id,
    kind: "schedule_template",
    payload: { template_key: cfg.template_key, variables },
    run_at: runAt.toISOString(),
  });
}

export async function resolveScheduleRunAt(
  db: AdminClient,
  cfg: ScheduleTemplateNodeConfig,
  vars: Record<string, unknown>,
  now: Date,
): Promise<Date | null> {
  if (cfg.after) {
    const ms = (cfg.after.days ?? 0) * 86400000 + (cfg.after.hours ?? 0) * 3600000;
    return new Date(now.getTime() + ms);
  }
  if (cfg.at_collected_date_offset) {
    const raw = vars[cfg.at_collected_date_offset.field];
    if (typeof raw !== "string") return null;
    const base = new Date(raw);
    if (Number.isNaN(base.getTime())) return null;
    return new Date(base.getTime() + cfg.at_collected_date_offset.days * 86400000);
  }
  return null;
}

/**
 * `wait` suspends the run and schedules a job; returns the job id so
 * the engine can log it. Any inbound reply while waiting cancels the
 * job (see cancelPendingWaitJob in scheduled-jobs.ts) rather than
 * firing it late alongside the customer's own message.
 */
export async function scheduleWaitJob(
  db: AdminClient,
  run: FlowRunRow,
  node: FlowNodeRow,
  businessId: string,
  now: Date = new Date(),
): Promise<void> {
  const cfg = node.config as unknown as WaitNodeConfig;
  await db.from("flow_scheduled_jobs").insert({
    business_id: businessId,
    flow_run_id: run.id,
    contact_id: run.contact_id,
    kind: "wait",
    payload: { next_node_key: cfg.next_node_key },
    run_at: new Date(now.getTime() + cfg.minutes * 60 * 1000).toISOString(),
  });
}

// ============================================================
// collect_input validation (INDUSTRY_FLOW_PACKS.md B1) — pure, no DB.
// ============================================================

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9]{7,15}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validateCollectedInput(
  cfg: Pick<CollectInputNodeConfig, "validation" | "regex" | "choices">,
  rawValue: string,
): { ok: true; value: string } | { ok: false } {
  const value = rawValue.trim();
  if (!value) return { ok: false };
  switch (cfg.validation) {
    case "number":
      return Number.isFinite(Number(value)) ? { ok: true, value } : { ok: false };
    case "email":
      return EMAIL_RE.test(value) ? { ok: true, value } : { ok: false };
    case "phone":
      return PHONE_RE.test(value) ? { ok: true, value } : { ok: false };
    case "date":
      return DATE_RE.test(value) ? { ok: true, value } : { ok: false };
    case "time":
      return TIME_RE.test(value) ? { ok: true, value } : { ok: false };
    case "choice": {
      const hit = (cfg.choices ?? []).find((c) => c.toLowerCase() === value.toLowerCase());
      return hit ? { ok: true, value: hit } : { ok: false };
    }
    case "regex":
      try {
        return cfg.regex && new RegExp(cfg.regex).test(value) ? { ok: true, value } : { ok: false };
      } catch {
        return { ok: false };
      }
    case "text":
    case "any":
    default:
      return { ok: true, value };
  }
}
