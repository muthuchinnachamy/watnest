import { supabaseAdmin } from './admin-client'
import { resolveFallbackPolicy } from './fallback'

/**
 * Sweep abandoned active flow runs. Shared by the legacy GET
 * /api/flows/cron route and the newer POST /api/cron/flows route so
 * both call the exact same sweep instead of drifting.
 *
 * Reads each active run's parent-flow `fallback_policy.on_timeout_hours`
 * to compute the staleness cutoff (default 24h), then marks any run
 * past its cutoff as `timed_out`. Writes a matching `flow_run_events`
 * row for the audit trail. Without this sweep, a customer who
 * abandons a flow mid-conversation keeps a row in
 * `idx_one_active_run_per_contact` (the partial unique index on
 * `flow_runs WHERE status='active'`) forever — blocking any new
 * triggers for them.
 */
export async function runFlowsCron(now: Date = new Date()): Promise<{ swept: number }> {
  const admin = supabaseAdmin()

  const { data: runs, error } = await admin
    .from('flow_runs')
    .select('id, flow_id, user_id, contact_id, last_advanced_at, flows ( fallback_policy )')
    .eq('status', 'active')

  if (error) throw new Error(error.message)
  if (!runs?.length) return { swept: 0 }

  type Row = {
    id: string
    flow_id: string
    user_id: string
    contact_id: string | null
    last_advanced_at: string
    flows: { fallback_policy: unknown } | { fallback_policy: unknown }[] | null
  }

  let swept = 0
  for (const r of runs as Row[]) {
    const flowsField = Array.isArray(r.flows) ? r.flows[0] : r.flows
    const policy = resolveFallbackPolicy(flowsField?.fallback_policy ?? null)
    const lastAdvanced = new Date(r.last_advanced_at)
    const ageHours = (now.getTime() - lastAdvanced.getTime()) / (1000 * 60 * 60)
    if (ageHours < policy.on_timeout_hours) continue

    const { data: updated } = await admin
      .from('flow_runs')
      .update({ status: 'timed_out', ended_at: now.toISOString(), end_reason: 'stale_sweep' })
      .eq('id', r.id)
      .eq('status', 'active')
      .select('id')

    if (Array.isArray(updated) && updated.length > 0) {
      await admin.from('flow_run_events').insert({
        flow_run_id: r.id,
        event_type: 'timeout',
        payload: { age_hours: Math.round(ageHours * 10) / 10, policy_hours: policy.on_timeout_hours },
      })
      swept += 1
    }
  }

  return { swept }
}
