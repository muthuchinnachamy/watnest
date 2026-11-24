'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/use-auth';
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

interface AdminBusinessRow {
  id: string;
  name: string;
  created_at: string;
  owner: { full_name: string; email: string } | null;
  whatsapp_account: {
    phone_number_id: string;
    display_name: string | null;
    status: string;
    token_source: string;
  } | null;
  contact_count: number;
  conversation_count: number;
}

const STATUS_CLASSES: Record<string, string> = {
  connected: 'bg-primary/10 text-primary border-primary/20',
  disconnected: 'bg-slate-500/10 text-slate-400 border-slate-500/20',
};

/**
 * Platform-admin-only cross-business view (migration 024). Every
 * business on the system, its owner, its default WhatsApp account,
 * and that owner's contact/conversation counts — the data the
 * backend-only Phase 1 migration (businesses/whatsapp_accounts) added
 * but never had any UI for until now.
 */
export default function AdminBusinessesPage() {
  const { profile, profileLoading } = useAuth();
  const [rows, setRows] = useState<AdminBusinessRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (profileLoading || profile?.role !== 'admin') return;
    let cancelled = false;
    (async () => {
      const res = await fetch('/api/admin/businesses');
      if (cancelled) return;
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? `Request failed: ${res.status}`);
        return;
      }
      const body = await res.json();
      setRows(body.businesses);
    })();
    return () => {
      cancelled = true;
    };
  }, [profileLoading, profile?.role]);

  if (profileLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="size-6 animate-spin text-slate-400" />
      </div>
    );
  }

  if (profile?.role !== 'admin') {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <ShieldAlert className="size-8 text-slate-500" />
        <p className="text-sm text-slate-400">This page is restricted to platform admins.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Businesses</h1>
        <p className="mt-1 text-sm text-slate-400">
          Every business on the platform — owner, WhatsApp account, and inbox size.
        </p>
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
              <TableHead>Owner</TableHead>
              <TableHead>WhatsApp number</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Contacts</TableHead>
              <TableHead>Conversations</TableHead>
              <TableHead>Created</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(rows ?? []).map((row) => (
              <TableRow key={row.id}>
                <TableCell className="font-medium text-white">{row.name}</TableCell>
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
                <TableCell>
                  {row.whatsapp_account ? (
                    <div>
                      <div>{row.whatsapp_account.display_name ?? row.whatsapp_account.phone_number_id}</div>
                      <div className="text-xs text-slate-500">{row.whatsapp_account.token_source}</div>
                    </div>
                  ) : (
                    <span className="text-slate-500">No account</span>
                  )}
                </TableCell>
                <TableCell>
                  {row.whatsapp_account ? (
                    <Badge variant="outline" className={STATUS_CLASSES[row.whatsapp_account.status] ?? STATUS_CLASSES.disconnected}>
                      {row.whatsapp_account.status}
                    </Badge>
                  ) : (
                    '—'
                  )}
                </TableCell>
                <TableCell>{row.contact_count}</TableCell>
                <TableCell>{row.conversation_count}</TableCell>
                <TableCell className="text-slate-400">{new Date(row.created_at).toLocaleDateString()}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
