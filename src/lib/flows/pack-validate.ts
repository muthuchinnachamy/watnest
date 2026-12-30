/**
 * Structural validation for a pack flow definition
 * (pack-schema.ts's PackFlow), beyond what zod's shape checks already
 * cover (button/list row counts, required fields). Mirrors
 * src/lib/flows/validate.ts's job for hand-built flows: every
 * next/goto target must resolve, every step must be reachable from
 * the implicit entry (steps[0]), and every ENABLED language
 * (src/lib/i18n/languages.ts) must have real text — a DISABLED
 * language is allowed a NEEDS_REVIEW placeholder instead of being
 * required to have real text (INDUSTRY_FLOW_PACKS.md's language
 * rule).
 */

import { ENABLED_LANGUAGE_CODES, NEEDS_REVIEW_PREFIX } from "@/lib/i18n/languages";
import type { PackFlow, PackStep } from "./pack-schema";

export interface ValidationIssue {
  path: string;
  message: string;
}

function stepNextTargets(step: PackStep): string[] {
  switch (step.type) {
    case "send_text":
    case "collect_input":
    case "set_lead":
    case "wait":
    case "schedule_template":
      return [step.next];
    case "buttons":
      return step.options.map((o) => o.next);
    case "list":
      return step.rows.map((r) => r.next);
    case "send_media":
      return [step.next];
    case "show_catalog":
    case "send_offer":
    case "tag_contact":
    case "notify_owner":
      return step.next ? [step.next] : [];
    case "goto":
      return [step.step_id];
    case "handover_to_staff":
    case "end":
      return [];
  }
}

function collectTextFields(step: PackStep): (string | Record<string, string>)[] {
  switch (step.type) {
    case "send_text":
      return [step.text];
    case "send_media":
      return step.caption ? [step.caption] : [];
    case "buttons":
      return [step.text, ...step.options.map((o) => o.title)];
    case "list":
      return [
        step.text,
        step.button_label,
        ...step.rows.map((r) => r.title),
        ...step.rows.filter((r) => r.description).map((r) => r.description as string | Record<string, string>),
      ];
    case "collect_input":
      return [step.prompt, ...(step.retry_text ? [step.retry_text] : [])];
    case "notify_owner":
    case "handover_to_staff":
      return [step.text];
    case "end":
      return step.text ? [step.text] : [];
    default:
      return [];
  }
}

function checkLanguageCoverage(
  text: string | Record<string, string>,
  path: string,
  issues: ValidationIssue[],
): void {
  if (typeof text === "string") return; // plain string covers every language the same way
  for (const code of ENABLED_LANGUAGE_CODES) {
    const v = text[code];
    if (!v || v.startsWith(NEEDS_REVIEW_PREFIX)) {
      issues.push({ path, message: `missing text for enabled language '${code}'` });
    }
  }
}

export function validatePackFlow(flow: PackFlow): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const stepIds = new Set(flow.steps.map((s) => s.id));

  for (const step of flow.steps) {
    for (const target of stepNextTargets(step)) {
      if (!stepIds.has(target)) {
        issues.push({ path: `${flow.key}.${step.id}`, message: `next/goto target '${target}' does not exist` });
      }
    }
    for (const text of collectTextFields(step)) {
      checkLanguageCoverage(text, `${flow.key}.${step.id}`, issues);
    }
  }
  checkLanguageCoverage(flow.name, `${flow.key}.name`, issues);
  if (flow.description) checkLanguageCoverage(flow.description, `${flow.key}.description`, issues);

  // Reachability from steps[0] (the implicit entry).
  const reachable = new Set<string>();
  const queue = [flow.steps[0]?.id].filter((id): id is string => Boolean(id));
  const byId = new Map(flow.steps.map((s) => [s.id, s]));
  while (queue.length) {
    const id = queue.shift()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    const step = byId.get(id);
    if (!step) continue;
    for (const target of stepNextTargets(step)) {
      if (byId.has(target)) queue.push(target);
    }
  }
  for (const step of flow.steps) {
    if (!reachable.has(step.id)) {
      issues.push({ path: `${flow.key}.${step.id}`, message: "unreachable step" });
    }
  }

  return issues;
}
