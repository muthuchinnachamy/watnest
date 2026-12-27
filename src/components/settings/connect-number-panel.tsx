'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Plug, CheckCircle2, XCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';

interface ConnectStep {
  step: string;
  ok: boolean;
  message: string;
}

interface WhatsAppAccount {
  phone_number_id: string;
  waba_id: string | null;
  display_phone: string | null;
  display_name: string | null;
  status: string | null;
  name_status: string | null;
  quality_rating: string | null;
  messaging_limit: string | null;
}

const qualityColors: Record<string, string> = {
  GREEN: 'bg-primary/20 text-primary border-primary/30',
  YELLOW: 'bg-yellow-600/20 text-yellow-400 border-yellow-600/30',
  RED: 'bg-red-600/20 text-red-400 border-red-600/30',
};

/**
 * M1-4 "Connect number (manual)" panel. Takes the target businessId
 * explicitly — used both from Settings (the owner's own business) and
 * from the admin business detail page (any business, platform-admin
 * only) — the API route (requireBusinessAccess) enforces who may act
 * on which businessId; this component doesn't duplicate that check.
 *
 * `connectionType` (migration 056) only changes the copy: for
 * `'api_only'` businesses this IS the "Finish setup" step (STATUS.md
 * open item 2) — same connect-number flow underneath, since the
 * client's own Embedded Signup already created the WABA/number;
 * there's nothing new to build, just the right words and the PIN
 * field already below for the number's existing 2-step PIN.
 */
export function ConnectNumberPanel({
  businessId,
  connectionType = null,
}: {
  businessId: string;
  connectionType?: 'coexistence' | 'api_only' | null;
}) {
  const [wabaId, setWabaId] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [pin, setPin] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [steps, setSteps] = useState<ConnectStep[]>([]);
  const [account, setAccount] = useState<WhatsAppAccount | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchAccount = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/business/whatsapp-accounts?businessId=${businessId}`);
      if (res.ok) {
        const data = await res.json();
        setAccount(data.account ?? null);
        if (data.account) {
          setWabaId(data.account.waba_id ?? '');
          setPhoneNumberId(data.account.phone_number_id ?? '');
        }
      }
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    fetchAccount();
  }, [fetchAccount]);

  async function handleConnect() {
    if (!wabaId.trim() || !phoneNumberId.trim()) {
      toast.error('Enter both the WABA id and the phone number id.');
      return;
    }
    if (pin.trim() && !/^\d{6}$/.test(pin.trim())) {
      toast.error('PIN must be exactly 6 digits.');
      return;
    }
    setConnecting(true);
    setSteps([]);
    try {
      const res = await fetch('/api/business/whatsapp-accounts/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId,
          wabaId: wabaId.trim(),
          phoneNumberId: phoneNumberId.trim(),
          pin: pin.trim() || undefined,
        }),
      });
      const data = await res.json();
      setSteps(data.steps ?? []);
      if (res.ok && data.success) {
        toast.success('WhatsApp number connected.');
        await fetchAccount();
      } else {
        toast.error(data.steps?.at(-1)?.message ?? data.error ?? 'Connect failed.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Connect failed.');
    } finally {
      setConnecting(false);
    }
  }

  return (
    <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
      <CardHeader>
        <CardTitle className="text-white flex items-center gap-2">
          <Plug className="size-4" />
          {connectionType === 'api_only' ? 'Finish setup' : 'Connect number (manual)'}
        </CardTitle>
        <CardDescription className="text-slate-400">
          {connectionType === 'api_only'
            ? "The client completed their own Embedded Signup. Once our system user is assigned to their WABA, enter its WABA id and phone number id below to finish linking it in Watnest."
            : "Share this shop's WhatsApp account with us as a partner, then enter its WABA id and phone number id below."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="size-5 animate-spin text-slate-400" />
          </div>
        ) : (
          <>
            {account && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-slate-700 bg-slate-800/50 p-3">
                <span className="text-sm text-white">{account.display_name ?? account.display_phone ?? account.phone_number_id}</span>
                <Badge className="text-xs border bg-slate-700/40 text-slate-300 border-slate-600">
                  {account.status ?? 'unknown'}
                </Badge>
                {account.name_status && (
                  <Badge className="text-xs border bg-slate-700/40 text-slate-300 border-slate-600">
                    name: {account.name_status}
                  </Badge>
                )}
                {account.quality_rating && (
                  <Badge className={`text-xs border ${qualityColors[account.quality_rating] ?? 'bg-slate-700/40 text-slate-300 border-slate-600'}`}>
                    quality: {account.quality_rating}
                  </Badge>
                )}
                {account.messaging_limit && (
                  <Badge className="text-xs border bg-slate-700/40 text-slate-300 border-slate-600">
                    limit: {account.messaging_limit}
                  </Badge>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={fetchAccount}
                  className="ml-auto text-slate-400 hover:text-white"
                  title="Refresh health"
                >
                  <RefreshCw className="size-4" />
                </Button>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label className="text-slate-300">WABA id</Label>
                <Input
                  value={wabaId}
                  onChange={(e) => setWabaId(e.target.value)}
                  placeholder="e.g. 123456789012345"
                  className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-slate-300">Phone number id</Label>
                <Input
                  value={phoneNumberId}
                  onChange={(e) => setPhoneNumberId(e.target.value)}
                  placeholder="e.g. 109876543210987"
                  className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-slate-300">Registration PIN (only if already set)</Label>
              <Input
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="Leave blank for a brand-new number"
                maxLength={6}
                className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 sm:max-w-xs"
              />
              <p className="text-xs text-slate-500">
                If this number already went through the client&apos;s own Embedded Signup and has
                WhatsApp&apos;s 2-step verification PIN set, enter it here — otherwise leave blank
                and we&apos;ll generate one.
              </p>
            </div>

            <Button
              onClick={handleConnect}
              disabled={connecting}
              className="bg-primary hover:bg-primary/90 text-primary-foreground"
            >
              {connecting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Connecting…
                </>
              ) : (
                'Connect number'
              )}
            </Button>

            {steps.length > 0 && (
              <ul className="space-y-1.5 rounded-md border border-slate-700 bg-slate-800/40 p-3">
                {steps.map((s, i) => (
                  <li key={`${s.step}-${i}`} className="flex items-start gap-2 text-sm">
                    {s.ok ? (
                      <CheckCircle2 className="size-4 text-primary shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="size-4 text-red-400 shrink-0 mt-0.5" />
                    )}
                    <span className={s.ok ? 'text-slate-300' : 'text-red-300'}>
                      <span className="font-medium capitalize">{s.step}:</span> {s.message}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
