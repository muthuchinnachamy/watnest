import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { claimBatch, reapStaleSends } from './claim';

/**
 * Fake db that mirrors the SQL semantics of claim_broadcast_recipients
 * / reap_stale_broadcast_sends from migration 018 closely enough to
 * test the *claim contract* at the application layer: a row that's
 * been claimed (status flipped to 'sending') is never handed out
 * again by a later call, even though this fake runs everything on a
 * single thread (no real cross-connection race to simulate).
 *
 * The actual cross-process exclusivity guarantee comes from Postgres'
 * `FOR UPDATE SKIP LOCKED` inside that SQL function, not from this
 * fake — that's infrastructure, not something a JS-side unit test can
 * exercise without a live database. What *is* testable, and what
 * actually matters for "no double-claim", is that claiming mutates
 * state so a row can't be handed out twice — which is exactly what
 * this fake enforces and what these tests verify.
 */
interface FakeRecipientRow {
  id: string;
  broadcast_id: string;
  status: string;
  run_at: string;
  attempt_count: number;
  updated_at: string;
}

function makeFakeDb(opts: {
  recipients: FakeRecipientRow[];
  broadcastStatus: Record<string, string>;
  now?: Date;
}) {
  const now = opts.now ?? new Date();
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'claim_broadcast_recipients') {
        const limit = args.p_limit as number;
        const candidates = opts.recipients
          .filter(
            (r) =>
              r.status === 'queued' &&
              new Date(r.run_at).getTime() <= now.getTime() &&
              ['queued', 'sending', 'scheduled'].includes(opts.broadcastStatus[r.broadcast_id]),
          )
          .sort((a, b) => new Date(a.run_at).getTime() - new Date(b.run_at).getTime())
          .slice(0, limit);
        for (const row of candidates) {
          row.status = 'sending';
          row.attempt_count += 1;
          row.updated_at = now.toISOString();
        }
        return { data: candidates.map((r) => ({ ...r })), error: null };
      }
      if (fn === 'reap_stale_broadcast_sends') {
        const staleMs = (args.p_stale_minutes as number) * 60_000;
        let n = 0;
        for (const row of opts.recipients) {
          if (
            row.status === 'sending' &&
            now.getTime() - new Date(row.updated_at).getTime() > staleMs
          ) {
            row.status = 'queued';
            n += 1;
          }
        }
        return { data: n, error: null };
      }
      throw new Error(`unexpected rpc in test: ${fn}`);
    },
  } as unknown as SupabaseClient;
}

function row(overrides: Partial<FakeRecipientRow>): FakeRecipientRow {
  return {
    id: overrides.id ?? 'r-1',
    broadcast_id: overrides.broadcast_id ?? 'b-1',
    status: overrides.status ?? 'queued',
    run_at: overrides.run_at ?? '2026-01-01T00:00:00Z',
    attempt_count: overrides.attempt_count ?? 0,
    updated_at: overrides.updated_at ?? '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('claimBatch', () => {
  const now = new Date('2026-01-01T00:10:00Z');

  it('claims up to the limit and marks claimed rows unavailable to a second call', async () => {
    const recipients = [row({ id: 'r-1' }), row({ id: 'r-2' }), row({ id: 'r-3' })];
    const db = makeFakeDb({ recipients, broadcastStatus: { 'b-1': 'queued' }, now });

    const first = await claimBatch(db, 2);
    expect(first.map((r) => r.id).sort()).toEqual(['r-1', 'r-2']);
    expect(first.every((r) => r.status === 'sending')).toBe(true);
    expect(first.every((r) => r.attempt_count === 1)).toBe(true);

    // Second call must not re-hand-out r-1/r-2 — only the untouched r-3.
    const second = await claimBatch(db, 2);
    expect(second.map((r) => r.id)).toEqual(['r-3']);

    // A third call has nothing left to claim.
    const third = await claimBatch(db, 2);
    expect(third).toEqual([]);
  });

  it('never returns the same row twice across many sequential claims (no double-claim)', async () => {
    const recipients = Array.from({ length: 23 }, (_, i) => row({ id: `r-${i}` }));
    const db = makeFakeDb({ recipients, broadcastStatus: { 'b-1': 'queued' }, now });

    const seen = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const batch = await claimBatch(db, 5);
      for (const r of batch) {
        expect(seen.has(r.id)).toBe(false);
        seen.add(r.id);
      }
      if (batch.length === 0) break;
    }
    expect(seen.size).toBe(23);
  });

  it('does not claim a row whose run_at is still in the future', async () => {
    const recipients = [row({ id: 'future', run_at: '2026-01-01T01:00:00Z' })];
    const db = makeFakeDb({ recipients, broadcastStatus: { 'b-1': 'queued' }, now });
    expect(await claimBatch(db, 10)).toEqual([]);
  });

  it('does not claim a row whose parent broadcast is paused or cancelled', async () => {
    const recipients = [
      row({ id: 'paused-parent', broadcast_id: 'b-paused' }),
      row({ id: 'cancelled-parent', broadcast_id: 'b-cancelled' }),
      row({ id: 'live', broadcast_id: 'b-live' }),
    ];
    const db = makeFakeDb({
      recipients,
      broadcastStatus: { 'b-paused': 'paused', 'b-cancelled': 'cancelled', 'b-live': 'sending' },
      now,
    });
    const claimed = await claimBatch(db, 10);
    expect(claimed.map((r) => r.id)).toEqual(['live']);
  });

  it('claims in run_at order (earliest due first)', async () => {
    const recipients = [
      row({ id: 'later', run_at: '2026-01-01T00:05:00Z' }),
      row({ id: 'earlier', run_at: '2026-01-01T00:01:00Z' }),
    ];
    const db = makeFakeDb({ recipients, broadcastStatus: { 'b-1': 'queued' }, now });
    const claimed = await claimBatch(db, 1);
    expect(claimed.map((r) => r.id)).toEqual(['earlier']);
  });
});

describe('reapStaleSends', () => {
  it('resets a row stuck in "sending" past the staleness window back to "queued"', async () => {
    const now = new Date('2026-01-01T00:10:00Z');
    const recipients = [
      row({ id: 'stuck', status: 'sending', updated_at: '2026-01-01T00:00:00Z' }),
      row({ id: 'fresh', status: 'sending', updated_at: '2026-01-01T00:09:00Z' }),
    ];
    const db = makeFakeDb({ recipients, broadcastStatus: { 'b-1': 'sending' }, now });

    const reaped = await reapStaleSends(db, 5);
    expect(reaped).toBe(1);
    expect(recipients.find((r) => r.id === 'stuck')?.status).toBe('queued');
    expect(recipients.find((r) => r.id === 'fresh')?.status).toBe('sending');
  });

  it('a reaped row becomes claimable again', async () => {
    const now = new Date('2026-01-01T00:10:00Z');
    const recipients = [row({ id: 'stuck', status: 'sending', updated_at: '2026-01-01T00:00:00Z' })];
    const db = makeFakeDb({ recipients, broadcastStatus: { 'b-1': 'sending' }, now });

    await reapStaleSends(db, 5);
    const claimed = await claimBatch(db, 10);
    expect(claimed.map((r) => r.id)).toEqual(['stuck']);
  });
});
