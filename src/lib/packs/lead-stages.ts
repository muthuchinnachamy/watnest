/**
 * Part D4's "changing stage to Won/Lost cancels pending follow-ups" —
 * every lead-business pack's own `leadStages` list (real-estate.ts,
 * restaurant-catering.ts, digital-marketing-agency.ts) already names
 * its terminal stages with these exact strings (restaurant-catering
 * uses "Completed" instead of "Won"). Kept as one small shared set
 * rather than per-pack config, since adding a stage-level "terminal"
 * flag to IndustryPackManifest would be a bigger schema change for
 * three fixed, already-agreed-on words.
 */
export const TERMINAL_LEAD_STAGES: ReadonlySet<string> = new Set(["Won", "Lost", "Completed"]);

export function isTerminalLeadStage(stage: string): boolean {
  return TERMINAL_LEAD_STAGES.has(stage);
}
