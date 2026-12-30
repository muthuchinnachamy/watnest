/**
 * D2's "edit texts per language (not the structure)": which fields of
 * a pack step the owner may override, matched 1:1 to apply-pack.ts's
 * OVERRIDABLE_TEXT_KEYS (the *compiled* flow_nodes.config field name —
 * "text"/"prompt_text"/"caption"/"button_label"/"retry_text" — which
 * is not always the pack step's own field name; collect_input's
 * `prompt` compiles to `prompt_text`, see compile-pack-step.ts).
 * Nested text (button/list-row titles) isn't in OVERRIDABLE_TEXT_KEYS
 * either, so it isn't editable here — that would be a structure edit.
 *
 * Known v1 gap, flagged in STATUS.md: an override is ONE value for
 * every language (apply-pack.ts's applyEditedTexts replaces the whole
 * field, i18n map included, with a single string) — not yet one
 * override per language. This module's `applyEditedTextsToFlow` is
 * for the client-side live preview (ChatSimulator), mirroring exactly
 * what the engine will show once applied.
 */

import type { PackFlow, PackStep } from "@/lib/flows/pack-schema";

export type OverridableConfigKey = "text" | "prompt_text" | "caption" | "button_label" | "retry_text";

export interface EditableField {
  configKey: OverridableConfigKey;
  label: string;
  value: string | Record<string, string>;
}

export function editableFieldsForStep(step: PackStep): EditableField[] {
  switch (step.type) {
    case "send_text":
      return [{ configKey: "text", label: "Message", value: step.text }];
    case "send_media":
      return step.caption !== undefined ? [{ configKey: "caption", label: "Caption", value: step.caption }] : [];
    case "buttons":
      return [{ configKey: "text", label: "Message", value: step.text }];
    case "list":
      return [
        { configKey: "text", label: "Message", value: step.text },
        { configKey: "button_label", label: "List button label", value: step.button_label },
      ];
    case "collect_input": {
      const fields: EditableField[] = [{ configKey: "prompt_text", label: "Prompt", value: step.prompt }];
      if (step.retry_text !== undefined) fields.push({ configKey: "retry_text", label: "Retry message", value: step.retry_text });
      return fields;
    }
    case "notify_owner":
      return [{ configKey: "text", label: "Owner notification", value: step.text }];
    case "handover_to_staff":
      return [{ configKey: "text", label: "Message before handoff", value: step.text }];
    case "end":
      return step.text !== undefined ? [{ configKey: "text", label: "Closing message", value: step.text }] : [];
    default:
      return [];
  }
}

/** Overlays `editedTexts` (keyed "<nodeKey>.<configKey>") onto a
 *  pack's own step list, for the live preview only — writing the
 *  override through for real happens via apply-pack.ts / the
 *  business-flows texts route, not here. */
export function applyEditedTextsToFlow(flow: PackFlow, editedTexts: Record<string, string>): PackFlow {
  return {
    ...flow,
    steps: flow.steps.map((step) => overlayStep(step, editedTexts)),
  };
}

function overlayStep(step: PackStep, editedTexts: Record<string, string>): PackStep {
  const fields = editableFieldsForStep(step);
  if (fields.length === 0) return step;
  let next: PackStep = step;
  for (const field of fields) {
    const override = editedTexts[`${step.id}.${field.configKey}`];
    if (override === undefined) continue;
    next = setStepField(next, field.configKey, override);
  }
  return next;
}

function setStepField(step: PackStep, configKey: OverridableConfigKey, value: string): PackStep {
  switch (step.type) {
    case "send_text":
      return configKey === "text" ? { ...step, text: value } : step;
    case "send_media":
      return configKey === "caption" ? { ...step, caption: value } : step;
    case "buttons":
      return configKey === "text" ? { ...step, text: value } : step;
    case "list":
      if (configKey === "text") return { ...step, text: value };
      if (configKey === "button_label") return { ...step, button_label: value };
      return step;
    case "collect_input":
      if (configKey === "prompt_text") return { ...step, prompt: value };
      if (configKey === "retry_text") return { ...step, retry_text: value };
      return step;
    case "notify_owner":
      return configKey === "text" ? { ...step, text: value } : step;
    case "handover_to_staff":
      return configKey === "text" ? { ...step, text: value } : step;
    case "end":
      return configKey === "text" ? { ...step, text: value } : step;
    default:
      return step;
  }
}
