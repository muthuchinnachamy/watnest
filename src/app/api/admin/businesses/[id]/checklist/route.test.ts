import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  upsertError: null as { message: string } | null,
  upserted: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}));

vi.mock('@/lib/admin/platform-admin', () => ({
  isPlatformAdminEmail: (email?: string | null) => email === 'admin@watnest.tech',
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      upsert: (row: Record<string, unknown>) => {
        state.upserted.push(row);
        return Promise.resolve({ error: state.upsertError });
      },
    }),
  }),
}));

const writeAuditLogMock = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/audit/log', () => ({ writeAuditLog: writeAuditLogMock }));

const { POST } = await import('./route');

function call(businessId: string, body: unknown) {
  const request = { json: async () => body } as unknown as Parameters<typeof POST>[0];
  return POST(request, { params: Promise.resolve({ id: businessId }) });
}

describe('POST /api/admin/businesses/[id]/checklist', () => {
  beforeEach(() => {
    state.user = null;
    state.upsertError = null;
    state.upserted = [];
    writeAuditLogMock.mockClear();
  });

  it('403s for a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@shop.test' };
    const res = await call('biz-1', { itemKey: 'payment_method_added', done: true });
    expect(res.status).toBe(403);
  });

  it('400s on an invalid item key', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const res = await call('biz-1', { itemKey: 'not_a_real_item', done: true });
    expect(res.status).toBe(400);
  });

  it('upserts the override and audit-logs it', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const res = await call('biz-1', { itemKey: 'payment_method_added', done: true, note: 'Confirmed by phone' });
    expect(res.status).toBe(200);
    expect(state.upserted[0]).toMatchObject({
      business_id: 'biz-1',
      item_key: 'payment_method_added',
      done: true,
      note: 'Confirmed by phone',
    });
    expect(writeAuditLogMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'checklist_item_set', businessId: 'biz-1' }),
    );
  });

  it('500s when the upsert fails', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.upsertError = { message: 'db down' };
    const res = await call('biz-1', { itemKey: 'payment_method_added', done: true });
    expect(res.status).toBe(500);
  });
});
