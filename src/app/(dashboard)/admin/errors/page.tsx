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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Loader2, ShieldAlert } from 'lucide-react';

interface AppErrorRow {
  id: string;
  business_id: string | null;
  business_name: string | null;
  source: 'api' | 'worker' | 'webhook' | 'cron';
  code: string;
  message: string;
  context: Record<string, unknown> | null;
  occurred_at: string;
}

const SOURCE_CLASSES: Record<string, string> = {
  api: 'bg-sky-500/10 text-sky-300 border-sky-500/20',
  worker: 'bg-violet-500/10 text-violet-300 border-violet-500/20',
  webhook: 'bg-amber-500/10 text-amber-300 border-amber-500/20',
  cron: 'bg-slate-700 text-slate-300 border-slate-600',
};

/**
 * Admin → Errors (P0 admin/client management Part E item 4). Lists
 * app_errors (migration 053) with business/source filters. The
 * business detail page's Errors tab reuses this same component,
 * pre-filtered, rather than a second implementation.
 */
export function ErrorsTable({ businessId }: { businessId?: string }) {
  const [errors, setErrors] = useState<AppErrorRow[] | null>(null);
  const [source, setSource] = useState<string>('all');
  const [forbidden, setForbidden] = useState(false);

  useEffect(() => {
    (async () => {
      const params = new URLSearchParams();
      if (businessId) params.set('businessId', businessId);
      if (source !== 'all') params.set('source', source);
      const res = await fetch(`/api/admin/errors?${params.toString()}`);
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      if (!res.ok) return;
      const body = await res.json();
      setErrors(body.errors);
    })();
  }, [businessId, source]);

  if (forbidden) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <ShieldAlert className="size-8 text-slate-500" />
        <p className="text-sm text-slate-400">Platform admins only.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Select value={source} onValueChange={(val) => setSource(val ?? 'all')}>
          <SelectTrigger className="w-40 border-slate-700 bg-slate-900 text-slate-200">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sources</SelectItem>
            <SelectItem value="api">API</SelectItem>
            <SelectItem value="worker">Worker</SelectItem>
            <SelectItem value="webhook">Webhook</SelectItem>
            <SelectItem value="cron">Cron</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {errors === null ? (
        <div className="flex justify-center py-12">
          <Loader2 className="size-5 animate-spin text-slate-400" />
        </div>
      ) : errors.length === 0 ? (
        <p className="py-12 text-center text-sm text-slate-500">No errors in the last 30 days.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              {!businessId && <TableHead>Business</TableHead>}
              <TableHead>Source</TableHead>
              <TableHead>Code</TableHead>
              <TableHead>Message</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {errors.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="whitespace-nowrap text-xs text-slate-400">
                  {new Date(e.occurred_at).toLocaleString()}
                </TableCell>
                {!businessId && (
                  <TableCell>
                    {e.business_id ? (
                      <Link href={`/admin/businesses/${e.business_id}`} className="text-primary hover:underline">
                        {e.business_name ?? e.business_id}
                      </Link>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </TableCell>
                )}
                <TableCell>
                  <Badge variant="outline" className={SOURCE_CLASSES[e.source]}>
                    {e.source}
                  </Badge>
                </TableCell>
                <TableCell className="font-mono text-xs text-slate-300">{e.code}</TableCell>
                <TableCell className="max-w-md truncate text-sm text-slate-300" title={e.message}>
                  {e.message}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

export default function AdminErrorsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Errors</h1>
        <p className="mt-1 text-sm text-slate-400">
          Send failures, template rejects, webhook signature failures and sync failures across every business. Kept for 30 days.
        </p>
      </div>
      <ErrorsTable />
    </div>
  );
}
