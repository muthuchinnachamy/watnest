'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, ShieldAlert, ArrowRightCircle } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CreateBusinessDialog } from '@/components/admin/create-business-dialog';

// leads.business_type (040) uses its own lead-qualification taxonomy,
// unrelated to the "New client" dialog's industry list (Part H) — this
// maps one onto the other for the convert-to-business prefill only.
const BUSINESS_TYPE_TO_INDUSTRY: Record<string, string> = {
  dress: 'dress_shop',
  grocery: 'grocery',
  restaurant: 'restaurant_catering',
  builder: 'real_estate',
  real_estate_agent: 'real_estate',
  other: 'other',
  insurance_agent: 'other',
};

type Stage = 'new' | 'called' | 'demo_done' | 'trial_started' | 'paid' | 'lost';
const STAGES: readonly Stage[] = ['new', 'called', 'demo_done', 'trial_started', 'paid', 'lost'];
const STAGE_LABEL: Record<Stage, string> = {
  new: 'New',
  called: 'Called',
  demo_done: 'Demo done',
  trial_started: 'Trial started',
  paid: 'Paid',
  lost: 'Lost',
};

interface StaffMember {
  id: string;
  full_name: string | null;
  email: string | null;
}

interface Lead {
  id: string;
  name: string | null;
  phone: string;
  role: 'owner' | 'individual' | 'other' | null;
  business_type: string | null;
  business_type_other: string | null;
  business_name: string | null;
  area: string | null;
  outcome: string | null;
  source_tag: string | null;
  stage: Stage;
  assignee_user_id: string | null;
  assignee: StaffMember | null;
  next_follow_up_date: string | null;
  notes: string | null;
  converted_business_id: string | null;
  created_at: string;
}

const ROLE_LABEL: Record<'owner' | 'individual' | 'other', string> = {
  owner: 'Owner',
  individual: 'Agent/individual',
  other: 'Other',
};

const OUTCOME_LABEL: Record<string, string> = {
  see_demo: 'Saw demo',
  talk_to_us: 'Wants a call',
  book_call: 'Booked call',
  pricing: 'Asked pricing',
};

/**
 * Platform-admin-only view of Watnest's own sales pipeline (M1-5 item
 * 3) — leads captured by the demo-greeting + business-type/area
 * sequence on the Watnest Demo WhatsApp number. Same restricted-on-403
 * pattern as /admin/businesses.
 */
export default function AdminLeadsPage() {
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [configured, setConfigured] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await fetch('/api/admin/leads');
    if (res.status === 403) {
      setForbidden(true);
      return;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? `Request failed: ${res.status}`);
      return;
    }
    const body = await res.json();
    setLeads(body.leads);
    setStaff(body.staff ?? []);
    setConfigured(body.configured ?? true);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);

  async function patchLead(id: string, patch: Partial<Lead>) {
    setLeads((prev) => (prev ? prev.map((l) => (l.id === id ? { ...l, ...patch } : l)) : prev));
    const res = await fetch(`/api/admin/leads/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? 'Failed to update lead');
      load();
    }
  }

  if (forbidden) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <ShieldAlert className="size-8 text-slate-500" />
        <p className="text-sm text-slate-400">This page is restricted to platform admins.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Leads</h1>
        <p className="mt-1 text-sm text-slate-400">
          Leads captured on the Watnest Demo WhatsApp number — assignee, stage, next follow-up and notes.
        </p>
      </div>

      {!configured && (
        <p className="text-sm text-amber-300">
          DEMO_BUSINESS_ID is not set — the lead pipeline isn&apos;t wired to a business yet.
        </p>
      )}
      {error && <p className="text-sm text-red-400">{error}</p>}

      {!leads && !error ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-6 animate-spin text-slate-400" />
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Lead</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Business / Area</TableHead>
              <TableHead>Outcome</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Stage</TableHead>
              <TableHead>Assignee</TableHead>
              <TableHead>Next follow-up</TableHead>
              <TableHead>Notes</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {(leads ?? []).map((lead) => (
              <TableRow key={lead.id}>
                <TableCell className="font-medium text-white">
                  <div>{lead.name || '—'}</div>
                  <div className="text-xs text-slate-500">{lead.phone}</div>
                </TableCell>
                <TableCell className="text-slate-400">
                  {lead.role ? ROLE_LABEL[lead.role] : '—'}
                </TableCell>
                <TableCell className="text-slate-400">
                  <div className="capitalize">
                    {lead.business_name || (lead.business_type === 'other' ? lead.business_type_other : lead.business_type) || '—'}
                  </div>
                  {lead.area && <div className="text-xs text-slate-500">{lead.area}</div>}
                </TableCell>
                <TableCell className="text-slate-400">
                  {lead.outcome ? (OUTCOME_LABEL[lead.outcome] ?? lead.outcome) : '—'}
                </TableCell>
                <TableCell>
                  {lead.source_tag ? (
                    <Badge variant="outline" className="border-slate-700 text-slate-300">
                      #{lead.source_tag}
                    </Badge>
                  ) : (
                    <span className="text-slate-500">—</span>
                  )}
                </TableCell>
                <TableCell>
                  <Select value={lead.stage} onValueChange={(v) => v && patchLead(lead.id, { stage: v as Stage })}>
                    <SelectTrigger className="w-36 bg-slate-800 border-slate-700 text-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-slate-800 border-slate-700">
                      {STAGES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {STAGE_LABEL[s]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  <Select
                    value={lead.assignee_user_id ?? 'none'}
                    onValueChange={(v) => patchLead(lead.id, { assignee_user_id: v === 'none' ? null : v })}
                  >
                    <SelectTrigger className="w-40 bg-slate-800 border-slate-700 text-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-slate-800 border-slate-700">
                      <SelectItem value="none">Unassigned</SelectItem>
                      {staff.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.full_name ?? s.email ?? s.id}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  <Input
                    type="date"
                    className="w-36 bg-slate-800 border-slate-700 text-white"
                    defaultValue={lead.next_follow_up_date ?? ''}
                    onBlur={(e) => patchLead(lead.id, { next_follow_up_date: e.target.value || null })}
                  />
                </TableCell>
                <TableCell>
                  <Input
                    className="w-44 bg-slate-800 border-slate-700 text-white"
                    defaultValue={lead.notes ?? ''}
                    placeholder="Notes…"
                    onBlur={(e) => patchLead(lead.id, { notes: e.target.value || null })}
                  />
                </TableCell>
                <TableCell>
                  {lead.converted_business_id ? (
                    <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30">Converted</Badge>
                  ) : (
                    <CreateBusinessDialog
                      trigger={
                        <Button variant="outline" size="sm" className="gap-1.5 border-slate-700 text-slate-300">
                          <ArrowRightCircle className="size-3.5" />
                          Convert
                        </Button>
                      }
                      initialValues={{
                        ownerName: lead.name ?? '',
                        ownerPhone: lead.phone,
                        type: (lead.business_type && BUSINESS_TYPE_TO_INDUSTRY[lead.business_type]) ?? 'other',
                        city: lead.area ?? '',
                        name: lead.name ? `${lead.name}'s shop` : '',
                      }}
                      onCreated={(business) => {
                        if (!business) return;
                        patchLead(lead.id, { converted_business_id: business.id, stage: 'paid' });
                      }}
                    />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
