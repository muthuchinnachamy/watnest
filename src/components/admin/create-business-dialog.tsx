'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ShareOnboardingMessage } from '@/components/admin/share-onboarding-message';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PLANS } from '@/lib/plans/features';

// Part H's industry list — legacy values ('dress', 'builder', etc.)
// stay valid server-side (migration 056) but the wizard only offers
// this list going forward.
const BUSINESS_TYPES = ['dress_shop', 'real_estate', 'grocery', 'restaurant_catering', 'digital_marketing_agency', 'other'] as const;
const LANGUAGES = ['en', 'ta', 'both'] as const;
const BILLING_CYCLES = ['monthly', 'yearly'] as const;
const CONNECTION_TYPES = ['api_only', 'coexistence'] as const;

const LANGUAGE_LABELS: Record<(typeof LANGUAGES)[number], string> = { en: 'English', ta: 'Tamil', both: 'Both' };
const CONNECTION_TYPE_LABELS: Record<(typeof CONNECTION_TYPES)[number], string> = {
  api_only: 'API only',
  coexistence: 'Coexistence (keeps the WhatsApp Business app)',
};

export interface CreateBusinessInitialValues {
  name?: string;
  type?: string;
  city?: string;
  ownerName?: string;
  ownerPhone?: string;
  ownerEmail?: string;
  plan?: string;
}

interface CreatedBusiness {
  id: string;
  name: string;
}

export function CreateBusinessDialog({
  onCreated,
  initialValues,
  trigger,
}: {
  onCreated: (business?: CreatedBusiness) => void;
  /** Pre-fills the form — used by /admin/leads' "Convert to business"
   *  action to carry over the lead's name/phone/business type/area. */
  initialValues?: CreateBusinessInitialValues;
  /** Overrides the default "Create business" button as the dialog's opener. */
  trigger?: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(initialValues?.name ?? '');
  const [type, setType] = useState<string>(initialValues?.type ?? 'dress_shop');
  const [city, setCity] = useState(initialValues?.city ?? '');
  const [ownerName, setOwnerName] = useState(initialValues?.ownerName ?? '');
  const [ownerPhone, setOwnerPhone] = useState(initialValues?.ownerPhone ?? '');
  const [ownerEmail, setOwnerEmail] = useState(initialValues?.ownerEmail ?? '');
  const [plan, setPlan] = useState<string>(initialValues?.plan ?? 'business');
  const [logo, setLogo] = useState<File | null>(null);
  const [language, setLanguage] = useState<string>('both');
  const [billingCycle, setBillingCycle] = useState<string>('monthly');
  const [setupFeePaid, setSetupFeePaid] = useState(false);
  const [setupFeeReference, setSetupFeeReference] = useState('');
  const [connectionType, setConnectionType] = useState<string>('api_only');
  const [notes, setNotes] = useState('');
  const [created, setCreated] = useState<CreatedBusiness | null>(null);

  function reset() {
    setName(initialValues?.name ?? '');
    setType(initialValues?.type ?? 'dress_shop');
    setCity(initialValues?.city ?? '');
    setOwnerName(initialValues?.ownerName ?? '');
    setOwnerPhone(initialValues?.ownerPhone ?? '');
    setOwnerEmail(initialValues?.ownerEmail ?? '');
    setPlan(initialValues?.plan ?? 'business');
    setLogo(null);
    setLanguage('both');
    setBillingCycle('monthly');
    setSetupFeePaid(false);
    setSetupFeeReference('');
    setConnectionType('api_only');
    setNotes('');
    setCreated(null);
  }

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) reset();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const form = new FormData();
      form.set('name', name);
      form.set('type', type);
      form.set('city', city);
      form.set('ownerName', ownerName);
      form.set('ownerPhone', ownerPhone);
      form.set('ownerEmail', ownerEmail);
      form.set('plan', plan);
      form.set('language', language);
      form.set('billingCycle', billingCycle);
      form.set('setupFeePaid', String(setupFeePaid));
      if (setupFeeReference) form.set('setupFeeReference', setupFeeReference);
      form.set('connectionType', connectionType);
      if (notes) form.set('notes', notes);
      if (logo) form.set('logo', logo);

      const res = await fetch('/api/admin/businesses', { method: 'POST', body: form });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'Failed to create business');
        return;
      }
      toast.success(`${name} created — owner invite sent to ${ownerEmail}`);
      setCreated(body.business);
      onCreated(body.business);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={trigger ?? <Button><Plus className="size-4" />Create business</Button>} />
      <DialogContent className="bg-slate-900 text-slate-100 ring-slate-700">
        <DialogHeader>
          <DialogTitle>Create business</DialogTitle>
          <DialogDescription className="text-slate-400">
            Creates the business and emails the owner an invite to set up their account.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {!created && <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="biz-name">Business name</Label>
              <Input id="biz-name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Type</Label>
              <Select value={type} onValueChange={(v) => setType(v ?? 'dress_shop')}>
                <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-slate-800 border-slate-700">
                  {BUSINESS_TYPES.map((t) => (
                    <SelectItem key={t} value={t} className="capitalize">
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="biz-city">City</Label>
              <Input id="biz-city" value={city} onChange={(e) => setCity(e.target.value)} required />
            </div>
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="owner-name">Owner name</Label>
              <Input id="owner-name" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="owner-phone">Owner phone</Label>
              <Input id="owner-phone" value={ownerPhone} onChange={(e) => setOwnerPhone(e.target.value)} required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="owner-email">Owner email</Label>
              <Input
                id="owner-email"
                type="email"
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Plan</Label>
              <Select value={plan} onValueChange={(v) => setPlan(v ?? 'business')}>
                <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-slate-800 border-slate-700">
                  {PLANS.map((p) => (
                    <SelectItem key={p} value={p} className="capitalize">
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="biz-logo">Logo</Label>
              <Input
                id="biz-logo"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => setLogo(e.target.files?.[0] ?? null)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Language</Label>
              <Select value={language} onValueChange={(v) => setLanguage(v ?? 'both')}>
                <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-slate-800 border-slate-700">
                  {LANGUAGES.map((l) => (
                    <SelectItem key={l} value={l}>
                      {LANGUAGE_LABELS[l]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Billing cycle</Label>
              <Select value={billingCycle} onValueChange={(v) => setBillingCycle(v ?? 'monthly')}>
                <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-slate-800 border-slate-700">
                  {BILLING_CYCLES.map((b) => (
                    <SelectItem key={b} value={b} className="capitalize">
                      {b}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Connection type</Label>
              <Select value={connectionType} onValueChange={(v) => setConnectionType(v ?? 'api_only')}>
                <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-slate-800 border-slate-700">
                  {CONNECTION_TYPES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {CONNECTION_TYPE_LABELS[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="setup-fee-paid"
                type="checkbox"
                checked={setupFeePaid}
                onChange={(e) => setSetupFeePaid(e.target.checked)}
                className="size-4"
              />
              <Label htmlFor="setup-fee-paid">Setup fee paid</Label>
            </div>
            {setupFeePaid && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="setup-fee-ref">Payment reference</Label>
                <Input id="setup-fee-ref" value={setupFeeReference} onChange={(e) => setSetupFeeReference(e.target.value)} />
              </div>
            )}
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="biz-notes">Notes</Label>
              <Textarea id="biz-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </div>
          </div>}
          {created ? (
            <ShareOnboardingMessage
              businessName={created.name}
              ownerName={ownerName}
              ownerPhone={ownerPhone}
              connectionType={connectionType === 'coexistence' ? 'coexistence' : 'api_only'}
              loginUrl={`${typeof window !== 'undefined' ? window.location.origin : ''}/login`}
            />
          ) : null}
          <DialogFooter>
            {created ? (
              <Button type="button" onClick={() => setOpen(false)}>
                Done
              </Button>
            ) : (
              <Button type="submit" disabled={saving}>
                {saving ? 'Creating…' : 'Create business'}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
