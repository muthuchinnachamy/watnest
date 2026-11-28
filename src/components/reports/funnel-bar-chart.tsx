import { EmptyState } from '@/components/dashboard/empty-state'

export interface FunnelStage {
  label: string
  value: number
}

/** T9 item 2's "broadcast funnel sent → delivered → read → clicked → redeemed" bar chart. */
export function FunnelBarChart({ stages }: { stages: FunnelStage[] }) {
  const max = Math.max(1, ...stages.map((s) => s.value))
  const allZero = stages.every((s) => s.value === 0)

  if (allZero) {
    return <EmptyState title="No broadcasts in this period" hint="Send a broadcast to see the funnel." />
  }

  return (
    <div className="flex flex-col gap-3">
      {stages.map((stage) => (
        <div key={stage.label}>
          <div className="mb-1 flex items-center justify-between text-sm">
            <span className="text-slate-400">{stage.label}</span>
            <span className="font-medium tabular-nums text-white">{stage.value.toLocaleString()}</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${Math.max(2, (stage.value / max) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}
