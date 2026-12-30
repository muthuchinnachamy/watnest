'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { createClient } from '@/lib/supabase/client';
import { LANGUAGES } from '@/lib/i18n/languages';

/**
 * Part D3's "Settings fields the packs need" — owner_notify_phone
 * (used by D2's "Test on my phone"), UPI ID + QR, store address/maps
 * link/timings, delivery areas, real-estate budget/location lists,
 * languages. One combined card since these are all low-traffic,
 * rarely-changed pack-config fields, not a high-traffic settings
 * surface that needs its own tab-within-a-tab.
 */

interface PackSettings {
  ownerNotifyPhone: string | null;
  languages: string[];
  upiId: string | null;
  upiQrAssetUrl: string | null;
  storeAddress: string | null;
  mapsLink: string | null;
  timings: string | null;
  deliveryAreas: string[];
  realEstateBudgetRanges: string[];
  realEstateLocations: string[];
}

const EMPTY: PackSettings = {
  ownerNotifyPhone: null,
  languages: ['en'],
  upiId: null,
  upiQrAssetUrl: null,
  storeAddress: null,
  mapsLink: null,
  timings: null,
  deliveryAreas: [],
  realEstateBudgetRanges: [],
  realEstateLocations: [],
};

function ListEditor({
  label,
  values,
  onChange,
  placeholder,
}: {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
}) {
  return (
    <div className="space-y-2">
      <Label className="text-slate-300">{label}</Label>
      <div className="space-y-1.5">
        {values.map((v, i) => (
          <div key={i} className="flex gap-2">
            <Input
              value={v}
              placeholder={placeholder}
              onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))}
              className="bg-slate-800"
            />
            <Button type="button" variant="ghost" size="icon" onClick={() => onChange(values.filter((_, j) => j !== i))}>
              <X className="size-4" />
            </Button>
          </div>
        ))}
      </div>
      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...values, ''])}>
        <Plus className="size-3.5" />
        Add
      </Button>
    </div>
  );
}

export function BusinessPackSettingsPanel({ businessId }: { businessId: string }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingQr, setUploadingQr] = useState(false);
  const [form, setForm] = useState<PackSettings>(EMPTY);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/business/pack-settings?businessId=${businessId}`);
        if (res.ok) {
          const data = await res.json();
          setForm(data.settings);
        }
      } catch (err) {
        console.error(err);
        toast.error("Couldn't load business settings.");
      } finally {
        setLoading(false);
      }
    })();
  }, [businessId]);

  async function handleQrUpload(file: File) {
    setUploadingQr(true);
    try {
      const supabase = createClient();
      const ext = file.name.split('.').pop() || 'png';
      const path = `${businessId}/upi-qr-${Date.now()}.${ext}`;
      const { error: uploadError } = await supabase.storage.from('business-assets').upload(path, file, {
        contentType: file.type,
        upsert: true,
      });
      if (uploadError) throw new Error(`Upload failed: ${uploadError.message}`);
      const {
        data: { publicUrl },
      } = supabase.storage.from('business-assets').getPublicUrl(path);
      setForm((prev) => ({ ...prev, upiQrAssetUrl: publicUrl }));
      toast.success('QR image uploaded — click Save to apply.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingQr(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      const res = await fetch('/api/business/pack-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId, ...form }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `${res.status}`);
      toast.success('Business settings saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  }

  function toggleLanguage(code: string, enabled: boolean) {
    setForm((prev) => ({
      ...prev,
      languages: enabled ? [...prev.languages, code] : prev.languages.filter((c) => c !== code),
    }));
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="size-6 animate-spin text-slate-400" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card className="border-slate-700 bg-slate-900">
        <CardHeader>
          <CardTitle className="text-white">Business details</CardTitle>
          <CardDescription>Used by your industry pack&apos;s flows and templates.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-slate-300">Owner notify phone (E.164)</Label>
            <Input
              value={form.ownerNotifyPhone ?? ''}
              onChange={(e) => setForm((p) => ({ ...p, ownerNotifyPhone: e.target.value || null }))}
              placeholder="+919876543210"
              className="bg-slate-800"
            />
            <p className="text-xs text-slate-500">
              Where owner notifications and &quot;Test on my phone&quot; (Automation → Flows) are sent.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label className="text-slate-300">Languages</Label>
            <div className="flex gap-4">
              {LANGUAGES.filter((l) => l.enabled).map((l) => (
                <label key={l.code} className="flex items-center gap-2 text-sm text-slate-300">
                  <input
                    type="checkbox"
                    checked={form.languages.includes(l.code)}
                    onChange={(e) => toggleLanguage(l.code, e.target.checked)}
                  />
                  {l.label}
                </label>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-slate-300">UPI ID</Label>
              <Input
                value={form.upiId ?? ''}
                onChange={(e) => setForm((p) => ({ ...p, upiId: e.target.value || null }))}
                placeholder="shop@okaxis"
                className="bg-slate-800"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-slate-300">UPI QR image</Label>
              <div className="flex items-center gap-3">
                {form.upiQrAssetUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={form.upiQrAssetUrl} alt="UPI QR" className="size-12 rounded border border-slate-700 object-cover" />
                )}
                <Input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={uploadingQr}
                  onChange={(e) => e.target.files?.[0] && handleQrUpload(e.target.files[0])}
                  className="bg-slate-800"
                />
                {uploadingQr && <Loader2 className="size-4 shrink-0 animate-spin text-slate-400" />}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-slate-300">Store address</Label>
            <Textarea
              value={form.storeAddress ?? ''}
              onChange={(e) => setForm((p) => ({ ...p, storeAddress: e.target.value || null }))}
              className="bg-slate-800"
              rows={2}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-slate-300">Maps link</Label>
              <Input
                value={form.mapsLink ?? ''}
                onChange={(e) => setForm((p) => ({ ...p, mapsLink: e.target.value || null }))}
                placeholder="https://maps.google.com/?q=..."
                className="bg-slate-800"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-slate-300">Timings</Label>
              <Input
                value={form.timings ?? ''}
                onChange={(e) => setForm((p) => ({ ...p, timings: e.target.value || null }))}
                placeholder="Mon-Sat 10am-8pm"
                className="bg-slate-800"
              />
            </div>
          </div>

          <ListEditor
            label="Delivery areas"
            values={form.deliveryAreas}
            onChange={(deliveryAreas) => setForm((p) => ({ ...p, deliveryAreas }))}
            placeholder="e.g. Anna Nagar"
          />
          <ListEditor
            label="Real estate — budget ranges"
            values={form.realEstateBudgetRanges}
            onChange={(realEstateBudgetRanges) => setForm((p) => ({ ...p, realEstateBudgetRanges }))}
            placeholder="e.g. ₹50L - ₹75L"
          />
          <ListEditor
            label="Real estate — locations"
            values={form.realEstateLocations}
            onChange={(realEstateLocations) => setForm((p) => ({ ...p, realEstateLocations }))}
            placeholder="e.g. Velachery"
          />

          <div className="flex justify-end border-t border-slate-800 pt-4">
            <Button onClick={handleSave} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              Save
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
