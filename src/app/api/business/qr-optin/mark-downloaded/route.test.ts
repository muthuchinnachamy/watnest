import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  caller: null as { userId: string; businessId: string; isPlatformAdmin: boolean } | null,
  updateError: null as { message: string } | null,
  updated: [] as { table: string; patch: Record<string, unknown>; id: string }[],
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }),
}));

vi.mock('@/lib/business/access', () => ({
  requireBusinessAccess: async () => state.caller,
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => ({
      update: (patch: Record<string, unknown>) => ({
        eq: (_col: string, id: string) => {
          state.updated.push({ table, patch, id });
          return Promise.resolve({ error: state.updateError });
        },
      }),
    }),
  }),
}));

const { POST } = await import('./route');

function call(body: unknown) {
  const request = { json: async () => body } as unknown as Parameters<typeof POST>[0];
  return POST(request);
}

describe('POST /api/business/qr-optin/mark-downloaded', () => {
  beforeEach(() => {
    state.user = null;
    state.caller = null;
    state.updateError = null;
    state.updated = [];
  });

  it('401s when signed out', async () => {
    const res = await call({});
    expect(res.status).toBe(401);
  });

  it('403s when the caller has no business access', async () => {
    state.user = { id: 'u1' };
    const res = await call({});
    expect(res.status).toBe(403);
  });

  it('stamps qr_downloaded_at on the caller\'s business', async () => {
    state.user = { id: 'u1' };
    state.caller = { userId: 'u1', businessId: 'biz-1', isPlatformAdmin: false };
    const res = await call({});
    expect(res.status).toBe(200);
    expect(state.updated[0]).toMatchObject({ table: 'businesses', id: 'biz-1' });
    expect(state.updated[0].patch.qr_downloaded_at).toBeTypeOf('string');
  });

  it('500s on an update error', async () => {
    state.user = { id: 'u1' };
    state.caller = { userId: 'u1', businessId: 'biz-1', isPlatformAdmin: false };
    state.updateError = { message: 'db down' };
    const res = await call({});
    expect(res.status).toBe(500);
  });
});
