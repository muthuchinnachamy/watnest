'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Loader2, ShieldAlert } from 'lucide-react';
import { CreateBusinessDialog } from '@/components/admin/create-business-dialog';

interface AdminBusinessRow {
  id: string;
  name: string;
  type: string | null;
  city: string | null;
  plan: string;
  status: string;
  trial_ends_at: string | null;
  trial_ending_soon: boolean;
  created_at: string;
  owner: { full_name: string; email: string } | null;
  whatsapp_account: {
    phone_number_id: string;
    display_name: string | null;
    status: string;
    token_source: string;
  } | null;
  opt_in_count: number;
  last_broadcast_at: string | null;
}

const STATUS_CLASSES: Record<string, string> = {
  connected: 'bg-primary/10 text-primary border-primary/20',
  disconnected: 'bg-slate-500/10 text-slate-400 border-slate-500/20',
};

/**
 * Platform-admin-only cross-business view (M1-2). Gated at the
 * middleware/page level by PLATFORM_ADMIN_EMAILS (not profile.role,
 * which migration 024 used) — this component itself just tries the
 * fetch and shows "restricted" on a 403 rather than re-deriving the
 * admin check client-side.
 */
export default function AdminBusinessesPage() {
  const [rows, setRows] = useState<AdminBusinessRow[] | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await fetch('/api/admin/businesses');
    if (res.status === 403) {
      setForbidden(true);
      return;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? `Request failed: ${res.status}`);
      return;
    }
    const body = await res.json();
    setRows(body.businesses);
  }

  useEffect(() => {
    // One-time fetch on mount — setState happens after the await inside
    // load(), not synchronously in the effect body itself.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);

  if (forbidden) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <ShieldAlert className="size-8 text-slate-500" />
        <p className="text-sm text-slate-400">This page is restricted to platform admins.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-white">
            Businesses
            {rows && rows.some((r) => r.trial_ending_soon) && (
              <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/30">
                {rows.filter((r) => r.trial_ending_soon).length} trial{rows.filter((r) => r.trial_ending_soon).length === 1 ? '' : 's'} ending soon
              </Badge>
            )}
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Every business on the platform — owner, plan, WhatsApp account and onboarding progress.
          </p>
        </div>
        <CreateBusinessDialog onCreated={load} />
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      {!rows && !error ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-6 animate-spin text-slate-400" />
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Business</TableHead>
              <TableHead>Type / City</TableHead>
              <TableHead>Owner</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Number status</TableHead>
              <TableHead>Opt-ins</TableHead>
              <TableHead>Last broadcast</TableHead>
              <TableHead>Trial ends</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(rows ?? []).map((row) => (
              <TableRow key={row.id}>
                <TableCell className="font-medium text-white">
                  <Link href={`/admin/businesses/${row.id}`} className="hover:underline">
                    {row.name}
                  </Link>
                </TableCell>
                <TableCell className="text-slate-400 capitalize">
                  {row.type ?? '—'} {row.city ? `· ${row.city}` : ''}
                </TableCell>
                <TableCell>
                  {row.owner ? (
                    <div>
                      <div>{row.owner.full_name}</div>
                      <div className="text-xs text-slate-500">{row.owner.email}</div>
                    </div>
                  ) : (
                    <span className="text-slate-500">—</span>
                  )}
                </TableCell>
                <TableCell className="capitalize text-slate-300">{row.plan}</TableCell>
                <TableCell>
                  {row.whatsapp_account ? (
                    <Badge
                      variant="outline"
                      className={STATUS_CLASSES[row.whatsapp_account.status] ?? STATUS_CLASSES.disconnected}
                    >
                      {row.whatsapp_account.status}
                    </Badge>
                  ) : (
                    <span className="text-slate-500">No account</span>
                  )}
                </TableCell>
                <TableCell>{row.opt_in_count}</TableCell>
                <TableCell className="text-slate-400">
                  {row.last_broadcast_at ? new Date(row.last_broadcast_at).toLocaleDateString() : '—'}
                </TableCell>
                <TableCell className="text-slate-400">
                  {row.trial_ends_at ? new Date(row.trial_ends_at).toLocaleDateString() : '—'}
                  {row.trial_ending_soon && (
                    <Badge className="ml-2 bg-amber-500/20 text-amber-300 border-amber-500/30">Ending soon</Badge>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
