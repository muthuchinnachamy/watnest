'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { BUTTON_ACTIONS, BUTTON_ACTION_LABELS } from '@/lib/broadcasts/button-actions';
import type { ButtonAction, ButtonResponse, ButtonResponseStatus } from '@/types';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Loader2, MessageCircle } from 'lucide-react';

const STATUSES: readonly ButtonResponseStatus[] = ['new', 'contacted', 'redeemed', 'booked', 'closed'];

const STATUS_CLASSES: Record<ButtonResponseStatus, string> = {
  new: 'bg-slate-500/10 text-slate-300 border-slate-500/20',
  contacted: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
  redeemed: 'bg-primary/10 text-primary border-primary/20',
  booked: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  closed: 'bg-slate-500/10 text-slate-500 border-slate-500/20',
};

interface BroadcastOption {
  id: string;
  name: string;
}

/**
 * All button_responses across every broadcast, with one-tap status
 * changes and a link straight into the contact's inbox thread.
 * Realtime-subscribed (button_responses is in the publication —
 * migration 020) so a tap landing from the webhook shows up live.
 */
export default function ResponsesPage() {
  const [responses, setResponses] = useState<ButtonResponse[]>([]);
  const [conversationByContact, setConversationByContact] = useState<Map<string, string>>(new Map());
  const [broadcastOptions, setBroadcastOptions] = useState<BroadcastOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState<ButtonAction | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<ButtonResponseStatus | 'all'>('all');
  const [broadcastFilter, setBroadcastFilter] = useState<string | 'all'>('all');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();

    async function load() {
      setLoading(true);
      const { data, error } = await supabase
        .from('button_responses')
        .select('*, contact:contacts(*), broadcast:broadcasts(id, name)')
        .order('responded_at', { ascending: false });
      if (cancelled) return;
      if (error) {
        toast.error(`Failed to load responses: ${error.message}`);
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as ButtonResponse[];
      setResponses(rows);

      const broadcastMap = new Map<string, string>();
      for (const r of rows) {
        if (r.broadcast) broadcastMap.set(r.broadcast.id, r.broadcast.name);
      }
      setBroadcastOptions([...broadcastMap.entries()].map(([id, name]) => ({ id, name })));

      const contactIds = [...new Set(rows.map((r) => r.contact_id).filter((id): id is string => Boolean(id)))];
      if (contactIds.length > 0) {
        const { data: conversations } = await supabase
          .from('conversations')
          .select('id, contact_id')
          .in('contact_id', contactIds);
        if (!cancelled) {
          const map = new Map<string, string>();
          for (const c of conversations ?? []) map.set(c.contact_id as string, c.id as string);
          setConversationByContact(map);
        }
      }
      setLoading(false);
    }

    load();

    const channel = supabase
      .channel('button-responses-list')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'button_responses' }, () => load())
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  const filtered = useMemo(
    () =>
      responses.filter((r) => {
        if (actionFilter !== 'all' && r.action !== actionFilter) return false;
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (broadcastFilter !== 'all' && r.broadcast_id !== broadcastFilter) return false;
        return true;
      }),
    [responses, actionFilter, statusFilter, broadcastFilter],
  );

  async function handleStatusChange(response: ButtonResponse, status: ButtonResponseStatus) {
    setUpdatingId(response.id);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('button_responses').update({ status }).eq('id', response.id);
      if (error) {
        toast.error(`Failed to update status: ${error.message}`);
        return;
      }
      setResponses((prev) => prev.map((r) => (r.id === response.id ? { ...r, status } : r)));
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Responses</h1>
        <p className="mt-1 text-sm text-slate-400">
          Every quick-reply button tap across your broadcasts.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Select value={actionFilter} onValueChange={(v) => setActionFilter(v as ButtonAction | 'all')}>
          <SelectTrigger className="w-[180px] border-slate-700 bg-slate-800 text-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-slate-700 bg-slate-800">
            <SelectItem value="all">All actions</SelectItem>
            {BUTTON_ACTIONS.map((a) => (
              <SelectItem key={a} value={a}>
                {BUTTON_ACTION_LABELS[a]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as ButtonResponseStatus | 'all')}>
          <SelectTrigger className="w-[160px] border-slate-700 bg-slate-800 text-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-slate-700 bg-slate-800">
            <SelectItem value="all">All statuses</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={broadcastFilter} onValueChange={(v) => setBroadcastFilter(v ?? 'all')}>
          <SelectTrigger className="w-[220px] border-slate-700 bg-slate-800 text-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-slate-700 bg-slate-800">
            <SelectItem value="all">All broadcasts</SelectItem>
            {broadcastOptions.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900">
        {loading ? (
          <div className="flex h-32 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-32 items-center justify-center">
            <p className="text-sm text-slate-400">No responses match this filter.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-slate-800 hover:bg-transparent">
                  <TableHead className="text-slate-400">Contact</TableHead>
                  <TableHead className="text-slate-400">Action</TableHead>
                  <TableHead className="text-slate-400">Code</TableHead>
                  <TableHead className="text-slate-400">Broadcast</TableHead>
                  <TableHead className="text-slate-400">Responded</TableHead>
                  <TableHead className="text-slate-400">Status</TableHead>
                  <TableHead className="text-slate-400" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((r) => {
                  const conversationId = r.contact_id ? conversationByContact.get(r.contact_id) : undefined;
                  return (
                    <TableRow key={r.id} className="border-slate-800">
                      <TableCell className="font-medium text-white">
                        {r.contact?.name || r.contact?.phone || 'Unknown'}
                      </TableCell>
                      <TableCell className="text-slate-300">{BUTTON_ACTION_LABELS[r.action]}</TableCell>
                      <TableCell className="font-mono text-xs text-slate-300">{r.code ?? '-'}</TableCell>
                      <TableCell className="text-slate-400">{r.broadcast?.name ?? '-'}</TableCell>
                      <TableCell className="text-slate-400">
                        {new Date(r.responded_at).toLocaleString()}
                      </TableCell>
                      <TableCell>
                        <Select
                          value={r.status}
                          onValueChange={(v) => handleStatusChange(r, v as ButtonResponseStatus)}
                        >
                          <SelectTrigger
                            disabled={updatingId === r.id}
                            className={`h-7 w-[120px] border text-xs ${STATUS_CLASSES[r.status]}`}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="border-slate-700 bg-slate-800">
                            {STATUSES.map((s) => (
                              <SelectItem key={s} value={s}>
                                {s}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        {conversationId && (
                          <Link
                            href={`/inbox?c=${conversationId}`}
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            Open chat
                          </Link>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}
