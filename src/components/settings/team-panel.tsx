'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

interface Member {
  user_id: string;
  role: 'owner' | 'staff';
  full_name: string | null;
  email: string | null;
  created_at: string;
}

/**
 * Owner-only "invite staff" + roster panel (M1-2 item 4). Staff get
 * inbox/contacts/redeem — no settings/billing — enforced by the
 * settings page itself refusing to render for a staff viewer, not by
 * this panel (which never renders for them in the first place).
 */
export function TeamPanel() {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [inviting, setInviting] = useState(false);
  const [plan, setPlan] = useState<string | null>(null);
  const [staffLimit, setStaffLimit] = useState<number | null>(null);
  const [canInviteMore, setCanInviteMore] = useState(true);

  async function fetchRoster() {
    const res = await fetch('/api/business/staff');
    if (!res.ok) return;
    const body = await res.json();
    setMembers(body.members);
    setPlan(body.plan ?? null);
    setStaffLimit(body.staff_limit ?? null);
    setCanInviteMore(body.can_invite_more ?? true);
  }

  useEffect(() => {
    fetchRoster();
  }, []);

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setInviting(true);
    try {
      const res = await fetch('/api/business/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, fullName }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'Failed to invite staff member');
        return;
      }
      toast.success(`Invited ${email}`);
      setEmail('');
      setFullName('');
      fetchRoster();
    } finally {
      setInviting(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card className="border-slate-800 bg-slate-900">
        <CardContent className="p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">Invite staff</h3>
            {staffLimit !== null && (
              <Badge variant="outline" className="border-slate-700 text-slate-400 capitalize">
                {plan} · up to {staffLimit} staff
              </Badge>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Staff can use the inbox, contacts and redeem — not settings or billing.
          </p>
          {!canInviteMore ? (
            <div className="mt-4 flex items-center justify-between gap-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5">
              <p className="text-xs text-amber-300">
                You&apos;ve reached your {plan} plan&apos;s staff limit ({staffLimit}).
              </p>
              <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/30">Upgrade</Badge>
            </div>
          ) : (
            <form onSubmit={handleInvite} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex flex-1 flex-col gap-1.5">
                <Label htmlFor="staff-name">Name</Label>
                <Input id="staff-name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
              </div>
              <div className="flex flex-1 flex-col gap-1.5">
                <Label htmlFor="staff-email">Email</Label>
                <Input
                  id="staff-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" disabled={inviting}>
                <UserPlus className="size-4" />
                {inviting ? 'Inviting…' : 'Invite'}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card className="border-slate-800 bg-slate-900">
        <CardContent className="p-5">
          <h3 className="text-sm font-semibold text-white">Team</h3>
          {!members ? (
            <div className="flex justify-center py-6">
              <Loader2 className="size-5 animate-spin text-slate-400" />
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-slate-800">
              {members.map((m) => (
                <li key={m.user_id} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="text-sm text-white">{m.full_name ?? m.email}</p>
                    <p className="text-xs text-slate-500">{m.email}</p>
                  </div>
                  <Badge variant="outline" className="border-slate-700 text-slate-300 capitalize">
                    {m.role}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
