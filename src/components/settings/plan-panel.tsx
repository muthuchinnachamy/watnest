'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import type { Plan, Feature } from '@/lib/plans/features';

interface Entitlement {
  plan: Plan;
  contactsLimit: number;
  staffLimit: number | null;
  features: Record<Feature, boolean>;
}

interface Usage {
  contacts: number;
  users: number;
  broadcastsThisMonth: number;
}

/** Display-only — pricing itself isn't enforcement logic, so it
 *  doesn't belong in src/lib/plans/features.ts. ₹/month, GST included,
 *  yearly = 10 months (Part D pricing table). */
const PLAN_PRICE: Record<Plan, { monthly: number; yearly: number }> = {
  broadcast: { monthly: 399, yearly: 4000 },
  smart: { monthly: 699, yearly: 7000 },
  business: { monthly: 1299, yearly: 13000 },
  pro: { monthly: 0, yearly: 0 }, // "contact sales"
};

const PLAN_LABEL: Record<Plan, string> = {
  broadcast: 'Broadcast',
  smart: 'Smart',
  business: 'Business',
  pro: 'Pro',
};

const HIGHLIGHT_FEATURES: { key: Feature; label: string }[] = [
  { key: 'auto_reply', label: 'Auto-reply & flows' },
  { key: 'claim_codes', label: 'Offers & coupons' },
  { key: 'catalog', label: 'Catalog' },
  { key: 'leads', label: 'Leads' },
  { key: 'priority_support', label: 'Priority support' },
];

function Meter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const pct = limit === null || limit === 0 ? 0 : Math.min(100, Math.round((used / limit) * 100));
  const near = limit !== null && pct >= 90;
  return (
    <div>
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>{label}</span>
        <span className={near ? 'text-amber-400' : 'text-slate-400'}>
          {used} {limit !== null ? `/ ${limit}` : ''}
        </span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className={`h-full rounded-full ${near ? 'bg-amber-400' : 'bg-primary'}`}
          style={{ width: `${limit === null ? 0 : pct}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Owner-facing, read-only Settings → Plan view (P0 admin/client
 * management Part D item 3). Pulls GET /api/business/plan —
 * getEntitlement() plus this month's usage — so nothing here
 * duplicates the limit numbers from src/lib/plans/features.ts.
 * Changing the plan itself is still admin-only (the business detail
 * page's Plan card); this is read-only by design, per the spec.
 */
export function PlanPanel() {
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [forbidden, setForbidden] = useState(false);

  useEffect(() => {
    (async () => {
      const res = await fetch('/api/business/plan');
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      if (!res.ok) return;
      const body = await res.json();
      setEntitlement(body.entitlement);
      setUsage(body.usage);
    })();
  }, []);

  if (forbidden) {
    return <p className="py-8 text-center text-sm text-slate-400">Plan details are managed by the business owner.</p>;
  }

  if (!entitlement || !usage) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-5 animate-spin text-slate-400" />
      </div>
    );
  }

  const price = PLAN_PRICE[entitlement.plan];

  return (
    <div className="space-y-6">
      <Card className="border-slate-800 bg-slate-900">
        <CardContent className="p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Current plan</h3>
            <Badge className="bg-primary/10 text-primary border-primary/20 capitalize">{PLAN_LABEL[entitlement.plan]}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {entitlement.plan === 'pro'
              ? 'Contact sales — admin-assignable only.'
              : `₹${price.monthly}/month or ₹${price.yearly}/year (2 months free). Contact Home Button to change your plan.`}
          </p>

          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <Meter label="Contacts" used={usage.contacts} limit={entitlement.contactsLimit} />
            <Meter
              label="Team members"
              used={usage.users}
              limit={entitlement.staffLimit === null ? null : entitlement.staffLimit + 1}
            />
            <Meter label="Broadcasts this month" used={usage.broadcastsThisMonth} limit={null} />
          </div>
        </CardContent>
      </Card>

      <Card className="border-slate-800 bg-slate-900">
        <CardContent className="p-5">
          <h3 className="text-sm font-semibold text-white">What&apos;s included</h3>
          <ul className="mt-3 space-y-2">
            {HIGHLIGHT_FEATURES.map((f) => (
              <li key={f.key} className="flex items-center justify-between text-sm">
                <span className="text-slate-300">{f.label}</span>
                {entitlement.features[f.key] ? (
                  <Badge variant="outline" className="border-primary/20 text-primary">
                    Included
                  </Badge>
                ) : (
                  <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/30">Upgrade</Badge>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
