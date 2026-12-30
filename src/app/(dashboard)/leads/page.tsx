'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Loader2, MessageSquare, Phone, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useBusinessRole } from '@/hooks/use-business-role';

/**
 * Part D4 — leads view for the industry packs that write to `leads`
 * (real_estate/restaurant_catering/digital_marketing_agency). A
 * column-per-stage board rather than drag-and-drop, same pragmatic
 * choice as the rest of D1-D3: a `<Select>` per card changes stage.
 * Stage columns come from the pack's own `leadStages` list when the
 * pack manifest is reachable; otherwise from whatever stage strings
 * are actually present in the data, so the page still renders for a
 * pack whose manifest 404s.
 */

interface LeadRow {
  id: string;
  contactId: string;
  name: string | null;
  phone: string;
  packKey: string;
  packStage: string | null;
  leadSource: string | null;
  qualification: Record<string, unknown>;
  conversationId: string | null;
  createdAt: string;
}

const FALLBACK_STAGES = ['New', 'Contacted', 'Won', 'Lost'];

export default function LeadsPage() {
  const { businessId, loading: roleLoading } = useBusinessRole();
  const [loading, setLoading] = useState(true);
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [stagesByPack, setStagesByPack] = useState<Record<string, string[]>>({});
  const [activePack, setActivePack] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  useEffect(() => {
    if (!businessId) return;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/leads?businessId=${businessId}`);
        if (!res.ok) throw new Error(`${res.status}`);
        const data = await res.json();
        const rows = data.leads as LeadRow[];
        setLeads(rows);

        const packKeys = Array.from(new Set(rows.map((r) => r.packKey)));
        setActivePack((prev) => prev ?? packKeys[0] ?? null);

        const entries = await Promise.all(
          packKeys.map(async (key) => {
            try {
              const packRes = await fetch(`/api/packs/${key}?businessId=${businessId}`);
              if (!packRes.ok) return [key, FALLBACK_STAGES] as const;
              const { pack } = await packRes.json();
              const leadStages = pack?.leadStages as string[] | undefined;
              return [key, leadStages?.length ? leadStages : FALLBACK_STAGES] as const;
            } catch {
              return [key, FALLBACK_STAGES] as const;
            }
          }),
        );
        setStagesByPack(Object.fromEntries(entries));
      } catch (err) {
        console.error(err);
        toast.error("Couldn't load leads.");
      } finally {
        setLoading(false);
      }
    })();
  }, [businessId]);

  const packKeys = useMemo(() => Array.from(new Set(leads.map((l) => l.packKey))), [leads]);
  const visibleLeads = useMemo(() => leads.filter((l) => l.packKey === activePack), [leads, activePack]);
  const stages = useMemo(() => stagesByPack[activePack ?? ''] ?? FALLBACK_STAGES, [stagesByPack, activePack]);

  async function changeStage(lead: LeadRow, stage: string) {
    setSavingId(lead.id);
    const prevStage = lead.packStage;
    setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, packStage: stage } : l)));
    try {
      const res = await fetch(`/api/leads/${lead.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId, stage }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `${res.status}`);
      if (json.cancelledFollowUps) {
        toast.success(`Moved to ${stage} — pending follow-ups for this lead were cancelled.`);
      } else {
        toast.success(`Moved to ${stage}.`);
      }
    } catch (err) {
      setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, packStage: prevStage } : l)));
      toast.error(err instanceof Error ? err.message : "Couldn't update stage.");
    } finally {
      setSavingId(null);
    }
  }

  if (roleLoading || loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="size-6 animate-spin text-slate-400" />
      </div>
    );
  }

  if (!businessId) {
    return (
      <p className="py-20 text-center text-sm text-slate-400">
        No business found for your account yet.
      </p>
    );
  }

  if (leads.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <Sparkles className="size-8 text-slate-500" />
        <p className="text-sm text-slate-400">
          No leads yet. Leads appear here once your industry pack&apos;s flows start collecting them.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white">Leads</h1>
          <p className="mt-1 text-sm text-slate-400">Leads collected by your industry pack&apos;s flows.</p>
        </div>
        {packKeys.length > 1 && (
          <Select value={activePack ?? undefined} onValueChange={setActivePack}>
            <SelectTrigger className="w-48 bg-slate-900">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {packKeys.map((k) => (
                <SelectItem key={k} value={k}>
                  {k}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <div className="flex gap-4 overflow-x-auto pb-2">
        {stages.map((stage) => {
          const stageLeads = visibleLeads.filter((l) => (l.packStage ?? stages[0]) === stage);
          return (
            <div
              key={stage}
              className="flex w-72 shrink-0 flex-col rounded-xl border border-slate-800 bg-slate-900/60 p-3"
            >
              <div className="flex items-center justify-between px-1 pb-2">
                <span className="text-sm font-semibold text-white">{stage}</span>
                <Badge variant="outline" className="border-slate-700 text-slate-400">
                  {stageLeads.length}
                </Badge>
              </div>
              <div className="flex flex-col gap-2">
                {stageLeads.map((lead) => (
                  <Card key={lead.id} className="border-slate-700 bg-slate-900 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-white">{lead.name || 'Unnamed'}</p>
                        <p className="flex items-center gap-1 text-xs text-slate-400">
                          <Phone className="size-3" />
                          {lead.phone}
                        </p>
                      </div>
                      {lead.conversationId && (
                        <Link
                          href={`/inbox?c=${lead.conversationId}`}
                          className="text-slate-400 hover:text-primary"
                          title="Open conversation"
                        >
                          <MessageSquare className="size-4" />
                        </Link>
                      )}
                    </div>

                    {lead.leadSource && (
                      <Badge variant="outline" className="mt-2 border-slate-700 text-[10px] text-slate-400">
                        {lead.leadSource}
                      </Badge>
                    )}

                    {Object.keys(lead.qualification).length > 0 && (
                      <div className="mt-2 space-y-0.5 text-xs text-slate-400">
                        {Object.entries(lead.qualification).map(([k, v]) => (
                          <div key={k}>
                            <span className="text-slate-500">{k}:</span> {String(v)}
                          </div>
                        ))}
                      </div>
                    )}

                    <Select
                      value={lead.packStage ?? stages[0]}
                      onValueChange={(v) => v && changeStage(lead, v)}
                      disabled={savingId === lead.id}
                    >
                      <SelectTrigger className="mt-3 h-8 bg-slate-800 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {stages.map((s) => (
                          <SelectItem key={s} value={s}>
                            {s}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Card>
                ))}
                {stageLeads.length === 0 && (
                  <div className="rounded-lg border-2 border-dashed border-slate-700 py-6 text-center text-xs text-slate-500">
                    No leads
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
