import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  businessId: 'business-1' as string | null,
  broadcasts: [] as { id: string; business_id: string; status: string }[],
  recipients: [] as { id: string; broadcast_id: string; status: string; error_message?: string }[],
}));

vi.mock('@/lib/whatsapp/account-resolver', () => ({
  getBusinessIdForUser: async () => {
    if (!state.businessId) throw new Error('no business');
    return state.businessId;
  },
}));

vi.mock('@/lib/admin/admin-client', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/audit/log', () => ({ writeAuditLog: async () => {} }));

interface Row {
  [key: string]: unknown;
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () =>
        state.user
          ? { data: { user: state.user }, error: null }
          : { data: { user: null }, error: { message: 'Unauthorized' } },
    },
    from: (table: string) => {
      if (table === 'broadcasts') {
        const filters: ((r: Row) => boolean)[] = [];
        let mode: 'select' | 'update' = 'select';
        let patch: Row | null = null;
        const builder = {
          select: () => builder,
          update: (p: Row) => {
            mode = 'update';
            patch = p;
            return builder;
          },
          eq: (col: string, val: unknown) => {
            filters.push((r) => r[col] === val);
            return builder;
          },
          in: (col: string, vals: unknown[]) => {
            filters.push((r) => vals.includes(r[col]));
            return builder;
          },
          single: async () => {
            const matched = (state.broadcasts as unknown as Row[]).filter((r) =>
              filters.every((f) => f(r)),
            );
            return matched.length === 1
              ? { data: matched[0], error: null }
              : { data: null, error: { message: 'not found' } };
          },
          then: (resolve: (v: { error: null }) => unknown) => {
            const matched = (state.broadcasts as unknown as Row[]).filter((r) =>
              filters.every((f) => f(r)),
            );
            if (mode === 'update' && patch) {
              for (const r of matched) Object.assign(r, patch);
            }
            return Promise.resolve({ error: null }).then(resolve);
          },
        };
        return builder;
      }
      if (table === 'broadcast_recipients') {
        const filters: ((r: Row) => boolean)[] = [];
        let patch: Row | null = null;
        const builder = {
          update: (p: Row) => {
            patch = p;
            return builder;
          },
          eq: (col: string, val: unknown) => {
            filters.push((r) => r[col] === val);
            return builder;
          },
          in: (col: string, vals: unknown[]) => {
            filters.push((r) => vals.includes(r[col]));
            return builder;
          },
          then: (resolve: (v: { error: null }) => unknown) => {
            const matched = (state.recipients as unknown as Row[]).filter((r) =>
              filters.every((f) => f(r)),
            );
            if (patch) {
              for (const r of matched) Object.assign(r, patch);
            }
            return Promise.resolve({ error: null }).then(resolve);
          },
        };
        return builder;
      }
      throw new Error(`unexpected table in test: ${table}`);
    },
  }),
}));

const { PATCH } = await import('./route');

function makeRequest(body: unknown): Request {
  return new Request('http://localhost/api/whatsapp/broadcast/b-1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function call(id: string, body: unknown) {
  return PATCH(makeRequest(body), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  state.user = { id: 'user-1' };
  state.businessId = 'business-1';
  state.broadcasts = [{ id: 'b-1', business_id: 'business-1', status: 'sending' }];
  state.recipients = [
    { id: 'rec-1', broadcast_id: 'b-1', status: 'queued' },
    { id: 'rec-2', broadcast_id: 'b-1', status: 'sending' },
    { id: 'rec-3', broadcast_id: 'b-1', status: 'sent' },
  ];
});

describe('PATCH /api/whatsapp/broadcast/[id] — pause/resume/cancel', () => {
  it('pauses a sending broadcast', async () => {
    const res = await call('b-1', { action: 'pause' });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.status).toBe('paused');
    expect(state.broadcasts[0].status).toBe('paused');
  });

  it('resumes a paused broadcast back to queued', async () => {
    state.broadcasts[0].status = 'paused';
    const res = await call('b-1', { action: 'resume' });
    expect(res.status).toBe(200);
    expect(state.broadcasts[0].status).toBe('queued');
  });

  it('cancels a broadcast and bulk-marks queued/sending recipients as cancelled, leaving sent alone', async () => {
    const res = await call('b-1', { action: 'cancel' });
    expect(res.status).toBe(200);
    expect(state.broadcasts[0].status).toBe('cancelled');
    expect(state.recipients.find((r) => r.id === 'rec-1')?.status).toBe('cancelled');
    expect(state.recipients.find((r) => r.id === 'rec-2')?.status).toBe('cancelled');
    expect(state.recipients.find((r) => r.id === 'rec-3')?.status).toBe('sent');
  });

  it('rejects pausing an already-paused broadcast with 409', async () => {
    state.broadcasts[0].status = 'paused';
    const res = await call('b-1', { action: 'pause' });
    expect(res.status).toBe(409);
    expect(state.broadcasts[0].status).toBe('paused');
  });

  it('rejects resuming a non-paused broadcast with 409', async () => {
    const res = await call('b-1', { action: 'resume' });
    expect(res.status).toBe(409);
  });

  it('rejects cancelling an already-terminal broadcast with 409', async () => {
    state.broadcasts[0].status = 'sent';
    const res = await call('b-1', { action: 'cancel' });
    expect(res.status).toBe(409);
  });

  it('returns 404 for a broadcast belonging to a different business', async () => {
    state.broadcasts[0].business_id = 'someone-elses-business';
    const res = await call('b-1', { action: 'pause' });
    expect(res.status).toBe(404);
  });

  it('allows a different member of the SAME business to pause a broadcast they did not create', async () => {
    state.user = { id: 'teammate-2' };
    const res = await call('b-1', { action: 'pause' });
    expect(res.status).toBe(200);
    expect(state.broadcasts[0].status).toBe('paused');
  });

  it('returns 404 for a non-existent broadcast id', async () => {
    const res = await call('does-not-exist', { action: 'pause' });
    expect(res.status).toBe(404);
  });

  it('rejects an invalid action with 400', async () => {
    const res = await call('b-1', { action: 'launch-nukes' });
    expect(res.status).toBe(400);
  });

  it('rejects when unauthenticated', async () => {
    state.user = null;
    const res = await call('b-1', { action: 'pause' });
    expect(res.status).toBe(401);
  });
});
