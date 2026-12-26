'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Loader2, ShieldAlert, RefreshCw, Send, FileBarChart } from 'lucide-react';
import { PLANS, STAFF_LIMIT, type Plan } from '@/lib/plans/features';
import { OnboardingChecklist } from '@/components/business/onboarding-checklist';
import { ConnectNumberPanel } from '@/components/settings/connect-number-panel';
import { OffersPanel } from '@/components/settings/offers-panel';

interface Member {
  user_id: string;
  role: 'owner' | 'staff';
  full_name: string | null;
  email: string | null;
  created_at: string;
}

interface ChecklistItem {
  key: string;
  label: string;
  done: boolean;
  comingSoon?: boolean;
}

interface AuditEntry {
  id: string;
  admin_email: string;
  action: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

interface Detail {
  business: {
    id: string;
    name: string;
    type: string | null;
    city: string | null;
    logo_url: string | null;
    plan: string;
    status: string;
    trial_ends_at: string | null;
    owner_phone: string | null;
    created_at: string;
  };
  members: Member[];
  whatsapp_account: { phone_number_id: string; display_name: string | null; status: string } | null;
  checklist: ChecklistItem[];
  audit_log: AuditEntry[];
}

/**
 * Admin "business switcher" detail / impersonate view (M1-2 item 5).
 * Every load of this page is itself logged to audit_log by the API
 * route — this IS the impersonation surface, so it's the thing that
 * gets audited, not a separate "start impersonating" action.
 */
export default function AdminBusinessDetailPage() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<Detail | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [ownerPhoneInput, setOwnerPhoneInput] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);
  const [planInput, setPlanInput] = useState<Plan>('starter');
  const [savingPlan, setSavingPlan] = useState(false);
  const [sendingSummary, setSendingSummary] = useState<'monthly' | 'weekly' | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await fetch(`/api/admin/businesses/${params.id}`);
      if (cancelled) return;
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? `Request failed: ${res.status}`);
        return;
      }
      const json = await res.json();
      setData(json);
      setOwnerPhoneInput(json.business.owner_phone ?? '');
      setPlanInput(json.business.plan as Plan);
    })();
    return () => {
      cancelled = true;
    };
  }, [params.id]);

  if (forbidden) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <ShieldAlert className="size-8 text-slate-500" />
        <p className="text-sm text-slate-400">This page is restricted to platform admins.</p>
      </div>
    );
  }

  if (error) return <p className="text-sm text-red-400">{error}</p>;

  if (!data) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="size-6 animate-spin text-slate-400" />
      </div>
    );
  }

  const { business, members, whatsapp_account, checklist, audit_log } = data;

  /** Same businessId-aware sync endpoint the owner's Settings →
   *  Templates button calls, but targeting THIS business instead of
   *  the admin's own (see route.ts's requireBusinessAccess gate). */
  async function handleSyncTemplates() {
    setSyncing(true);
    try {
      const res = await fetch('/api/whatsapp/templates/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId: business.id }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `Sync failed (HTTP ${res.status})`);
      toast.success(
        `Synced ${body.total} template${body.total === 1 ? '' : 's'} (${body.inserted} new, ${body.updated} updated)`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to sync templates');
    } finally {
      setSyncing(false);
    }
  }

  async function handleSaveOwnerPhone() {
    setSavingPhone(true);
    try {
      const res = await fetch(`/api/admin/businesses/${business.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ owner_phone: ownerPhoneInput }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `Save failed (HTTP ${res.status})`);
      toast.success('Owner phone saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save owner phone');
    } finally {
      setSavingPhone(false);
    }
  }

  async function handleSavePlan() {
    setSavingPlan(true);
    try {
      const res = await fetch(`/api/admin/businesses/${business.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: planInput }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `Save failed (HTTP ${res.status})`);
      toast.success(`Plan updated to ${planInput}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update plan');
    } finally {
      setSavingPlan(false);
    }
  }

  /** T9 item 3's testing button — runs the exact cron codepath for the
   *  previous month/week, so a second click on an already-sent period
   *  reports "skipped (already_run)" rather than double-sending. */
  async function handleSendSummary(periodType: 'monthly' | 'weekly') {
    setSendingSummary(periodType);
    try {
      const res = await fetch(`/api/admin/businesses/${business.id}/send-report-summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodType }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `Send failed (HTTP ${res.status})`);
      const { status, reason } = body.outcome;
      if (status === 'sent') toast.success(`Summary sent for ${body.period.label}`);
      else toast.warning(`${status}${reason ? ` (${reason})` : ''} — ${body.period.label}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send summary');
    } finally {
      setSendingSummary(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold text-white">{business.name}</h1>
        <p className="mt-1 text-sm text-slate-400 capitalize">
          {business.type ?? '—'} {business.city ? `· ${business.city}` : ''} · {business.plan} plan ·{' '}
          <span className="capitalize">{business.status}</span>
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/reports?businessId=${business.id}`}>
          <Button variant="outline" size="sm" className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800">
            <FileBarChart className="size-3.5" />
            View report
          </Button>
        </Link>
        <Button
          variant="outline"
          size="sm"
          onClick={() => handleSendSummary('monthly')}
          disabled={sendingSummary !== null}
          className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
          title="T9 testing: sends results_summary_v1 for last month"
        >
          <Send className={`size-3.5 ${sendingSummary === 'monthly' ? 'animate-pulse' : ''}`} />
          Send monthly summary
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => handleSendSummary('weekly')}
          disabled={sendingSummary !== null}
          className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
          title="T9 testing: sends results_summary_v1 for last week"
        >
          <Send className={`size-3.5 ${sendingSummary === 'weekly' ? 'animate-pulse' : ''}`} />
          Send weekly summary
        </Button>
      </div>
      </div>

      <Card className="border-slate-800 bg-slate-900">
        <CardContent className="p-5">
          <h3 className="text-sm font-semibold text-white">Plan</h3>
          <p className="mt-1 text-sm text-slate-500">
            Controls the staff-seat limit and feature gates (src/lib/plans/features.ts). Takes effect
            immediately — no redeploy needed.
          </p>
          <div className="mt-3 flex max-w-sm items-center gap-2">
            <Select value={planInput} onValueChange={(val) => setPlanInput((val as Plan) ?? 'starter')}>
              <SelectTrigger className="w-full border-slate-700 bg-slate-950 text-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="border-slate-700 bg-slate-800">
                {PLANS.map((p) => (
                  <SelectItem key={p} value={p} className="text-white capitalize focus:bg-slate-700 focus:text-white">
                    {p} ({STAFF_LIMIT[p] === null ? 'unlimited staff' : `${STAFF_LIMIT[p]} staff`})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" onClick={handleSavePlan} disabled={savingPlan}>
              {savingPlan ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-slate-800 bg-slate-900">
        <CardContent className="p-5">
          <h3 className="text-sm font-semibold text-white">Owner WhatsApp number</h3>
          <p className="mt-1 text-sm text-slate-500">
            Where the monthly/weekly results_summary_v1 WhatsApp report is sent (T9). Not the shop&apos;s own number.
          </p>
          <div className="mt-3 flex max-w-sm items-center gap-2">
            <Input
              value={ownerPhoneInput}
              onChange={(e) => setOwnerPhoneInput(e.target.value)}
              placeholder="+919876543210"
              className="border-slate-700 bg-slate-950 text-white"
            />
            <Button size="sm" onClick={handleSaveOwnerPhone} disabled={savingPhone}>
              {savingPhone ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-slate-800 bg-slate-900">
          <CardContent className="p-5">
            <h3 className="text-sm font-semibold text-white">Onboarding checklist</h3>
            <div className="mt-3">
              <OnboardingChecklist items={checklist} />
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-800 bg-slate-900">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">WhatsApp account</h3>
              <Button
                variant="outline"
                size="sm"
                onClick={handleSyncTemplates}
                disabled={syncing}
                className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
                title="Pull this business's approved templates from Meta"
              >
                <RefreshCw className={`size-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing…' : 'Sync templates'}
              </Button>
            </div>
            {whatsapp_account ? (
              <div className="mt-3 text-sm text-slate-300">
                <p>{whatsapp_account.display_name ?? whatsapp_account.phone_number_id}</p>
                <Badge variant="outline" className="mt-2 border-slate-700 text-slate-300">
                  {whatsapp_account.status}
                </Badge>
              </div>
            ) : (
              <p className="mt-3 text-sm text-slate-500">No WhatsApp account connected.</p>
            )}

            <h3 className="mt-6 text-sm font-semibold text-white">Team</h3>
            <ul className="mt-3 divide-y divide-slate-800">
              {members.map((m) => (
                <li key={m.user_id} className="flex items-center justify-between py-2 text-sm">
                  <div>
                    <p className="text-white">{m.full_name ?? m.email}</p>
                    <p className="text-xs text-slate-500">{m.email}</p>
                  </div>
                  <Badge variant="outline" className="border-slate-700 capitalize text-slate-300">
                    {m.role}
                  </Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <ConnectNumberPanel businessId={business.id} />
        <OffersPanel businessId={business.id} />
      </div>

      <Card className="border-slate-800 bg-slate-900">
        <CardContent className="p-5">
          <h3 className="text-sm font-semibold text-white">Recent admin activity</h3>
          <ul className="mt-3 space-y-2">
            {audit_log.length === 0 && <li className="text-sm text-slate-500">No activity yet.</li>}
            {audit_log.map((entry) => (
              <li key={entry.id} className="text-sm text-slate-400">
                <span className="text-slate-300">{entry.admin_email}</span> — {entry.action.replaceAll('_', ' ')} ·{' '}
                {new Date(entry.created_at).toLocaleString()}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
