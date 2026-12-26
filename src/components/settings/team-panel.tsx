'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, UserPlus, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

interface Member {
  user_id: string;
  role: 'owner' | 'staff';
  full_name: string | null;
  email: string | null;
  created_at: string;
  invite_status: 'pending' | 'accepted' | null;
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
  const [savingRole, setSavingRole] = useState<string | null>(null);
  const [resending, setResending] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<Member | null>(null);
  const [removing, setRemoving] = useState(false);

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

  /** P0 admin/client management Part C: 409 here means the last-owner
   *  invariant (server-side, src/lib/business/roles.ts's countOwners)
   *  rejected the change — surfaced as a toast, roster left as-is. */
  async function handleRoleChange(member: Member, role: 'owner' | 'staff') {
    setSavingRole(member.user_id);
    try {
      const res = await fetch(`/api/business/staff/${member.user_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'Failed to change role');
        return;
      }
      toast.success(`${member.full_name ?? member.email} is now ${role}`);
      fetchRoster();
    } finally {
      setSavingRole(null);
    }
  }

  async function handleResend(member: Member) {
    setResending(member.user_id);
    try {
      const res = await fetch(`/api/business/staff/${member.user_id}/resend`, { method: 'POST' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'Failed to resend invite');
        return;
      }
      toast.success(`Invite re-sent to ${member.email}`);
    } finally {
      setResending(null);
    }
  }

  async function handleConfirmRemove() {
    if (!removeTarget) return;
    setRemoving(true);
    try {
      const res = await fetch(`/api/business/staff/${removeTarget.user_id}`, { method: 'DELETE' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'Failed to remove member');
        return;
      }
      toast.success(removeTarget.invite_status === 'pending' ? 'Invite revoked' : 'Member removed');
      setRemoveTarget(null);
      fetchRoster();
    } finally {
      setRemoving(false);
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
              {members.map((m) => {
                const ownerCount = members.filter((x) => x.role === 'owner').length;
                const isLastOwner = m.role === 'owner' && ownerCount <= 1;
                return (
                  <li key={m.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <p className="text-sm text-white">{m.full_name ?? m.email}</p>
                      <p className="text-xs text-slate-500">{m.email}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {m.invite_status === 'pending' && (
                        <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/30">Invited</Badge>
                      )}
                      <Select
                        value={m.role}
                        onValueChange={(val) => handleRoleChange(m, val as 'owner' | 'staff')}
                        disabled={savingRole === m.user_id || isLastOwner}
                      >
                        <SelectTrigger className="h-8 w-24 border-slate-700 bg-slate-950 text-white capitalize">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="border-slate-700 bg-slate-800">
                          <SelectItem value="owner" className="text-white focus:bg-slate-700 focus:text-white">
                            Owner
                          </SelectItem>
                          <SelectItem value="staff" className="text-white focus:bg-slate-700 focus:text-white">
                            Staff
                          </SelectItem>
                        </SelectContent>
                      </Select>
                      {m.invite_status === 'pending' && (
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="size-8 border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
                          title="Resend invite"
                          disabled={resending === m.user_id}
                          onClick={() => handleResend(m)}
                        >
                          <Send className="size-3.5" />
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="size-8 border-red-900/50 bg-transparent text-red-400 hover:bg-red-500/10 disabled:opacity-40"
                        title={m.invite_status === 'pending' ? 'Revoke invite' : 'Remove from team'}
                        disabled={isLastOwner}
                        onClick={() => setRemoveTarget(m)}
                      >
                        <X className="size-3.5" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={removeTarget !== null} onOpenChange={(open) => !open && setRemoveTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {removeTarget?.invite_status === 'pending' ? 'Revoke this invite?' : 'Remove this team member?'}
            </DialogTitle>
            <DialogDescription>
              {removeTarget?.invite_status === 'pending'
                ? `${removeTarget?.email} hasn't accepted yet. They'll no longer be able to use the invite link.`
                : `${removeTarget?.full_name ?? removeTarget?.email} will immediately lose access to this business.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setRemoveTarget(null)} disabled={removing}>
              Cancel
            </Button>
            <Button type="button" onClick={handleConfirmRemove} disabled={removing}>
              {removing ? 'Removing…' : 'Confirm'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
