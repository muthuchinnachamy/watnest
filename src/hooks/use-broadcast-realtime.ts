'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { Broadcast, BroadcastRecipient } from '@/types';

/**
 * Live progress for the broadcast detail page (T6). Sending now
 * happens out-of-request, drained by a scheduled worker — without
 * this, the page would need a manual refresh (or polling) to ever
 * see counts move. Subscribes to both tables (migration 018 adds
 * them to the `supabase_realtime` publication):
 *   - `broadcasts` UPDATE → status + the aggregate counters
 *     (sent/delivered/read/replied/failed_count), bumped by the
 *     existing incremental trigger (migration 005) on every recipient
 *     change — so this one subscription is enough for the stat cards
 *     and funnel chart without separately summing recipients.
 *   - `broadcast_recipients` INSERT/UPDATE/DELETE for this broadcast_id
 *     → keeps the recipients table (and its CSV export) current.
 *
 * Takes the initial server-fetched rows so the page renders
 * immediately without waiting on the first Realtime event.
 */
export function useBroadcastRealtime(
  broadcastId: string,
  initialBroadcast: Broadcast | null,
  initialRecipients: BroadcastRecipient[],
) {
  const [broadcast, setBroadcast] = useState<Broadcast | null>(initialBroadcast);
  const [recipients, setRecipients] = useState<BroadcastRecipient[]>(initialRecipients);

  useEffect(() => {
    setBroadcast(initialBroadcast);
  }, [initialBroadcast]);
  useEffect(() => {
    setRecipients(initialRecipients);
  }, [initialRecipients]);

  useEffect(() => {
    if (!broadcastId) return;
    const supabase = createClient();

    const channel = supabase
      .channel(`broadcast-${broadcastId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'broadcasts', filter: `id=eq.${broadcastId}` },
        (payload) => setBroadcast(payload.new as Broadcast),
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'broadcast_recipients',
          filter: `broadcast_id=eq.${broadcastId}`,
        },
        (payload) => {
          setRecipients((prev) => {
            if (payload.eventType === 'DELETE') {
              const deletedId = (payload.old as { id?: string } | null)?.id;
              return prev.filter((r) => r.id !== deletedId);
            }
            const row = payload.new as BroadcastRecipient;
            const idx = prev.findIndex((r) => r.id === row.id);
            if (idx === -1) return [row, ...prev];
            const next = [...prev];
            // Keep the joined `contact` field the fresh row from a
            // bare table-change payload doesn't carry.
            next[idx] = { ...next[idx], ...row };
            return next;
          });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [broadcastId]);

  return { broadcast, setBroadcast, recipients };
}
