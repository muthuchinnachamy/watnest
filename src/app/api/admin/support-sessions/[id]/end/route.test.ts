import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  row: null as Record<string, unknown> | null,
  updateError: null as { message: string } | null,
  auditInserted: [] as Record<string, unknown>[],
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
          update: () => ({
            eq: () => ({
              is: () => ({
                select: () => ({
                  maybeSingle: async () => ({ data: state.updateError ? null : state.row, error: state.updateError }),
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

const { POST } = await import('./route');

function makeRequest(): Request {
  return new Request('http://localhost/api/admin/support-sessions/session-1/end', { method: 'POST' });
}
function params(id = 'session-1') {
  return { params: Promise.resolve({ id }) };
}

describe('POST /api/admin/support-sessions/[id]/end', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    state.user = null;
    state.row = null;
    state.updateError = null;
    state.auditInserted = [];
  });
  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
  });

  it('403s a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@shop.test' };
    const res = await POST(makeRequest(), params());
    expect(res.status).toBe(403);
  });

  it('404s when the session is already ended or missing', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const res = await POST(makeRequest(), params());
    expect(res.status).toBe(404);
  });

  it('ends the session and audit-logs it', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.row = { id: 'session-1', business_id: 'biz-1' };
    const res = await POST(makeRequest(), params());
    expect(res.status).toBe(200);
    expect(state.auditInserted).toEqual([
      expect.objectContaining({ action: 'support_session_ended', target_business_id: 'biz-1' }),
    ]);
  });
});
