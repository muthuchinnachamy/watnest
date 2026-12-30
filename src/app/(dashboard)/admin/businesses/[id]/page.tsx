'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Loader2, ShieldAlert, RefreshCw, Send, FileBarChart, Ban, RotateCcw, Archive, Trash2, Pencil } from 'lucide-react';
import { PLANS, STAFF_LIMIT, type Plan } from '@/lib/plans/features';
import type { BusinessRole } from '@/lib/auth/permissions';
import { OnboardingChecklist } from '@/components/business/onboarding-checklist';
import { ConnectNumberPanel } from '@/components/settings/connect-number-panel';
import { OffersPanel } from '@/components/settings/offers-panel';
import { PackApplyPanel } from '@/components/admin/pack-apply-panel';
import { ErrorsTable } from '@/app/(dashboard)/admin/errors/page';
import { DebugPanel } from '@/components/admin/debug-panel';

interface Member {
  user_id: string;
  role: BusinessRole;
  full_name: string | null;
  email: string | null;
  created_at: string;
  invite_status: 'pending' | 'accepted' | null;
}

interface ChecklistItem {
  key: string;
  label: string;
  done: boolean;
  optional?: boolean;
  manual?: boolean;
  note?: string | null;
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
    suspended_reason: string | null;
    suspended_at: string | null;
    archived_at: string | null;
    notes: string | null;
    created_at: string;
    connection_type: 'coexistence' | 'api_only' | null;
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
  const router = useRouter();
  const [data, setData] = useState<Detail | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [ownerPhoneInput, setOwnerPhoneInput] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);
  const [planInput, setPlanInput] = useState<Plan>('business');
  const [savingPlan, setSavingPlan] = useState(false);
  const [sendingSummary, setSendingSummary] = useState<'monthly' | 'weekly' | null>(null);
  const [notesInput, setNotesInput] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);

  const [paymentNote, setPaymentNote] = useState('');
  const [savingChecklist, setSavingChecklist] = useState(false);
  const [lifecycleDialog, setLifecycleDialog] = useState<'suspend' | 'archive' | 'reactivate' | null>(null);
  const [lifecycleReason, setLifecycleReason] = useState('');
  const [lifecycleSaving, setLifecycleSaving] = useState(false);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deleting, setDeleting] = useState(false);

  const [editMember, setEditMember] = useState<Member | null>(null);
  const [editMemberName, setEditMemberName] = useState('');
  const [editMemberEmail, setEditMemberEmail] = useState('');
  const [savingMember, setSavingMember] = useState(false);

  async function reload() {
    const res = await fetch(`/api/admin/businesses/${params.id}`);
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
    setNotesInput(json.business.notes ?? '');
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!cancelled) await reload();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  async function handleSaveNotes() {
    setSavingNotes(true);
    try {
      const res = await fetch(`/api/admin/businesses/${business.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: notesInput }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `Save failed (HTTP ${res.status})`);
      toast.success('Notes saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save notes');
    } finally {
      setSavingNotes(false);
    }
  }

  /** P0 admin/client management Part H: the only checklist item with
   *  no auto signal — nothing in this app can observe Meta's
   *  payment-method state, so an admin ticks it by hand with a note. */
  async function handleSetPaymentMethodDone(done: boolean) {
    setSavingChecklist(true);
    try {
      const res = await fetch(`/api/admin/businesses/${business.id}/checklist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemKey: 'payment_method_added', done, note: paymentNote || undefined }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `Save failed (HTTP ${res.status})`);
      toast.success('Checklist updated');
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update checklist');
    } finally {
      setSavingChecklist(false);
    }
  }

  /** P0 admin/client management Part B: suspend/archive require a
   *  reason (enforced server-side too — this just avoids a round trip
   *  for the obvious case); reactivate needs none. Every call re-fetches
   *  the business so the status badge, action buttons and activity feed
   *  below all reflect the new state immediately. */
  async function handleLifecycleConfirm() {
    if (!lifecycleDialog) return;
    const status = lifecycleDialog === 'reactivate' ? 'active' : lifecycleDialog === 'suspend' ? 'suspended' : 'archived';
    if (status !== 'active' && lifecycleReason.trim() === '') {
      toast.error('A reason is required');
      return;
    }
    setLifecycleSaving(true);
    try {
      const res = await fetch(`/api/admin/businesses/${business.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, reason: status === 'active' ? undefined : lifecycleReason }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `Save failed (HTTP ${res.status})`);
      toast.success(
        status === 'active' ? 'Business reactivated' : status === 'suspended' ? 'Business suspended' : 'Business archived',
      );
      setLifecycleDialog(null);
      setLifecycleReason('');
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update business status');
    } finally {
      setLifecycleSaving(false);
    }
  }

  /** Permanent — requires typing the business's exact name to confirm
   *  (server re-checks this too). On success there's nothing left to
   *  show, so this navigates back to the business list. */
  async function handleDeleteConfirm() {
    setDeleting(true);
    try {
      const res = await fetch(`/api/admin/businesses/${business.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmName: deleteConfirmInput }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `Delete failed (HTTP ${res.status})`);
      toast.success(`${business.name} deleted`);
      router.push('/admin/businesses');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete business');
      setDeleting(false);
    }
  }

  function openEditMember(member: Member) {
    setEditMember(member);
    setEditMemberName(member.full_name ?? '');
    setEditMemberEmail(member.email ?? '');
  }

  /** Fixes an onboarding typo in a member's name or login email —
   *  the only two fields nothing else in the admin UI lets you change
   *  once the invite's gone out. */
  async function handleSaveMember() {
    if (!editMember) return;
    setSavingMember(true);
    try {
      const res = await fetch(`/api/admin/businesses/${business.id}/members/${editMember.user_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: editMemberName, email: editMemberEmail }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `Save failed (HTTP ${res.status})`);
      toast.success('Member updated');
      setEditMember(null);
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update member');
    } finally {
      setSavingMember(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-white">
          {business.name}
          <Badge
            variant="outline"
            className={
              business.status === 'suspended'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                : business.status === 'archived'
                  ? 'border-slate-600 bg-slate-800 text-slate-400'
                  : 'border-primary/20 bg-primary/10 text-primary capitalize'
            }
          >
            {business.status}
          </Badge>
        </h1>
        <p className="mt-1 text-sm text-slate-400 capitalize">
          {business.type ?? '—'} {business.city ? `· ${business.city}` : ''} · {business.plan} plan
        </p>
        {business.suspended_reason && (business.status === 'suspended' || business.status === 'archived') && (
          <p className="mt-1 text-sm text-slate-500">Reason: {business.suspended_reason}</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/admin/businesses/${business.id}/support`}>
          <Button variant="outline" size="sm" className="border-amber-500/40 bg-transparent text-amber-300 hover:bg-amber-500/10">
            <ShieldAlert className="size-3.5" />
            Open as support (read-only)
          </Button>
        </Link>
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
        {business.status !== 'suspended' && business.status !== 'archived' && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLifecycleDialog('suspend')}
            className="border-amber-700/50 bg-transparent text-amber-400 hover:bg-amber-500/10"
          >
            <Ban className="size-3.5" />
            Suspend
          </Button>
        )}
        {(business.status === 'suspended' || business.status === 'archived') && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLifecycleDialog('reactivate')}
            className="border-primary/40 bg-transparent text-primary hover:bg-primary/10"
          >
            <RotateCcw className="size-3.5" />
            Reactivate
          </Button>
        )}
        {business.status !== 'archived' && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLifecycleDialog('archive')}
            className="border-red-900/50 bg-transparent text-red-400 hover:bg-red-500/10"
          >
            <Archive className="size-3.5" />
            Archive
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setDeleteConfirmInput('');
            setDeleteDialogOpen(true);
          }}
          className="border-red-900/50 bg-transparent text-red-500 hover:bg-red-500/10"
        >
          <Trash2 className="size-3.5" />
          Delete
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
            <Select value={planInput} onValueChange={(val) => setPlanInput((val as Plan) ?? 'business')}>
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
            <div className="mt-4 flex items-center gap-2 border-t border-slate-800 pt-4">
              <Input
                value={paymentNote}
                onChange={(e) => setPaymentNote(e.target.value)}
                placeholder="Note (optional) — e.g. confirmed by phone"
                className="border-slate-700 bg-slate-950 text-white"
              />
              {checklist.find((i) => i.key === 'payment_method_added')?.done ? (
                <Button size="sm" variant="outline" disabled={savingChecklist} onClick={() => handleSetPaymentMethodDone(false)}>
                  Un-tick payment
                </Button>
              ) : (
                <Button size="sm" disabled={savingChecklist} onClick={() => handleSetPaymentMethodDone(true)}>
                  Tick payment added
                </Button>
              )}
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
                  <div className="flex items-center gap-2">
                    {m.invite_status === 'pending' && (
                      <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/30">Invited</Badge>
                    )}
                    <Badge variant="outline" className="border-slate-700 capitalize text-slate-300">
                      {m.role}
                    </Badge>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => openEditMember(m)}
                      className="text-slate-400 hover:text-white"
                      title="Fix name or login email"
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <ConnectNumberPanel businessId={business.id} connectionType={business.connection_type} />
        <OffersPanel businessId={business.id} />
        <PackApplyPanel businessId={business.id} />
      </div>

      <Card className="border-slate-800 bg-slate-900">
        <CardContent className="p-5">
          <h3 className="text-sm font-semibold text-white">Notes</h3>
          <p className="mt-1 text-sm text-slate-500">Admin-only — never shown to the business.</p>
          <Textarea
            value={notesInput}
            onChange={(e) => setNotesInput(e.target.value)}
            rows={4}
            className="mt-3 border-slate-700 bg-slate-950 text-white"
          />
          <Button size="sm" className="mt-3" onClick={handleSaveNotes} disabled={savingNotes}>
            {savingNotes ? 'Saving…' : 'Save notes'}
          </Button>
        </CardContent>
      </Card>

      <Card className="border-slate-800 bg-slate-900">
        <CardContent className="p-5">
          <h3 className="text-sm font-semibold text-white">Errors</h3>
          <div className="mt-3">
            <ErrorsTable businessId={business.id} />
          </div>
        </CardContent>
      </Card>

      <Card className="border-slate-800 bg-slate-900">
        <CardContent className="p-5">
          <h3 className="text-sm font-semibold text-white">Debug</h3>
          <div className="mt-3">
            <DebugPanel businessId={business.id} />
          </div>
        </CardContent>
      </Card>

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

      <Dialog open={lifecycleDialog !== null} onOpenChange={(open) => !open && setLifecycleDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {lifecycleDialog === 'suspend' && 'Suspend this business?'}
              {lifecycleDialog === 'archive' && 'Archive this business?'}
              {lifecycleDialog === 'reactivate' && 'Reactivate this business?'}
            </DialogTitle>
            <DialogDescription>
              {lifecycleDialog === 'suspend' &&
                'The owner and staff will see a full-screen "Account suspended" page. Broadcasts, scheduled sends and auto-replies stop — inbound messages keep being stored and STOP still works.'}
              {lifecycleDialog === 'archive' &&
                'Same effect as suspend, and this business is hidden from the default admin list. Use this for a closed/churned account.'}
              {lifecycleDialog === 'reactivate' && 'Restores full access immediately — everything resumes as before.'}
            </DialogDescription>
          </DialogHeader>
          {lifecycleDialog !== 'reactivate' && (
            <Textarea
              value={lifecycleReason}
              onChange={(e) => setLifecycleReason(e.target.value)}
              placeholder="Reason (required) — shown in the audit log"
              rows={3}
              className="border-slate-700 bg-slate-950 text-white"
            />
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setLifecycleDialog(null)} disabled={lifecycleSaving}>
              Cancel
            </Button>
            <Button type="button" onClick={handleLifecycleConfirm} disabled={lifecycleSaving}>
              {lifecycleSaving ? 'Saving…' : 'Confirm'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteDialogOpen} onOpenChange={(open) => !open && setDeleteDialogOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {business.name}?</DialogTitle>
            <DialogDescription>
              This permanently removes the business and everything in it — contacts, messages, broadcasts,
              templates, all of it. There&apos;s no undo. Any owner/staff with no other business loses their
              login too. If you just want to stop this account reversibly, use Suspend or Archive instead.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <label className="text-sm text-slate-400">
              Type <span className="font-semibold text-white">{business.name}</span> to confirm
            </label>
            <Input
              value={deleteConfirmInput}
              onChange={(e) => setDeleteConfirmInput(e.target.value)}
              className="border-slate-700 bg-slate-950 text-white"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setDeleteDialogOpen(false)} disabled={deleting}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDeleteConfirm}
              disabled={deleting || deleteConfirmInput !== business.name}
            >
              {deleting ? 'Deleting…' : 'Permanently delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editMember !== null} onOpenChange={(open) => !open && setEditMember(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit member</DialogTitle>
            <DialogDescription>
              Fixes a typo from onboarding. Changing the email changes their login immediately — no
              confirmation email is sent.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <label className="text-sm text-slate-400">Name</label>
              <Input
                value={editMemberName}
                onChange={(e) => setEditMemberName(e.target.value)}
                className="border-slate-700 bg-slate-950 text-white"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm text-slate-400">Login email</label>
              <Input
                value={editMemberEmail}
                onChange={(e) => setEditMemberEmail(e.target.value)}
                className="border-slate-700 bg-slate-950 text-white"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setEditMember(null)} disabled={savingMember}>
              Cancel
            </Button>
            <Button type="button" onClick={handleSaveMember} disabled={savingMember}>
              {savingMember ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
