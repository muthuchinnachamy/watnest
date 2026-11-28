'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { UserPlus, Users, Radio, Ticket, CheckCircle2, Percent, IndianRupee, Printer, ShieldAlert } from 'lucide-react';
import { MetricCard } from '@/components/dashboard/metric-card';
import { SkeletonCard } from '@/components/dashboard/skeleton';
import { Button } from '@/components/ui/button';
import { OptInsLineChart } from '@/components/reports/opt-ins-line-chart';
import { FunnelBarChart } from '@/components/reports/funnel-bar-chart';
import type { ReportMetrics } from '@/lib/reports/metrics';
import type { ReportComparison } from '@/lib/reports/compare';

type RangeKey = 'this_month' | 'last_month' | 'this_week' | 'last_week' | 'custom';

interface ReportBroadcastRow {
  id: string;
  name: string;
  templateName: string;
  recipients: number;
  delivered: number;
  read: number;
  clicked: number;
  redeemed: number;
}

interface ReportResponse {
  period: { label: string; start: string; end: string };
  metrics: ReportMetrics;
  comparison: ReportComparison;
  broadcasts: ReportBroadcastRow[];
  optInsDaily: { date: string; count: number }[];
}

const RANGE_OPTIONS: { key: RangeKey; label: string }[] = [
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'this_week', label: 'This week' },
  { key: 'last_week', label: 'Last week' },
  { key: 'custom', label: 'Custom' },
];

function formatInr(v: number): string {
  return `₹${v.toFixed(2)}`;
}

function formatMinutes(mins: number | null): string {
  if (mins === null) return '—';
  if (mins < 60) return `${Math.round(mins)}m`;
  return `${Math.floor(mins / 60)}h ${Math.round(mins % 60)}m`;
}

function deltaLabel(change: number): string {
  if (change === 0) return 'No change vs previous period';
  const sign = change > 0 ? '+' : '';
  return `${sign}${change.toLocaleString()} vs previous period`;
}

/**
 * T9 item 2's /reports dashboard — owner + platform admin only
 * (enforced server-side by /api/reports via requireBusinessAccess;
 * the sidebar link itself is hidden from staff, see sidebar.tsx).
 * A platform admin reaches a specific business via
 * /reports?businessId=... from /admin/businesses/[id].
 */
export default function ReportsPage() {
  const searchParams = useSearchParams();
  const businessId = searchParams.get('businessId');

  const [range, setRange] = useState<RangeKey>('this_month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  // Issues the request only — never calls setState synchronously
  // itself (every update happens inside a .then/.catch/.finally
  // callback), so it's safe to call directly from the mount effect
  // below. The "show a fresh loading state" part is each call site's
  // job (the mount effect already starts with loading=true by
  // default; the range buttons/custom-range Apply below set it
  // explicitly, but from a click handler, not from an effect).
  const fetchReport = useCallback(
    (activeRange: RangeKey, start?: string, end?: string) => {
      const params = new URLSearchParams({ range: activeRange });
      if (businessId) params.set('businessId', businessId);
      if (activeRange === 'custom') {
        params.set('start', start ?? '');
        params.set('end', end ?? '');
      }
      fetch(`/api/reports?${params.toString()}`)
        .then(async (res) => {
          if (res.status === 403) {
            setForbidden(true);
            return;
          }
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error ?? `Request failed: ${res.status}`);
          }
          setData(await res.json());
          setError(null);
        })
        .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load report'))
        .finally(() => setLoading(false));
    },
    [businessId],
  );

  useEffect(() => {
    fetchReport('this_month');
    // Mount only — every later fetch is triggered directly from a
    // click handler (range buttons / custom-range Apply) below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleRangeClick(key: RangeKey) {
    setRange(key);
    if (key === 'custom') return; // waits for both dates, see handleApplyCustomRange
    setLoading(true);
    setError(null);
    fetchReport(key);
  }

  function handleApplyCustomRange() {
    if (!customStart || !customEnd) return;
    setLoading(true);
    setError(null);
    fetchReport('custom', customStart, customEnd);
  }

  if (forbidden) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <ShieldAlert className="size-8 text-slate-500" />
        <p className="text-sm text-slate-400">This page is restricted to the business owner and platform admins.</p>
      </div>
    );
  }

  const m = data?.metrics;
  const c = data?.comparison;
  const totalClaims = m ? m.coupons.welcomeIssued + m.coupons.claimIssued : 0;
  const totalRedeemed = m ? m.coupons.welcomeRedeemed + m.coupons.claimRedeemed : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl font-bold text-white">Results report</h1>
          <p className="mt-1 text-sm text-slate-400">{data ? data.period.label : 'Loading…'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => handleRangeClick(opt.key)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                range === opt.key ? 'bg-primary/10 text-primary' : 'text-slate-400 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
          {range === 'custom' && (
            <>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-sm text-white"
              />
              <span className="text-slate-500">–</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-sm text-white"
              />
              <Button
                variant="outline"
                size="sm"
                onClick={handleApplyCustomRange}
                disabled={!customStart || !customEnd}
                className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
              >
                Apply
              </Button>
            </>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.print()}
            className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
          >
            <Printer className="size-3.5" />
            Print
          </Button>
        </div>
      </div>

      {/* Print-only header — the period picker above is hidden when printing. */}
      <div className="hidden print:block">
        <h1 className="text-xl font-bold text-black">Results report — {data?.period.label}</h1>
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {loading || !m || !c ? (
          Array.from({ length: 7 }).map((_, i) => <SkeletonCard key={i} />)
        ) : (
          <>
            <MetricCard
              title="New opt-ins"
              value={m.optIns.total.toLocaleString()}
              icon={UserPlus}
              delta={{ sign: c.optIns.change, label: deltaLabel(c.optIns.change) }}
            />
            <MetricCard
              title="Active contacts"
              value={m.activeContacts.toLocaleString()}
              icon={Users}
              delta={{ sign: c.activeContacts.change, label: deltaLabel(c.activeContacts.change) }}
            />
            <MetricCard
              title="Broadcasts sent"
              value={m.broadcasts.count.toLocaleString()}
              icon={Radio}
              delta={{ sign: c.broadcasts.change, label: deltaLabel(c.broadcasts.change) }}
            />
            <MetricCard
              title="Claims"
              value={totalClaims.toLocaleString()}
              icon={Ticket}
              delta={{ sign: c.claims.change, label: deltaLabel(c.claims.change) }}
            />
            <MetricCard
              title="Redeemed"
              value={totalRedeemed.toLocaleString()}
              icon={CheckCircle2}
              delta={{ sign: c.redeemed.change, label: deltaLabel(c.redeemed.change) }}
            />
            <MetricCard
              title="Redemption rate"
              value={`${m.coupons.redemptionRatePct.toFixed(1)}%`}
              icon={Percent}
              subtitle={`${totalRedeemed} of ${totalClaims} claimed`}
            />
            <MetricCard
              title="Est. Meta cost"
              value={formatInr(m.metaCostEstimateInr)}
              icon={IndianRupee}
              subtitle={`${c.metaCostEstimateInr.change >= 0 ? '+' : ''}${formatInr(c.metaCostEstimateInr.change)} vs previous period`}
            />
          </>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 print:border-slate-300">
          <h3 className="text-sm font-semibold text-white">Opt-ins per day</h3>
          <div className="mt-4">
            {loading || !data ? <SkeletonCard className="h-40 border-none p-0" /> : <OptInsLineChart series={data.optInsDaily} />}
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 print:border-slate-300">
          <h3 className="text-sm font-semibold text-white">Broadcast funnel</h3>
          <div className="mt-4">
            {loading || !m ? (
              <SkeletonCard className="h-40 border-none p-0" />
            ) : (
              <FunnelBarChart
                stages={[
                  { label: 'Sent', value: m.broadcasts.sent },
                  { label: 'Delivered', value: m.broadcasts.delivered },
                  { label: 'Read', value: m.broadcasts.read },
                  { label: 'Clicked', value: data?.broadcasts.reduce((s, b) => s + b.clicked, 0) ?? 0 },
                  { label: 'Redeemed', value: data?.broadcasts.reduce((s, b) => s + b.redeemed, 0) ?? 0 },
                ]}
              />
            )}
          </div>
        </div>
      </div>

      {!loading && m && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 print:border-slate-300">
            <h3 className="text-sm font-semibold text-white">Opt-ins by source</h3>
            <ul className="mt-3 space-y-1.5 text-sm">
              {Object.entries(m.optIns.bySource).length === 0 ? (
                <li className="text-slate-500">No new opt-ins in this period.</li>
              ) : (
                Object.entries(m.optIns.bySource).map(([source, count]) => (
                  <li key={source} className="flex items-center justify-between text-slate-300">
                    <span className="capitalize">{source}</span>
                    <span className="tabular-nums text-white">{count}</span>
                  </li>
                ))
              )}
            </ul>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 print:border-slate-300">
            <h3 className="text-sm font-semibold text-white">Inbox</h3>
            <ul className="mt-3 space-y-1.5 text-sm text-slate-300">
              <li className="flex items-center justify-between">
                <span>Inbound messages</span>
                <span className="tabular-nums text-white">{m.inbox.inboundMessages}</span>
              </li>
              <li className="flex items-center justify-between">
                <span>Conversations</span>
                <span className="tabular-nums text-white">{m.inbox.conversations}</span>
              </li>
              <li className="flex items-center justify-between">
                <span>Median first reply time</span>
                <span className="tabular-nums text-white">{formatMinutes(m.inbox.medianFirstReplyMinutes)}</span>
              </li>
              <li className="flex items-center justify-between">
                <span>Opt-outs</span>
                <span className="tabular-nums text-white">{m.optOuts}</span>
              </li>
            </ul>
            {m.broadcasts.topFailureReasons.length > 0 && (
              <>
                <h4 className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Top failure reasons</h4>
                <ul className="mt-2 space-y-1 text-sm text-slate-300">
                  {m.broadcasts.topFailureReasons.map((r) => (
                    <li key={r.reason} className="flex items-center justify-between">
                      <span className="truncate">{r.reason}</span>
                      <span className="tabular-nums text-white">{r.count}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 print:border-slate-300">
        <h3 className="text-sm font-semibold text-white">Broadcasts in this period</h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-slate-500">
                <th className="py-2 pr-4 font-medium">Broadcast</th>
                <th className="py-2 pr-4 font-medium">Template</th>
                <th className="py-2 pr-4 font-medium">Recipients</th>
                <th className="py-2 pr-4 font-medium">Delivered</th>
                <th className="py-2 pr-4 font-medium">Read</th>
                <th className="py-2 pr-4 font-medium">Clicked</th>
                <th className="py-2 pr-4 font-medium">Redeemed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {!data || data.broadcasts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    No broadcasts in this period.
                  </td>
                </tr>
              ) : (
                data.broadcasts.map((b) => (
                  <tr key={b.id} className="text-slate-300">
                    <td className="py-2 pr-4 text-white">{b.name}</td>
                    <td className="py-2 pr-4">{b.templateName}</td>
                    <td className="py-2 pr-4 tabular-nums">{b.recipients}</td>
                    <td className="py-2 pr-4 tabular-nums">{b.delivered}</td>
                    <td className="py-2 pr-4 tabular-nums">{b.read}</td>
                    <td className="py-2 pr-4 tabular-nums">{b.clicked}</td>
                    <td className="py-2 pr-4 tabular-nums">{b.redeemed}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
