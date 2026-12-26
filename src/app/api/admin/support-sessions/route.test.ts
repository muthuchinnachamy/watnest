import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  insertError: null as { message: string } | null,
  inserted: [] as Record<string, unknown>[],
  auditInserted: [] as Record<string, unknown>[],
  activeSession: null as Record<string, unknown> | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'support_sessions') {
        return {
          insert: (row: Record<string, unknown>) => ({
            select: () => ({
              single: async () => {
                if (state.insertError) return { data: null, error: state.insertError };
                const row2 = { id: 'session-1', ...row };
                state.inserted.push(row2);
                return { data: row2, error: null };
              },
            }),
          }),
          select: () => ({
            eq: () => ({
              is: () => ({
                gt: () => ({
                  order: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({ data: state.activeSession, error: null }),
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'audit_log') {
        return { insert: async (row: Record<string, unknown>) => (state.auditInserted.push(row), { error: null }) };
      }
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

const { POST, GET } = await import('./route');

function postRequest(body: unknown): Request {
  return new Request('http://localhost/api/admin/support-sessions', { method: 'POST', body: JSON.stringify(body) });
}
function getRequest(businessId: string): Request {
  return new Request(`http://localhost/api/admin/support-sessions?businessId=${businessId}`);
}

describe('/api/admin/support-sessions', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    state.user = null;
    state.insertError = null;
    state.inserted = [];
    state.auditInserted = [];
    state.activeSession = null;
  });
  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
  });

  it('POST 403s a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@shop.test' };
    const res = await POST(postRequest({ businessId: 'biz-1' }) as never);
    expect(res.status).toBe(403);
  });

  it('POST 400s without a businessId', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const res = await POST(postRequest({}) as never);
    expect(res.status).toBe(400);
  });

  it('POST starts a session and audit-logs it', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const res = await POST(postRequest({ businessId: 'biz-1' }) as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.session.business_id).toBe('biz-1');
    expect(state.auditInserted).toEqual([
      expect.objectContaining({ action: 'support_session_started', target_business_id: 'biz-1' }),
    ]);
  });

  it('GET 403s a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@shop.test' };
    const res = await GET(getRequest('biz-1') as never);
    expect(res.status).toBe(403);
  });

  it('GET returns null when there is no active session', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const res = await GET(getRequest('biz-1') as never);
    expect(await res.json()).toEqual({ session: null });
  });

  it('GET returns the active session when one exists', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.activeSession = { id: 'session-1', business_id: 'biz-1' };
    const res = await GET(getRequest('biz-1') as never);
    expect(await res.json()).toEqual({ session: state.activeSession });
  });
});
