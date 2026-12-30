'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { resolveI18nText } from '@/lib/i18n/languages';

/**
 * Part D6's "apply a pack on behalf of a client" (a done-with-you
 * setup visit) + setup-time readout. Reuses the owner-facing apply
 * endpoint (POST /api/packs/[key]/apply) exactly as-is — it already
 * accepts a businessId and lets a platform admin through
 * (requireAction's admin short-circuit) — no separate admin-only
 * apply path needed.
 */

interface PackSummary {
  key: string;
  name: string | Record<string, string>;
}

interface SetupTime {
  packAppliedAt: string | null;
  firstBroadcastAt: string | null;
  setupHours: number | null;
}

function formatSetupTime(t: SetupTime): string {
  if (!t.packAppliedAt) return 'No pack applied yet.';
  if (t.setupHours === null) return `Pack applied ${new Date(t.packAppliedAt).toLocaleDateString()} — no broadcast sent yet.`;
  const days = t.setupHours / 24;
  const label = days >= 1 ? `${days.toFixed(1)} days` : `${t.setupHours.toFixed(1)} hours`;
  return `${label} from pack apply to first broadcast sent.`;
}

export function PackApplyPanel({ businessId }: { businessId: string }) {
  const [packs, setPacks] = useState<PackSummary[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [setupTime, setSetupTime] = useState<SetupTime | null>(null);
  const [loading, setLoading] = useState(true);

  async function loadSetupTime() {
    try {
      const res = await fetch(`/api/admin/businesses/${businessId}/setup-time`);
      if (res.ok) setSetupTime(await res.json());
    } catch (err) {
      console.error(err);
    }
  }

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/packs?businessId=${businessId}`);
        if (res.ok) {
          const data = await res.json();
          setPacks(data.packs);
          setSelectedKey((prev) => prev ?? data.packs[0]?.key ?? null);
        }
        await loadSetupTime();
      } catch (err) {
        console.error(err);
        toast.error("Couldn't load industry packs.");
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId]);

  async function handleApply() {
    if (!selectedKey) return;
    setApplying(true);
    try {
      const res = await fetch(`/api/packs/${selectedKey}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `${res.status}`);
      toast.success(json.ok ? 'Pack applied.' : 'Pack applied with some issues — check Automation → Flows.');
      await loadSetupTime();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't apply the pack.");
    } finally {
      setApplying(false);
    }
  }

  return (
    <Card className="border-slate-800 bg-slate-900">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-white">
          <Sparkles className="size-4" />
          Industry pack
        </CardTitle>
        <CardDescription>Apply a pack on this client&apos;s behalf during a setup visit.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading ? (
          <Loader2 className="size-4 animate-spin text-slate-400" />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={selectedKey ?? undefined} onValueChange={setSelectedKey}>
                <SelectTrigger className="w-56 bg-slate-800">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {packs.map((p) => (
                    <SelectItem key={p.key} value={p.key}>
                      {resolveI18nText(p.name, 'en')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button size="sm" onClick={handleApply} disabled={applying || !selectedKey}>
                {applying && <Loader2 className="size-3.5 animate-spin" />}
                Apply
              </Button>
            </div>
            {setupTime && <p className="text-xs text-slate-500">{formatSetupTime(setupTime)}</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
