'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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

const BUSINESS_TYPES = ['dress', 'grocery', 'restaurant', 'builder', 'other'] as const;
const PLANS = ['starter', 'growth', 'pro'] as const;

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
  const [type, setType] = useState<string>(initialValues?.type ?? 'dress');
  const [city, setCity] = useState(initialValues?.city ?? '');
  const [ownerName, setOwnerName] = useState(initialValues?.ownerName ?? '');
  const [ownerPhone, setOwnerPhone] = useState(initialValues?.ownerPhone ?? '');
  const [ownerEmail, setOwnerEmail] = useState(initialValues?.ownerEmail ?? '');
  const [plan, setPlan] = useState<string>(initialValues?.plan ?? 'starter');
  const [logo, setLogo] = useState<File | null>(null);

  function reset() {
    setName(initialValues?.name ?? '');
    setType(initialValues?.type ?? 'dress');
    setCity(initialValues?.city ?? '');
    setOwnerName(initialValues?.ownerName ?? '');
    setOwnerPhone(initialValues?.ownerPhone ?? '');
    setOwnerEmail(initialValues?.ownerEmail ?? '');
    setPlan(initialValues?.plan ?? 'starter');
    setLogo(null);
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
      if (logo) form.set('logo', logo);

      const res = await fetch('/api/admin/businesses', { method: 'POST', body: form });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'Failed to create business');
        return;
      }
      toast.success(`${name} created — owner invite sent to ${ownerEmail}`);
      setOpen(false);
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
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="biz-name">Business name</Label>
              <Input id="biz-name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Type</Label>
              <Select value={type} onValueChange={(v) => setType(v ?? 'dress')}>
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
              <Select value={plan} onValueChange={(v) => setPlan(v ?? 'starter')}>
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
          </div>
          <DialogFooter>
            <Button type="submit" disabled={saving}>
              {saving ? 'Creating…' : 'Create business'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
