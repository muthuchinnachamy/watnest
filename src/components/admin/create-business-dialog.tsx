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

export function CreateBusinessDialog({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('dress');
  const [city, setCity] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [plan, setPlan] = useState<string>('starter');
  const [logo, setLogo] = useState<File | null>(null);

  function reset() {
    setName('');
    setType('dress');
    setCity('');
    setOwnerName('');
    setOwnerPhone('');
    setOwnerEmail('');
    setPlan('starter');
    setLogo(null);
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
      reset();
      setOpen(false);
      onCreated();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button><Plus className="size-4" />Create business</Button>} />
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
