import { EmptyState } from '@/components/dashboard/empty-state'

const VB_W = 760
const VB_H = 160
const PADDING = { top: 10, right: 10, bottom: 20, left: 10 }

/** T9 item 2's "opt-ins per day" line chart. */
export function OptInsLineChart({ series }: { series: { date: string; count: number }[] }) {
  if (series.length === 0 || series.every((p) => p.count === 0)) {
    return <EmptyState title="No new opt-ins in this period" />
  }

  const max = Math.max(1, ...series.map((p) => p.count))
  const innerW = VB_W - PADDING.left - PADDING.right
  const innerH = VB_H - PADDING.top - PADDING.bottom
  const stepX = series.length > 1 ? innerW / (series.length - 1) : 0

  const points = series.map((p, i) => {
    const x = PADDING.left + i * stepX
    const y = PADDING.top + innerH - (p.count / max) * innerH
    return { x, y, ...p }
  })
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')

  // Thin out date labels so they don't overlap on a 30-day month.
  const labelEvery = Math.max(1, Math.ceil(series.length / 8))

  return (
    <svg viewBox={`0 0 ${VB_W} ${VB_H}`} className="h-40 w-full" preserveAspectRatio="none">
      <path d={path} fill="none" stroke="var(--color-primary)" strokeWidth={2} />
      {points.map((p) => (
        <circle key={p.date} cx={p.x} cy={p.y} r={2.5} fill="var(--color-primary)" />
      ))}
      {points.map((p, i) =>
        i % labelEvery === 0 ? (
          <text key={p.date} x={p.x} y={VB_H - 4} fontSize={10} fill="currentColor" className="text-slate-500" textAnchor="middle">
            {p.date.slice(5)}
          </text>
        ) : null,
      )}
    </svg>
  )
}
