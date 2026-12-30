/**
 * Pure, DB-free, no-network simulator for Part D1's "chat simulator"
 * preview: walks a pack's own `PackFlow` (the pre-compiled author-time
 * step list from pack-schema.ts, not the compiled `flow_nodes` rows
 * apply-pack.ts writes) so a preview never touches Supabase or sends
 * a real WhatsApp message. Safe to import from a client component —
 * no server-only dependency.
 *
 * Auto-advancing step types (send_text, send_media, send_offer,
 * tag_contact, set_lead, wait, notify_owner, schedule_template, goto)
 * are walked through in one call and each emits a transcript bubble;
 * the walk stops at an interactive step (buttons, list, collect_input)
 * or a terminal one (end, handover_to_staff, or an optional `next`
 * left unset).
 */

import type { PackFlow, PackStep } from "@/lib/flows/pack-schema";
import { resolveI18nText } from "@/lib/i18n/languages";
import type { PackOfferSpec } from "./types";

const MAX_STEPS = 200;

export interface SimBubble {
  from: "bot" | "owner" | "system";
  kind: "text" | "media" | "buttons" | "list" | "catalog";
  text?: string;
  mediaType?: "image" | "video" | "document";
  buttons?: { id: string; title: string }[];
  listButtonLabel?: string;
  listRows?: { id: string; title: string; description?: string }[];
  choices?: string[];
}

export interface SimState {
  stepId: string | null;
  vars: Record<string, string>;
  awaitingField?: string;
  done: boolean;
}

export interface SimStepResult {
  bubbles: SimBubble[];
  state: SimState;
}

function findStep(flow: PackFlow, id: string): PackStep | undefined {
  return flow.steps.find((s) => s.id === id);
}

function tr(value: string | Record<string, string>, lang: string): string {
  return resolveI18nText(value, lang);
}

function runFrom(flow: PackFlow, start: SimState, lang: string, offers: readonly PackOfferSpec[]): SimStepResult {
  const bubbles: SimBubble[] = [];
  let state = start;

  for (let i = 0; i < MAX_STEPS; i++) {
    if (state.stepId === null) {
      state = { ...state, done: true };
      return { bubbles, state };
    }
    const step = findStep(flow, state.stepId);
    if (!step) {
      state = { ...state, stepId: null, done: true };
      return { bubbles, state };
    }

    switch (step.type) {
      case "send_text":
        bubbles.push({ from: "bot", kind: "text", text: tr(step.text, lang) });
        state = { ...state, stepId: step.next };
        continue;
      case "send_media":
        bubbles.push({
          from: "bot",
          kind: "media",
          mediaType: step.media_type,
          text: step.caption ? tr(step.caption, lang) : undefined,
        });
        state = { ...state, stepId: step.next };
        continue;
      case "buttons":
        bubbles.push({
          from: "bot",
          kind: "buttons",
          text: tr(step.text, lang),
          buttons: step.options.map((o) => ({ id: o.id, title: tr(o.title, lang) })),
        });
        return { bubbles, state: { ...state, awaitingField: undefined } };
      case "list":
        bubbles.push({
          from: "bot",
          kind: "list",
          text: tr(step.text, lang),
          listButtonLabel: tr(step.button_label, lang),
          listRows: step.rows.map((r) => ({
            id: r.id,
            title: tr(r.title, lang),
            description: r.description ? tr(r.description, lang) : undefined,
          })),
        });
        return { bubbles, state: { ...state, awaitingField: undefined } };
      case "show_catalog":
        bubbles.push({
          from: "system",
          kind: "catalog",
          text: step.category ? `Catalog: ${step.category}` : "Catalog (all categories)",
        });
        if (!step.next) {
          state = { ...state, stepId: null, done: true };
          return { bubbles, state };
        }
        state = { ...state, stepId: step.next };
        continue;
      case "send_offer": {
        const offer = offers.find((o) => o.key === step.offer_key);
        bubbles.push({
          from: "bot",
          kind: "text",
          text: offer ? `🎁 ${tr(offer.title, lang)} — ${tr(offer.discountText, lang)}` : `🎁 Offer: ${step.offer_key}`,
        });
        if (!step.next) {
          state = { ...state, stepId: null, done: true };
          return { bubbles, state };
        }
        state = { ...state, stepId: step.next };
        continue;
      }
      case "collect_input":
        bubbles.push({
          from: "bot",
          kind: "text",
          text: tr(step.prompt, lang),
          choices: step.validation === "choice" ? step.choices : undefined,
        });
        return { bubbles, state: { ...state, awaitingField: step.field } };
      case "tag_contact":
        bubbles.push({ from: "system", kind: "text", text: `🏷️ Tagged: ${step.tag}` });
        if (!step.next) {
          state = { ...state, stepId: null, done: true };
          return { bubbles, state };
        }
        state = { ...state, stepId: step.next };
        continue;
      case "set_lead":
        bubbles.push({ from: "system", kind: "text", text: `📋 Lead stage: ${step.stage ?? "(unchanged)"}` });
        state = { ...state, stepId: step.next };
        continue;
      case "wait":
        bubbles.push({ from: "system", kind: "text", text: `⏳ Waits ${step.minutes} min here` });
        state = { ...state, stepId: step.next };
        continue;
      case "notify_owner":
        bubbles.push({ from: "owner", kind: "text", text: tr(step.text, lang) });
        if (!step.next) {
          state = { ...state, stepId: null, done: true };
          return { bubbles, state };
        }
        state = { ...state, stepId: step.next };
        continue;
      case "schedule_template":
        bubbles.push({ from: "system", kind: "text", text: `🕐 Schedules template: ${step.template_key}` });
        state = { ...state, stepId: step.next };
        continue;
      case "goto":
        state = { ...state, stepId: step.step_id };
        continue;
      case "end":
        if (step.text) bubbles.push({ from: "bot", kind: "text", text: tr(step.text, lang) });
        state = { ...state, stepId: null, done: true };
        return { bubbles, state };
      case "handover_to_staff":
        bubbles.push({ from: "bot", kind: "text", text: tr(step.text, lang) });
        state = { ...state, stepId: null, done: true };
        return { bubbles, state };
    }
  }
  // A hand-authored pack looping via goto past MAX_STEPS is a pack bug,
  // not a preview-UI concern — surface it as "ended" rather than hang.
  return { bubbles, state: { ...state, stepId: null, done: true } };
}

export function startSimulation(flow: PackFlow, lang: string, offers: readonly PackOfferSpec[] = []): SimStepResult {
  return runFrom(flow, { stepId: flow.steps[0].id, vars: {}, done: false }, lang, offers);
}

export function resumeSimulation(
  flow: PackFlow,
  state: SimState,
  input: { value: string },
  lang: string,
  offers: readonly PackOfferSpec[] = [],
): SimStepResult {
  if (state.done || state.stepId === null) return { bubbles: [], state };
  const step = findStep(flow, state.stepId);
  if (!step) return { bubbles: [], state: { ...state, stepId: null, done: true } };

  let nextVars = state.vars;
  let nextId: string | null;

  if (step.type === "buttons") {
    nextId = step.options.find((o) => o.id === input.value)?.next ?? null;
  } else if (step.type === "list") {
    nextId = step.rows.find((r) => r.id === input.value)?.next ?? null;
  } else if (step.type === "collect_input") {
    nextVars = { ...state.vars, [step.field]: input.value };
    nextId = step.next;
  } else {
    return { bubbles: [], state };
  }

  if (nextId === null) return { bubbles: [], state: { ...state, stepId: null, done: true } };
  return runFrom(flow, { stepId: nextId, vars: nextVars, done: false }, lang, offers);
}
