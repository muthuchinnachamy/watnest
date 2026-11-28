'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { findButtonResponsesByCodeOrPhone, markRedeemed, BUTTON_ACTION_LABELS } from '@/lib/broadcasts/button-actions';
import {
  findContactCouponsByCodeOrPhone,
  markCouponRedeemed,
  isCouponExpired,
  formatValidTill,
  type ContactCouponRecord,
} from '@/lib/contacts/contact-coupons';
import { formatOffer } from '@/lib/business/offers';
import type { ButtonResponse } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Search, Loader2, CheckCircle2, Ticket, Gift } from 'lucide-react';

/**
 * Mobile-first — meant to be opened on a shop assistant's phone at
 * the counter, not a desk. Search by the code a customer shows
 * (claim_offer), or by their phone number for anything else. Marking
 * redeemed is atomic server-side (markRedeemed's `.neq('status',
 * 'redeemed')` filter) so two staff members tapping the same code at
 * once can't both "win" — the second tap just sees "already redeemed".
 */
export default function RedeemPage() {
  const { profile } = useAuth();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<ButtonResponse[] | null>(null);
  const [couponResults, setCouponResults] = useState<ContactCouponRecord[] | null>(null);
  const [billInputs, setBillInputs] = useState<Record<string, string>>({});
  const [redeemingId, setRedeemingId] = useState<string | null>(null);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    try {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) {
        toast.error('Not signed in.');
        return;
      }
      const [found, foundCoupons] = await Promise.all([
        findButtonResponsesByCodeOrPhone(supabase, userId, query),
        findContactCouponsByCodeOrPhone(supabase, userId, query),
      ]);
      setResults(found);
      setCouponResults(foundCoupons);
      if (found.length === 0 && foundCoupons.length === 0) {
        toast.error('No matching code or contact found.');
      } else {
        const expired = foundCoupons.find((c) => !c.redeemed_at && isCouponExpired(c.expires_at));
        if (expired) toast.error(`Expired on ${formatValidTill(expired.expires_at as string)}`);
      }
    } finally {
      setSearching(false);
    }
  }

  async function handleRedeem(response: ButtonResponse) {
    setRedeemingId(response.id);
    try {
      const supabase = createClient();
      const rawBill = billInputs[response.id]?.trim();
      const billAmount = rawBill ? Number.parseFloat(rawBill) : null;
      if (rawBill && (!Number.isFinite(billAmount) || (billAmount ?? 0) < 0)) {
        toast.error('Bill amount must be a non-negative number.');
        return;
      }

      const result = await markRedeemed(supabase, {
        id: response.id,
        redeemedBy: profile?.id ?? null,
        billAmount,
      });

      if (!result.updated) {
        toast.error('Already redeemed — cannot redeem twice.');
        return;
      }
      setResults((prev) => prev?.map((r) => (r.id === response.id ? (result.response ?? r) : r)) ?? prev);
      toast.success('Marked redeemed');
    } finally {
      setRedeemingId(null);
    }
  }

  async function handleRedeemCoupon(coupon: ContactCouponRecord) {
    setRedeemingId(coupon.id);
    try {
      const supabase = createClient();
      const result = await markCouponRedeemed(supabase, {
        id: coupon.id,
        redeemedBy: profile?.id ?? null,
      });

      if (!result.updated) {
        toast.error('Already redeemed — cannot redeem twice.');
        return;
      }
      setCouponResults((prev) => prev?.map((c) => (c.id === coupon.id ? (result.coupon ?? c) : c)) ?? prev);
      toast.success('Marked redeemed');
    } finally {
      setRedeemingId(null);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Redeem</h1>
        <p className="mt-1 text-sm text-slate-400">
          Search by the code a customer shows you, or their phone number.
        </p>
      </div>

      <form onSubmit={handleSearch} className="flex gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="DIWALI-1234 or phone number"
          autoFocus
          className="h-12 border-slate-700 bg-slate-800 text-base text-white placeholder:text-slate-500"
        />
        <Button
          type="submit"
          disabled={searching || !query.trim()}
          className="h-12 bg-primary px-4 text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {searching ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />}
        </Button>
      </form>

      {results !== null && (
        <div className="space-y-3">
          {results.length === 0 && (couponResults?.length ?? 0) === 0 ? (
            <p className="text-center text-sm text-slate-500">No results.</p>
          ) : (
            results.map((r) => {
              const isRedeemed = r.status === 'redeemed';
              return (
                <div
                  key={r.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-base font-medium text-white">
                        {r.contact?.name || r.contact?.phone || 'Unknown contact'}
                      </p>
                      <p className="text-xs text-slate-400">{r.contact?.phone}</p>
                    </div>
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${
                        isRedeemed
                          ? 'border-primary/30 bg-primary/10 text-primary'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                      }`}
                    >
                      {r.status}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-sm text-slate-300">
                    <Ticket className="h-4 w-4 text-slate-500" />
                    {BUTTON_ACTION_LABELS[r.action]}
                    {r.code && <span className="font-mono font-semibold text-white">{r.code}</span>}
                  </div>

                  {r.broadcast?.name && (
                    <p className="text-xs text-slate-500">from &quot;{r.broadcast.name}&quot;</p>
                  )}

                  {isRedeemed ? (
                    <div className="flex items-center gap-1.5 text-sm text-primary">
                      <CheckCircle2 className="h-4 w-4" />
                      Redeemed
                      {r.bill_amount != null && <span>· ₹{r.bill_amount}</span>}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        value={billInputs[r.id] ?? ''}
                        onChange={(e) => setBillInputs((prev) => ({ ...prev, [r.id]: e.target.value }))}
                        placeholder="Bill amount (optional)"
                        className="h-10 border-slate-700 bg-slate-800 text-white placeholder:text-slate-500"
                      />
                      <Button
                        onClick={() => handleRedeem(r)}
                        disabled={redeemingId === r.id}
                        className="h-10 shrink-0 bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                      >
                        {redeemingId === r.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          'Mark redeemed'
                        )}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })
          )}

          {couponResults?.map((c) => {
            const isRedeemed = !!c.redeemed_at;
            const expired = !isRedeemed && isCouponExpired(c.expires_at);
            const status = isRedeemed ? 'redeemed' : expired ? 'expired' : 'active';
            return (
              <div
                key={c.id}
                className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-base font-medium text-white">
                      {c.contact?.name || c.contact?.phone || 'Unknown contact'}
                    </p>
                    <p className="text-xs text-slate-400">{c.contact?.phone}</p>
                  </div>
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${
                      status === 'redeemed'
                        ? 'border-primary/30 bg-primary/10 text-primary'
                        : status === 'expired'
                          ? 'border-red-500/30 bg-red-500/10 text-red-400'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                    }`}
                  >
                    {status === 'redeemed' ? 'Redeemed' : status === 'expired' ? 'Expired' : 'Active'}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-sm text-slate-300">
                  <Gift className="h-4 w-4 text-slate-500" />
                  Welcome coupon · {formatOffer(c.type, c.amount)}
                  <span className="font-mono font-semibold text-white">{c.code}</span>
                </div>

                {status === 'expired' && c.expires_at && (
                  <p className="text-xs text-red-400">Expired on {formatValidTill(c.expires_at)}</p>
                )}
                {status === 'active' && c.expires_at && (
                  <p className="text-xs text-slate-500">Valid till {formatValidTill(c.expires_at)}</p>
                )}

                {status === 'redeemed' ? (
                  <div className="flex items-center gap-1.5 text-sm text-primary">
                    <CheckCircle2 className="h-4 w-4" />
                    Already redeemed on {formatValidTill(c.redeemed_at as string)}
                    {c.redeemer?.full_name ? ` by ${c.redeemer.full_name}` : ''}
                  </div>
                ) : status === 'active' ? (
                  <Button
                    onClick={() => handleRedeemCoupon(c)}
                    disabled={redeemingId === c.id}
                    className="h-10 w-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    {redeemingId === c.id ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Mark redeemed'}
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
