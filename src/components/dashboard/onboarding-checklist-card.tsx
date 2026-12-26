'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { OnboardingChecklist, type OnboardingChecklistItemView } from '@/components/business/onboarding-checklist';

/**
 * Business dashboard onboarding checklist (M1-2 item 6). Self-fetching
 * so it drops into the dashboard without threading state through the
 * page's existing loadAll() — and disappears once every computable
 * item is done, since a finished checklist isn't useful real estate.
 */
export function OnboardingChecklistCard() {
  const [items, setItems] = useState<OnboardingChecklistItemView[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await fetch('/api/business/checklist');
      if (cancelled || !res.ok) return;
      const body = await res.json();
      setItems(body.checklist);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!items) return null;
  const required = items.filter((item) => !item.optional);
  const allDone = required.every((item) => item.done);
  if (allDone) return null;
  const pct = required.length === 0 ? 0 : Math.round((required.filter((i) => i.done).length / required.length) * 100);

  return (
    <Card className="border-slate-800 bg-slate-900">
      <CardContent className="p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Get set up</h3>
          <span className="text-xs text-slate-400">{pct}%</span>
        </div>
        <div className="mt-3">
          <OnboardingChecklist items={items} />
        </div>
      </CardContent>
    </Card>
  );
}
