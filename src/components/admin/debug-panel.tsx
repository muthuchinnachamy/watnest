'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, Stethoscope, RefreshCw } from 'lucide-react';

interface DebugData {
  webhook_events: { id: string; type: string | null; status: string | null; error: string | null; received_at: string }[];
  send_attempts: { id: string; status: string; error_code: string | null; error_message: string | null }[];
  templates: { name: string; language: string; status: string; rejection_reason: string | null }[];
  accounts: { id: string; display_phone: string | null; phone_number_id: string; last_webhook_at: string | null }[];
}

interface SubscribedAppsResult {
  apps: { id: string | null; name: string | null }[];
  warning: string | null;
}

/**
 * Admin → Business → Debug panel (P0 admin/client management Part G
 * item 4). Self-fetching, same convention as
 * OnboardingChecklistCard/PlanPanel — drops in without threading
 * state through the business detail page's own data load.
 */
export function DebugPanel({ businessId }: { businessId: string }) {
  const [data, setData] = useState<DebugData | null>(null);
  const [checking, setChecking] = useState(false);
  const [resubscribing, setResubscribing] = useState(false);
  const [checkingApps, setCheckingApps] = useState(false);
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);
  const [subscribedApps, setSubscribedApps] = useState<SubscribedAppsResult | null>(null);

  useEffect(() => {
    (async () => {
      const res = await fetch(`/api/admin/businesses/${businessId}/debug`);
      if (res.ok) setData(await res.json());
    })();
  }, [businessId]);

  async function handleHealthCheck() {
    setChecking(true);
    try {
      const res = await fetch(`/api/admin/businesses/${businessId}/debug/health-check`, { method: 'POST' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'Health check failed');
        return;
      }
      setHealth(body.status);
      toast.success('Health check complete');
    } finally {
      setChecking(false);
    }
  }

  async function handleResubscribe() {
    setResubscribing(true);
    try {
      const res = await fetch(`/api/admin/businesses/${businessId}/debug/resubscribe`, { method: 'POST' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'Re-subscribe failed');
        return;
      }
      toast.success('Re-subscribed to webhooks');
    } finally {
      setResubscribing(false);
    }
  }

  async function handleCheckSubscribedApps() {
    setCheckingApps(true);
    try {
      const res = await fetch(`/api/admin/businesses/${businessId}/debug/check-subscribed-apps`, { method: 'POST' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'Check failed');
        return;
      }
      setSubscribedApps(body);
      if (body.warning) toast.warning(body.warning);
      else toast.success('Only our app is subscribed');
    } finally {
      setCheckingApps(false);
    }
  }

  if (!data) {
    return (
      <div className="flex justify-center py-6">
        <Loader2 className="size-4 animate-spin text-slate-400" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={handleHealthCheck} disabled={checking}>
          <Stethoscope className="size-3.5" />
          {checking ? 'Checking…' : 'WhatsApp health check'}
        </Button>
        <Button size="sm" variant="outline" onClick={handleResubscribe} disabled={resubscribing}>
          <RefreshCw className="size-3.5" />
          {resubscribing ? 'Re-subscribing…' : 'Re-subscribe webhooks'}
        </Button>
        <Button size="sm" variant="outline" onClick={handleCheckSubscribedApps} disabled={checkingApps}>
          <Stethoscope className="size-3.5" />
          {checkingApps ? 'Checking…' : 'Check subscribed apps'}
        </Button>
      </div>

      <div>
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Last webhook received (per number)</h4>
        <div className="mt-2 space-y-1">
          {data.accounts.length === 0 && <p className="text-xs text-slate-500">No WhatsApp account connected yet.</p>}
          {data.accounts.map((a) => (
            <div key={a.id} className="flex items-center justify-between text-xs">
              <span className="text-slate-300">{a.display_phone ?? a.phone_number_id}</span>
              <span className="text-slate-400">{a.last_webhook_at ? new Date(a.last_webhook_at).toLocaleString() : 'never'}</span>
            </div>
          ))}
        </div>
      </div>

      {subscribedApps && (
        <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
          {subscribedApps.warning && <p className="mb-2 text-amber-400">{subscribedApps.warning}</p>}
          {subscribedApps.apps.length === 0 && <p className="text-slate-500">No app subscribed.</p>}
          {subscribedApps.apps.map((a) => (
            <div key={a.id ?? a.name} className="flex items-center justify-between">
              <span>{a.name ?? '—'}</span>
              <span className="font-mono text-slate-500">{a.id ?? '—'}</span>
            </div>
          ))}
        </div>
      )}

      {health && (
        <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
          <pre className="whitespace-pre-wrap">{JSON.stringify(health, null, 2)}</pre>
        </div>
      )}

      <div>
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Last webhook events</h4>
        <div className="mt-2 max-h-56 space-y-1 overflow-y-auto">
          {data.webhook_events.length === 0 && <p className="text-xs text-slate-500">None yet.</p>}
          {data.webhook_events.map((e) => (
            <div key={e.id} className="flex items-center justify-between text-xs">
              <span className="text-slate-400">{new Date(e.received_at).toLocaleString()}</span>
              <span className="text-slate-300">{e.type ?? '—'}</span>
              <Badge variant="outline" className={e.error ? 'border-red-500/30 text-red-300' : ''}>
                {e.error ? 'error' : (e.status ?? 'ok')}
              </Badge>
            </div>
          ))}
        </div>
      </div>

      <div>
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Last send failures</h4>
        <div className="mt-2 max-h-56 space-y-1 overflow-y-auto">
          {data.send_attempts.length === 0 && <p className="text-xs text-slate-500">None yet.</p>}
          {data.send_attempts.map((r) => (
            <div key={r.id} className="flex items-center justify-between text-xs">
              <span className="font-mono text-slate-400">{r.error_code}</span>
              <span className="truncate text-slate-300">{r.error_message}</span>
            </div>
          ))}
        </div>
      </div>

      <div>
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Templates</h4>
        <div className="mt-2 space-y-1">
          {data.templates.map((t) => (
            <div key={`${t.name}-${t.language}`} className="flex items-center justify-between text-xs">
              <span className="text-slate-300">
                {t.name} ({t.language})
              </span>
              <Badge variant="outline">{t.status}</Badge>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
