/**
 * T9 item 1: "Meta cost estimate ... rates in one config constant,
 * labelled 'estimate'". Meta's actual per-conversation pricing varies
 * by country/category and changes without notice — these are just
 * the rupee-per-message figures the spec asked to be pinned down
 * once, not a live rate from Meta.
 */
export const META_COST_ESTIMATE_INR = {
  marketingPerMessage: 0.8631,
  utilityPerMessage: 0.115,
} as const

export function estimateMetaCostInr(marketingCount: number, utilityCount: number): number {
  return (
    marketingCount * META_COST_ESTIMATE_INR.marketingPerMessage +
    utilityCount * META_COST_ESTIMATE_INR.utilityPerMessage
  )
}
