/**
 * Compiles one pack-authored step (pack-schema.ts's PackStep) into
 * the (node_type, config) shape a `flow_nodes` row stores. Split out
 * of apply-pack.ts so the mapping itself — the part most likely to
 * need a case added when a 6th pack needs a step tweak — is a small,
 * dependency-free, table-driven function on its own.
 *
 * `handover_to_staff` and `end { text }` both need to send the
 * customer text AND terminate — `handoff`/`end` node types don't
 * carry a customer-facing text field themselves (they're pure
 * state-transition nodes). Rather than widen those node types' config
 * shape (and engine.ts's executors) for one field each, both compile
 * to TWO flow_nodes rows chained by a synthetic id: the caller-
 * visible `step.id` becomes a `send_message`, chained into
 * `${step.id}__terminal`, which does the actual handoff/end. Nothing
 * else ever addresses the synthetic id since it's never a valid
 * `next`/`goto` target in the authored schema.
 */

import type { PackStep } from "./pack-schema";
import type { FlowNodeConfig } from "./types";

export interface CompiledNode {
  node_key: string;
  node_type: FlowNodeConfig["node_type"];
  config: Record<string, unknown>;
}

export interface TagResolver {
  (tagName: string): Promise<string>;
}

/** `next` is optional on a few auto-advancing step types (the author
 *  may be fine with the flow just stopping there). An auto-advancing
 *  node_type always needs SOME next_node_key though — pointing it at
 *  itself would loop, so a missing `next` chains to a synthetic `end`
 *  node instead, same pattern as handover_to_staff/end's own
 *  synthetic terminal below. */
function terminalOrNext(stepId: string, next: string | undefined): { nextKey: string; extra: CompiledNode[] } {
  if (next) return { nextKey: next, extra: [] };
  const terminalKey = `${stepId}__terminal`;
  return { nextKey: terminalKey, extra: [{ node_key: terminalKey, node_type: "end", config: {} }] };
}

export async function compilePackStep(
  step: PackStep,
  resolveTagId: TagResolver,
): Promise<CompiledNode[]> {
  switch (step.type) {
    case "send_text":
      return [{ node_key: step.id, node_type: "send_message", config: { text: step.text, next_node_key: step.next } }];
    case "send_media":
      return [
        {
          node_key: step.id,
          node_type: "send_media",
          config: {
            media_type: step.media_type,
            asset_url: step.asset_key,
            caption: step.caption,
            next_node_key: step.next,
          },
        },
      ];
    case "buttons":
      return [
        {
          node_key: step.id,
          node_type: "send_buttons",
          config: {
            text: step.text,
            buttons: step.options.map((o) => ({ reply_id: o.id, title: o.title, next_node_key: o.next })),
          },
        },
      ];
    case "list":
      return [
        {
          node_key: step.id,
          node_type: "send_list",
          config: {
            text: step.text,
            button_label: step.button_label,
            sections: [
              {
                rows: step.rows.map((r) => ({
                  reply_id: r.id,
                  title: r.title,
                  description: r.description,
                  next_node_key: r.next,
                })),
              },
            ],
          },
        },
      ];
    case "show_catalog": {
      const { nextKey, extra } = terminalOrNext(step.id, step.next);
      return [
        { node_key: step.id, node_type: "show_catalog", config: { category: step.category, next_node_key: nextKey } },
        ...extra,
      ];
    }
    case "send_offer": {
      const { nextKey, extra } = terminalOrNext(step.id, step.next);
      return [
        { node_key: step.id, node_type: "send_offer", config: { offer_key: step.offer_key, next_node_key: nextKey } },
        ...extra,
      ];
    }
    case "collect_input":
      return [
        {
          node_key: step.id,
          node_type: "collect_input",
          config: {
            prompt_text: step.prompt,
            var_key: step.field,
            validation: step.validation,
            choices: step.choices,
            regex: step.regex,
            retry_text: step.retry_text,
            max_retries: step.max_retries,
            next_node_key: step.next,
          },
        },
      ];
    case "tag_contact": {
      const tag_id = await resolveTagId(step.tag);
      const { nextKey, extra } = terminalOrNext(step.id, step.next);
      return [
        { node_key: step.id, node_type: "set_tag", config: { mode: "add", tag_id, next_node_key: nextKey } },
        ...extra,
      ];
    }
    case "set_lead":
      return [
        {
          node_key: step.id,
          node_type: "set_lead",
          config: {
            stage: step.stage,
            source: step.source,
            fields_from_collected: step.fields_from_collected,
            next_node_key: step.next,
          },
        },
      ];
    case "wait":
      return [{ node_key: step.id, node_type: "wait", config: { minutes: step.minutes, next_node_key: step.next } }];
    case "notify_owner": {
      const { nextKey, extra } = terminalOrNext(step.id, step.next);
      return [
        { node_key: step.id, node_type: "notify_owner", config: { text: step.text, next_node_key: nextKey } },
        ...extra,
      ];
    }
    case "schedule_template":
      return [
        {
          node_key: step.id,
          node_type: "schedule_template",
          config: {
            template_key: step.template_key,
            after: step.after,
            at_collected_date_offset: step.at_collected_date_offset,
            variables_from_collected: step.variables_from_collected,
            next_node_key: step.next,
          },
        },
      ];
    case "goto":
      return [{ node_key: step.id, node_type: "start", config: { next_node_key: step.step_id } }];
    case "handover_to_staff": {
      const terminalKey = `${step.id}__terminal`;
      return [
        { node_key: step.id, node_type: "send_message", config: { text: step.text, next_node_key: terminalKey } },
        { node_key: terminalKey, node_type: "handoff", config: {} },
      ];
    }
    case "end": {
      if (!step.text) {
        return [{ node_key: step.id, node_type: "end", config: {} }];
      }
      const terminalKey = `${step.id}__terminal`;
      return [
        { node_key: step.id, node_type: "send_message", config: { text: step.text, next_node_key: terminalKey } },
        { node_key: terminalKey, node_type: "end", config: {} },
      ];
    }
  }
}
