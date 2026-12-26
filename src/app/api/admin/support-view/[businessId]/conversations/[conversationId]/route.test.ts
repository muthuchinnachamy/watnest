import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  conversation: null as Record<string, unknown> | null,
  messages: [] as Record<string, unknown>[],
  messagesError: null as { message: string } | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'conversations') {
        return {
          select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.conversation, error: null }) }) }) }),
        };
      }
      if (table === 'messages') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({ data: state.messages, error: state.messagesError }),
              }),
            }),
          }),
        };
      }
      throw new Error(`unexpected table: ${table}`);
    },
  }),
}));

const { GET } = await import('./route');

function params(businessId = 'biz-1', conversationId = 'convo-1') {
  return { params: Promise.resolve({ businessId, conversationId }) };
}

describe('GET /api/admin/support-view/[businessId]/conversations/[conversationId]', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    state.user = null;
    state.conversation = null;
    state.messages = [];
    state.messagesError = null;
  });
  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
  });

  it('403s a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@shop.test' };
    const res = await GET(new Request('http://localhost') as never, params());
    expect(res.status).toBe(403);
  });

  it('404s a conversation that does not belong to that business', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    const res = await GET(new Request('http://localhost') as never, params());
    expect(res.status).toBe(404);
  });

  it('returns messages oldest-first', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.conversation = { id: 'convo-1' };
    state.messages = [
      { id: 'm2', content_text: 'second', created_at: '2026-01-02T00:00:00Z' },
      { id: 'm1', content_text: 'first', created_at: '2026-01-01T00:00:00Z' },
    ];
    const res = await GET(new Request('http://localhost') as never, params());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.messages.map((m: { id: string }) => m.id)).toEqual(['m1', 'm2']);
  });

  it('500s when the messages query fails', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.conversation = { id: 'convo-1' };
    state.messagesError = { message: 'db down' };
    const res = await GET(new Request('http://localhost') as never, params());
    expect(res.status).toBe(500);
  });
});
