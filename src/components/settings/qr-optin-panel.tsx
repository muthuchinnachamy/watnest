'use client';

import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { toast } from 'sonner';
import { slugifySource, buildOptInWaLink, STANDEE_SMALL_PRINT } from '@/lib/contacts/qr-optin';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Download, Loader2, Printer, Save } from 'lucide-react';

const SOURCE_OPTIONS = [
  { value: 'counter', label: 'Counter standee' },
  { value: 'bill', label: 'Printed on bill' },
  { value: 'bag', label: 'Carry bag' },
  { value: 'poster', label: 'Poster' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'custom', label: 'Custom…' },
];

const DEFAULT_HEADLINE_EN =
  "Scan & say Hi — get today's offers + ₹50 off your next visit";
const DEFAULT_HEADLINE_TA =
  'ஸ்கேன் செய்து Hi சொல்லுங்கள் — இன்றைய சலுகைகள் + அடுத்த முறை ₹50 தள்ளுபடி';

/**
 * Takes the target businessId explicitly, same convention as
 * ConnectNumberPanel/OffersPanel — the business the signed-in user
 * belongs to, resolved once by the Settings page itself.
 */
export function QrOptInPanel({ businessId }: { businessId: string }) {
  const supabase = createClient();
  const { user, loading: authLoading, showLegacyWhatsappConfig } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [businessName, setBusinessName] = useState('');
  const [displayPhone, setDisplayPhone] = useState<string | null>(null);

  const [sourceOption, setSourceOption] = useState('counter');
  const [customLabel, setCustomLabel] = useState('');

  const [headlineEn, setHeadlineEn] = useState('');
  const [headlineTa, setHeadlineTa] = useState('');

  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrError, setQrError] = useState('');

  const source =
    sourceOption === 'custom' ? slugifySource(customLabel) : sourceOption;
  const waText = `OFFERS #${source}`;
  const waLink = buildOptInWaLink(displayPhone, waText);

  const fetchData = useCallback(async () => {
    setLoading(true);

    const [bizRes, settingsRes, accountRes] = await Promise.all([
      supabase.from('businesses').select('name').eq('id', businessId).maybeSingle(),
      supabase
        .from('consent_settings')
        .select('standee_headline_en, standee_headline_ta')
        .eq('business_id', businessId)
        .maybeSingle(),
      fetch(`/api/business/whatsapp-accounts?businessId=${businessId}`)
        .then((r) => r.json())
        .catch(() => null),
    ]);

    setBusinessName(bizRes.data?.name ?? '');
    setHeadlineEn(settingsRes.data?.standee_headline_en ?? '');
    setHeadlineTa(settingsRes.data?.standee_headline_ta ?? '');

    let resolvedPhone: string | null = accountRes?.account?.display_phone ?? null;

    // Legacy fallback — only for a deployment that still has
    // LEGACY_WHATSAPP_CONFIG=true, and only when there's genuinely no
    // whatsapp_accounts row yet (a business connected via Connect
    // Number always takes priority).
    if (!resolvedPhone && showLegacyWhatsappConfig) {
      const legacy = await fetch('/api/whatsapp/config', { method: 'GET' })
        .then((r) => r.json())
        .catch(() => null);
      resolvedPhone = legacy?.phone_info?.display_phone_number ?? null;
    }

    setDisplayPhone(resolvedPhone);
    setLoading(false);
  }, [supabase, businessId, showLegacyWhatsappConfig]);

  useEffect(() => {
    if (authLoading) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchData();
  }, [authLoading, fetchData]);

  useEffect(() => {
    if (!waLink) {
      // No business number yet — nothing to render, and no async
      // QRCode.toDataURL call will follow on this path, so this is
      // the only state update this effect makes here, not a step in
      // a cascade.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(waLink, { width: 512, margin: 1 })
      .then((url) => {
        if (!cancelled) {
          setQrDataUrl(url);
          setQrError('');
        }
      })
      .catch(() => {
        if (!cancelled) setQrError('Failed to generate QR code');
      });
    return () => {
      cancelled = true;
    };
  }, [waLink]);

  async function handleSaveHeadline() {
    if (!user || !businessId) return;
    setSaving(true);
    const { error } = await supabase.from('consent_settings').upsert(
      {
        user_id: user.id,
        business_id: businessId,
        standee_headline_en: headlineEn.trim() || null,
        standee_headline_ta: headlineTa.trim() || null,
      },
      { onConflict: 'business_id' },
    );
    if (error) {
      toast.error('Failed to save standee headline');
    } else {
      toast.success('Standee headline saved');
    }
    setSaving(false);
  }

  function handlePrint() {
    window.print();
  }

  const shopName = businessName || 'Your Shop';
  const displayHeadlineEn = headlineEn || DEFAULT_HEADLINE_EN;
  const displayHeadlineTa = headlineTa || DEFAULT_HEADLINE_TA;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .standee-print-area, .standee-print-area * { visibility: visible; }
          .standee-print-area {
            position: absolute; top: 0; left: 0; width: 100%;
          }
          @page { size: A5; margin: 10mm; }
        }
      `}</style>

      {!waLink && (
        <Card className="bg-amber-950/40 border-amber-600/40">
          <CardContent className="py-4 text-sm text-amber-100/80">
            Connect your WhatsApp number first — the QR link needs your business number.{' '}
            <Link href="/settings?tab=connect-number" className="font-medium text-amber-200 underline">
              Go to Connect Number
            </Link>
          </CardContent>
        </Card>
      )}

      <div className="no-print grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
            <CardHeader>
              <CardTitle className="text-white">Source</CardTitle>
              <CardDescription className="text-slate-400">
                Where this QR will be placed — tracked as the opt-in channel so you can see
                what&apos;s working.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Select value={sourceOption} onValueChange={(val) => setSourceOption(val ?? 'counter')}>
                <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-slate-800 border-slate-700">
                  {SOURCE_OPTIONS.map((opt) => (
                    <SelectItem
                      key={opt.value}
                      value={opt.value}
                      className="text-white focus:bg-slate-700 focus:text-white"
                    >
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {sourceOption === 'custom' && (
                <Input
                  value={customLabel}
                  onChange={(e) => setCustomLabel(e.target.value)}
                  placeholder="e.g. Diwali Stall"
                  className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
                />
              )}
              <p className="text-xs text-slate-500 font-mono">{waText}</p>
            </CardContent>
          </Card>

          <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
            <CardHeader>
              <CardTitle className="text-white">Standee headline</CardTitle>
              <CardDescription className="text-slate-400">
                Shown large on the printed standee. Leave blank to use the defaults shown
                below.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-slate-300">English</Label>
                <Input
                  value={headlineEn}
                  onChange={(e) => setHeadlineEn(e.target.value)}
                  placeholder={DEFAULT_HEADLINE_EN}
                  className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-slate-300">Tamil</Label>
                <Input
                  value={headlineTa}
                  onChange={(e) => setHeadlineTa(e.target.value)}
                  placeholder={DEFAULT_HEADLINE_TA}
                  className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
                />
              </div>
              <Button
                onClick={handleSaveHeadline}
                disabled={saving}
                size="sm"
                className="bg-primary hover:bg-primary/90 text-primary-foreground"
              >
                {saving ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Save className="size-3.5" />
                )}
                Save Headline
              </Button>
            </CardContent>
          </Card>

          <div className="flex flex-wrap gap-3">
            {qrDataUrl && (
              <a
                href={qrDataUrl}
                download={`wacrm-qr-${source || 'optin'}.png`}
                className="inline-flex"
                onClick={() => {
                  fetch('/api/business/qr-optin/mark-downloaded', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ businessId }),
                  }).catch(() => {});
                }}
              >
                <Button
                  variant="outline"
                  className="border-slate-700 text-slate-300 hover:bg-slate-800"
                >
                  <Download className="size-4" />
                  Download QR (PNG)
                </Button>
              </a>
            )}
            <Button
              onClick={handlePrint}
              disabled={!qrDataUrl}
              className="bg-primary hover:bg-primary/90 text-primary-foreground"
            >
              <Printer className="size-4" />
              Print Standee (A5)
            </Button>
          </div>
        </div>

        <div>
          <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
            <CardHeader>
              <CardTitle className="text-white text-base">QR preview</CardTitle>
            </CardHeader>
            <CardContent>
              {qrError ? (
                <p className="text-sm text-red-400">{qrError}</p>
              ) : qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qrDataUrl} alt="Opt-in QR code" className="w-full rounded-lg" />
              ) : (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="size-5 animate-spin text-slate-500" />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Printable standee — hidden on screen via height:0/overflow, shown only in print via the @media print rule above. */}
      <div className="standee-print-area mx-auto flex max-w-md flex-col items-center gap-4 overflow-hidden p-8 text-center text-black">
        <h1 className="text-2xl font-bold">{shopName}</h1>
        {qrDataUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={qrDataUrl} alt="Opt-in QR code" className="w-64" />
        )}
        <p className="text-lg font-semibold">{displayHeadlineEn}</p>
        <p className="text-lg font-semibold">{displayHeadlineTa}</p>
        <p className="text-xs text-gray-600">{STANDEE_SMALL_PRINT}</p>
      </div>
    </div>
  );
}
