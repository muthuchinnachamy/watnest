import type { ReportMetrics } from './metrics'

export interface KpiComparison {
  value: number
  previousValue: number
  change: number
}

export interface ReportComparison {
  optIns: KpiComparison
  activeContacts: KpiComparison
  broadcasts: KpiComparison
  claims: KpiComparison
  redeemed: KpiComparison
  metaCostEstimateInr: KpiComparison
}

function kpi(value: number, previousValue: number): KpiComparison {
  return { value, previousValue, change: value - previousValue }
}

/** T9 item 1's "Comparison with the previous period (± change)" — the handful of KPI cards shown on /reports. */
export function compareReportMetrics(current: ReportMetrics, previous: ReportMetrics): ReportComparison {
  return {
    optIns: kpi(current.optIns.total, previous.optIns.total),
    activeContacts: kpi(current.activeContacts, previous.activeContacts),
    broadcasts: kpi(current.broadcasts.count, previous.broadcasts.count),
    claims: kpi(
      current.coupons.welcomeIssued + current.coupons.claimIssued,
      previous.coupons.welcomeIssued + previous.coupons.claimIssued,
    ),
    redeemed: kpi(
      current.coupons.welcomeRedeemed + current.coupons.claimRedeemed,
      previous.coupons.welcomeRedeemed + previous.coupons.claimRedeemed,
    ),
    metaCostEstimateInr: kpi(current.metaCostEstimateInr, previous.metaCostEstimateInr),
  }
}
