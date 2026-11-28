'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Copy, Gift } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface OffersSettings {
  welcomeOfferEnabled: boolean;
  welcomeOfferType: 'amount_off' | 'percent_off' | null;
  welcomeOfferValue: number | null;
  couponPrefix: string | null;
  couponValidityDays: number | null;
  qrTag: string | null;
}

const EMPTY: OffersSettings = {
  welcomeOfferEnabled: false,
  welcomeOfferType: 'amount_off',
  welcomeOfferValue: 50,
  couponPrefix: '',
  couponValidityDays: 30,
  qrTag: '',
};

/**
 * M1-4's minimal Offers form (full redemption flow is M1-3, postponed).
 * Takes the target businessId explicitly, same convention as
 * ConnectNumberPanel — used from both Settings (owner) and the admin
 * business detail page (platform admin).
 */
export function OffersPanel({ businessId }: { businessId: string }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<OffersSettings>(EMPTY);
  const [displayPhoneDigits, setDisplayPhoneDigits] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const [offersRes, accountRes] = await Promise.all([
          fetch(`/api/business/offers?businessId=${businessId}`),
          fetch(`/api/business/whatsapp-accounts?businessId=${businessId}`),
        ]);
        if (offersRes.ok) {
          const data = await offersRes.json();
          setForm({
            welcomeOfferEnabled: data.settings.welcomeOfferEnabled,
            welcomeOfferType: data.settings.welcomeOfferType ?? 'amount_off',
            welcomeOfferValue: data.settings.welcomeOfferValue ?? 50,
            couponPrefix: data.settings.couponPrefix ?? '',
            couponValidityDays: data.settings.couponValidityDays ?? 30,
            qrTag: data.settings.qrTag ?? '',
          });
        }
        if (accountRes.ok) {
          const data = await accountRes.json();
          const digits = data.account?.display_phone?.replace(/\D/g, '') ?? null;
          setDisplayPhoneDigits(digits || null);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [businessId]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/business/offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId,
          welcomeOfferEnabled: form.welcomeOfferEnabled,
          welcomeOfferType: form.welcomeOfferType,
          welcomeOfferValue: form.welcomeOfferValue,
          couponPrefix: form.couponPrefix?.trim() || null,
          couponValidityDays: form.couponValidityDays,
          qrTag: form.qrTag?.trim().toLowerCase() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? 'Failed to save offers settings.');
      }
      toast.success('Offers settings saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save offers settings.');
    } finally {
      setSaving(false);
    }
  }, [businessId, form]);

  const qrLink =
    form.qrTag && displayPhoneDigits
      ? `https://wa.me/${displayPhoneDigits}?text=OFFERS%20%23${form.qrTag.trim().toLowerCase()}`
      : null;

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
      <CardHeader>
        <CardTitle className="text-white flex items-center gap-2">
          <Gift className="size-4" />
          Offers
        </CardTitle>
        <CardDescription className="text-slate-400">
          A welcome offer new contacts get on first opt-in, and the QR tag
          customers scan to claim it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between rounded-md border border-slate-700 bg-slate-800/40 p-3">
          <Label className="text-slate-300">Welcome offer</Label>
          <Switch
            checked={form.welcomeOfferEnabled}
            onCheckedChange={(checked) => setForm((f) => ({ ...f, welcomeOfferEnabled: checked }))}
          />
        </div>

        {form.welcomeOfferEnabled && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label className="text-slate-300">Type</Label>
              <Select
                value={form.welcomeOfferType ?? 'amount_off'}
                onValueChange={(v) => setForm((f) => ({ ...f, welcomeOfferType: v as OffersSettings['welcomeOfferType'] }))}
              >
                <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-slate-800 border-slate-700">
                  <SelectItem value="amount_off" className="text-white focus:bg-slate-700 focus:text-white">
                    Amount off (₹)
                  </SelectItem>
                  <SelectItem value="percent_off" className="text-white focus:bg-slate-700 focus:text-white">
                    Percent off (%)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label className="text-slate-300">Value</Label>
              <Input
                type="number"
                value={form.welcomeOfferValue ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, welcomeOfferValue: Number(e.target.value) }))}
                className="bg-slate-800 border-slate-700 text-white"
              />
            </div>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label className="text-slate-300">Coupon prefix</Label>
            <Input
              value={form.couponPrefix ?? ''}
              onChange={(e) => setForm((f) => ({ ...f, couponPrefix: e.target.value.toUpperCase() }))}
              placeholder="WELCOME"
              maxLength={8}
              className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
            />
            <p className="text-[11px] text-slate-500">A-Z / 0-9, up to 8 characters.</p>
          </div>
          <div className="space-y-2">
            <Label className="text-slate-300">Validity (days)</Label>
            <Input
              type="number"
              value={form.couponValidityDays ?? ''}
              onChange={(e) => setForm((f) => ({ ...f, couponValidityDays: Number(e.target.value) }))}
              className="bg-slate-800 border-slate-700 text-white"
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label className="text-slate-300">QR tag</Label>
          <Input
            value={form.qrTag ?? ''}
            onChange={(e) => setForm((f) => ({ ...f, qrTag: e.target.value.toLowerCase() }))}
            placeholder="counter1"
            maxLength={20}
            className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
          />
          <p className="text-[11px] text-slate-500">
            Lowercase letters/digits, 3-20 characters. Must be unique across every WACRM shop.
          </p>
        </div>

        {qrLink && (
          <div className="flex items-center gap-2 rounded-md border border-slate-700 bg-slate-800/40 p-3">
            <code className="flex-1 truncate text-xs text-slate-300">{qrLink}</code>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                navigator.clipboard.writeText(qrLink);
                toast.success('Link copied.');
              }}
              className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
            >
              <Copy className="size-3.5" />
              Copy
            </Button>
          </div>
        )}

        <Button onClick={handleSave} disabled={saving} className="bg-primary hover:bg-primary/90 text-primary-foreground">
          {saving ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              Saving…
            </>
          ) : (
            'Save offers'
          )}
        </Button>
      </CardContent>
    </Card>
  );
}
