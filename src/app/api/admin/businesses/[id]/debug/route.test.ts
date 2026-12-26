import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  webhookEvents: [] as Record<string, unknown>[],
  recipients: [] as Record<string, unknown>[],
  templates: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      builder.select = chain;
      builder.eq = chain;
      builder.not = chain;
      builder.order = chain;
      builder.limit = async () => {
        if (table === 'webhook_events') return { data: state.webhookEvents, error: null };
        if (table === 'broadcast_recipients') return { data: state.recipients, error: null };
        throw new Error(`unexpected limit on table: ${table}`);
      };
      // message_templates has no .limit() call in the route — it resolves off .eq()
      if (table === 'message_templates') {
        builder.eq = () => Promise.resolve({ data: state.templates, error: null });
      }
      return builder;
    },
  }),
}));

const { GET } = await import('./route');

function params(id = 'biz-1') {
  return { params: Promise.resolve({ id }) };
}

describe('GET /api/admin/businesses/[id]/debug', () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;

  beforeEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@watnest.tech';
    state.user = null;
    state.webhookEvents = [];
    state.recipients = [];
    state.templates = [];
  });
  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
  });

  it('403s a non-admin', async () => {
    state.user = { id: 'u1', email: 'owner@shop.test' };
    const res = await GET(new Request('http://localhost') as never, params());
    expect(res.status).toBe(403);
  });

  it('derives webhook event type from raw_payload and never echoes message content', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.webhookEvents = [
      {
        id: 'ev1',
        status: 'processed',
        error: null,
        received_at: '2026-01-01T00:00:00Z',
        raw_payload: { entry: [{ changes: [{ field: 'messages' }] }] },
      },
    ];
    const res = await GET(new Request('http://localhost') as never, params());
    const body = await res.json();
    expect(body.webhook_events).toEqual([
      { id: 'ev1', type: 'messages', status: 'processed', error: null, received_at: '2026-01-01T00:00:00Z' },
    ]);
  });

  it('returns send attempts and template statuses', async () => {
    state.user = { id: 'admin-1', email: 'admin@watnest.tech' };
    state.recipients = [{ id: 'r1', status: 'failed', error_code: '131026', error_message: 'Message undeliverable' }];
    state.templates = [{ name: 'welcome', language: 'en', status: 'Approved', rejection_reason: null }];
    const res = await GET(new Request('http://localhost') as never, params());
    const body = await res.json();
    expect(body.send_attempts).toEqual(state.recipients);
    expect(body.templates).toEqual(state.templates);
  });
});
