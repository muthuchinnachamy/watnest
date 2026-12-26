import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'businesses') {
        return {
          select: () => ({
            order: async () => ({
              data: [
                { id: 'b1', name: 'Shop A', plan: 'business', status: 'active', created_at: '2026-01-01' },
                { id: 'b2', name: 'Shop B', plan: 'smart', status: 'suspended', created_at: '2026-01-02' },
              ],
              error: null,
            }),
          }),
        };
      }
      if (table === 'messages') {
        return {
          select: (_cols: string, opts?: { count?: string; head?: boolean }) => ({
            gte: async () => (opts?.head ? { count: 3, error: null } : { data: [{ business_id: 'b1' }], error: null }),
          }),
        };
      }
      if (table === 'broadcasts') {
        return { select: () => ({ gte: async () => ({ count: 1, error: null }) }) };
      }
      if (table === 'app_errors') {
        return { select: () => ({ gte: async () => ({ count: 2, error: null }) }) };
      }
      if (table === 'whatsapp_accounts') {
        return { select: () => ({ neq: async () => ({ data: [], error: null }) }) };
      }
      if (table === 'message_templates') {
        return { select: () => ({ eq: async () => ({ data: [], error: null }) }) };
      }
      if (table === 'business_invites') {
        return { select: () => ({ eq: () => ({ lt: async () => ({ data: [], error: null }) }) }) };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));

vi.mock('@/lib/admin/platform-admin', () => ({
  isPlatformAdminEmail: (email?: string | null) => email === 'admin@watnest.tech',
}));

const { GET } = await import('./route');

describe('GET /api/admin/dashboard', () => {
  beforeEach(() => {
    state.user = null;
  });

  it('403s for a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@shop.test' };
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it('aggregates totals and needs_attention for a platform admin', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const res = await GET();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.totals).toEqual({
      businesses_by_status: { active: 1, suspended: 1 },
      businesses_by_plan: { business: 1, smart: 1 },
      messages_today: 3,
      messages_7d: 3,
      broadcasts_today: 1,
      active_businesses_7d: 1,
      errors_24h: 2,
    });
    expect(body.needs_attention.suspended).toEqual([
      { id: 'b2', name: 'Shop B', plan: 'smart', status: 'suspended', created_at: '2026-01-02' },
    ]);
    expect(body.latest_signups).toHaveLength(2);
  });
});
