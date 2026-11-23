'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { findButtonResponsesByCodeOrPhone, markRedeemed, BUTTON_ACTION_LABELS } from '@/lib/broadcasts/button-actions';
import type { ButtonResponse } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Search, Loader2, CheckCircle2, Ticket } from 'lucide-react';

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
      const found = await findButtonResponsesByCodeOrPhone(supabase, userId, query);
      setResults(found);
      if (found.length === 0) toast.error('No matching code or contact found.');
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
          {results.length === 0 ? (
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
        </div>
      )}
    </div>
  );
}
