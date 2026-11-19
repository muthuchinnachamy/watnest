"use client"

import { UserCheck } from 'lucide-react'
import type { OptInMetrics } from '@/lib/dashboard/types'
import { EmptyState } from './empty-state'
import { Skeleton } from './skeleton'

interface OptInBreakdownCardProps {
  data: OptInMetrics | null
  loading: boolean
}

const SOURCE_LABELS: Record<string, string> = {
  qr: 'QR / wa.me link',
  link: 'Opt-in link',
  keyword: 'Keyword (START/YES)',
  broadcast_yes: 'Replied YES to broadcast',
  import: 'CSV import',
  manual: 'Manual entry',
  bill: 'Printed on bill',
  referral: 'Referral',
}

function BreakdownList({
  title,
  counts,
  labels,
}: {
  title: string
  counts: Record<string, number>
  labels?: Record<string, string>
}) {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1])
  if (entries.length === 0) {
    return <p className="text-xs text-slate-500">No data yet</p>
  }
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-slate-400 uppercase tracking-wider">
        {title}
      </p>
      <ul className="space-y-1.5">
        {entries.map(([key, count]) => (
          <li key={key} className="flex items-center justify-between text-xs">
            <span className="truncate text-slate-300">{labels?.[key] ?? key}</span>
            <span className="text-slate-500 tabular-nums">{count}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function OptInBreakdownCard({ data, loading }: OptInBreakdownCardProps) {
  return (
    <section className="flex h-full flex-col rounded-xl border border-slate-800 bg-slate-900">
      <header className="border-b border-slate-800 px-5 py-4">
        <h2 className="text-sm font-semibold text-white">Opt-ins</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Contacts who&apos;ve agreed to receive offers on WhatsApp
        </p>
      </header>

      <div className="flex flex-1 flex-col gap-4 p-5">
        {loading || !data ? (
          <Skeleton className="h-40 w-full" />
        ) : data.totalOptedIn === 0 ? (
          <EmptyState
            icon={UserCheck}
            title="No opt-ins yet"
            hint="Share the opt-in QR standee (Settings → Opt-in QR) to start collecting consent."
          />
        ) : (
          <>
            <div className="flex items-end gap-6">
              <div>
                <p className="text-[28px] leading-none font-bold tabular-nums text-white">
                  {data.totalOptedIn.toLocaleString()}
                </p>
                <p className="mt-1 text-xs text-slate-500">Total opted-in</p>
              </div>
              <div>
                <p className="text-[28px] leading-none font-bold tabular-nums text-white">
                  +{data.newThisWeek.toLocaleString()}
                </p>
                <p className="mt-1 text-xs text-slate-500">New this week</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <BreakdownList title="By source" counts={data.bySource} labels={SOURCE_LABELS} />
              <BreakdownList title="By channel" counts={data.byChannel} />
            </div>
          </>
        )}
      </div>
    </section>
  )
}
