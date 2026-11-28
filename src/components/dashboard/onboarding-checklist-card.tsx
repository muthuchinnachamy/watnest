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
  const allDone = items.every((item) => item.comingSoon || item.done);
  if (allDone) return null;

  return (
    <Card className="border-slate-800 bg-slate-900">
      <CardContent className="p-5">
        <h3 className="text-sm font-semibold text-white">Get set up</h3>
        <div className="mt-3">
          <OnboardingChecklist items={items} />
        </div>
      </CardContent>
    </Card>
  );
}
