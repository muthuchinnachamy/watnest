'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Loader2, ShieldAlert } from 'lucide-react';

interface DashboardData {
  totals: {
    businesses_by_status: Record<string, number>;
    businesses_by_plan: Record<string, number>;
    messages_today: number;
    messages_7d: number;
    broadcasts_today: number;
    active_businesses_7d: number;
    errors_24h: number;
  };
  needs_attention: {
    disconnected_numbers: { business_id: string; display_phone: string | null; status: string; businesses: { name: string } | null }[];
    template_rejects: { id: string; name: string; business_id: string; businesses: { name: string } | null }[];
    suspended: { id: string; name: string }[];
    stale_invites: { id: string; email: string; business_id: string; created_at: string; businesses: { name: string } | null }[];
  };
  latest_signups: { id: string; name: string; plan: string; status: string; created_at: string }[];
}

function StatTile({ label, value }: { label: string; value: number | string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-slate-400">{label}</p>
        <p className="mt-1 text-2xl font-bold text-white">{value}</p>
      </CardContent>
    </Card>
  );
}

/**
 * Platform-admin home (P0 admin/client management Part F item 3) —
 * totals + "needs attention" + latest signups. Businesses/leads/
 * errors already have their own dedicated pages; this is the
 * overview that links out to them, not a replacement.
 */
export default function AdminDashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const res = await fetch('/api/admin/dashboard');
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? `Request failed: ${res.status}`);
        return;
      }
      setData(await res.json());
    })();
  }, []);

  if (forbidden) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <ShieldAlert className="size-8 text-slate-500" />
        <p className="text-sm text-slate-400">This page is restricted to platform admins.</p>
      </div>
    );
  }
  if (error) {
    return <p className="py-10 text-center text-sm text-red-400">{error}</p>;
  }
  if (!data) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="size-6 animate-spin text-slate-500" />
      </div>
    );
  }

  const { totals, needs_attention, latest_signups } = data;
  const attentionCount =
    needs_attention.disconnected_numbers.length +
    needs_attention.template_rejects.length +
    needs_attention.suspended.length +
    needs_attention.stale_invites.length;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-white">Admin dashboard</h1>
        <p className="mt-1 text-sm text-slate-400">Platform-wide totals and what needs attention right now.</p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Active businesses" value={(totals.businesses_by_status.active ?? 0) + (totals.businesses_by_status.trial ?? 0)} />
        <StatTile label="Suspended" value={totals.businesses_by_status.suspended ?? 0} />
        <StatTile label="Messages today" value={totals.messages_today} />
        <StatTile label="Messages (7d)" value={totals.messages_7d} />
        <StatTile label="Broadcasts today" value={totals.broadcasts_today} />
        <StatTile label="Active in last 7d" value={totals.active_businesses_7d} />
        <StatTile label="Errors (24h)" value={totals.errors_24h} />
        <StatTile label="Total businesses" value={Object.values(totals.businesses_by_status).reduce((a, b) => a + b, 0)} />
      </div>

      <div>
        <div className="mb-3 flex items-center gap-2">
          <h2 className="text-lg font-semibold text-white">Needs attention</h2>
          {attentionCount > 0 && <Badge className="border-amber-500/30 bg-amber-500/20 text-amber-300">{attentionCount}</Badge>}
        </div>
        {attentionCount === 0 ? (
          <p className="text-sm text-slate-400">Nothing needs attention right now.</p>
        ) : (
          <div className="space-y-2">
            {needs_attention.suspended.map((b) => (
              <Link key={`suspended-${b.id}`} href={`/admin/businesses/${b.id}`} className="block rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-slate-200 hover:bg-amber-500/10">
                <span className="font-medium">{b.name}</span> — suspended
              </Link>
            ))}
            {needs_attention.disconnected_numbers.map((a) => (
              <Link key={`disc-${a.business_id}`} href={`/admin/businesses/${a.business_id}`} className="block rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-slate-200 hover:bg-amber-500/10">
                <span className="font-medium">{a.businesses?.name ?? a.business_id}</span> — WhatsApp {a.status} ({a.display_phone ?? 'no number'})
              </Link>
            ))}
            {needs_attention.template_rejects.map((t) => (
              <Link key={`tmpl-${t.id}`} href={`/admin/businesses/${t.business_id}`} className="block rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-slate-200 hover:bg-amber-500/10">
                <span className="font-medium">{t.businesses?.name ?? t.business_id}</span> — template &quot;{t.name}&quot; rejected
              </Link>
            ))}
            {needs_attention.stale_invites.map((inv) => (
              <Link key={`inv-${inv.id}`} href={`/admin/businesses/${inv.business_id}`} className="block rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-slate-200 hover:bg-amber-500/10">
                <span className="font-medium">{inv.businesses?.name ?? inv.business_id}</span> — invite to {inv.email} not accepted after 3 days
              </Link>
            ))}
          </div>
        )}
      </div>

      <div>
        <h2 className="mb-3 text-lg font-semibold text-white">Latest signups</h2>
        <div className="space-y-2">
          {latest_signups.map((b) => (
            <Link key={b.id} href={`/admin/businesses/${b.id}`} className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/40 p-3 text-sm text-slate-200 hover:bg-slate-900/70">
              <span className="font-medium">{b.name}</span>
              <span className="text-slate-400">{b.plan} · {b.status} · {new Date(b.created_at).toLocaleDateString()}</span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
