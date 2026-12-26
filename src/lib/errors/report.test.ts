import { describe, it, expect, beforeEach, vi } from 'vitest';

const state = vi.hoisted(() => ({
  insertError: null as { message: string } | null,
  inserted: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/admin/admin-client', () => ({
  supabaseAdmin: vi.fn(() => ({
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        state.inserted.push(row);
        return { error: state.insertError };
      },
    }),
  })),
}));

const captureMessageMock = vi.fn();
vi.mock('@sentry/nextjs', () => ({
  captureMessage: (...args: unknown[]) => captureMessageMock(...args),
}));

import { reportError } from './report';

describe('reportError', () => {
  beforeEach(() => {
    state.insertError = null;
    state.inserted = [];
    captureMessageMock.mockClear();
  });

  it('writes an app_errors row with the given fields', async () => {
    await reportError({
      source: 'webhook',
      code: 'invalid_signature',
      message: 'bad signature',
      businessId: null,
    });
    expect(state.inserted).toEqual([
      { business_id: null, source: 'webhook', code: 'invalid_signature', message: 'bad signature', context: null },
    ]);
  });

  it('forwards to Sentry tagged with business_id/source/code', async () => {
    await reportError({ source: 'api', code: 'template_rejected', message: 'rejected', businessId: 'biz-1' });
    expect(captureMessageMock).toHaveBeenCalledWith('rejected', {
      level: 'error',
      tags: { business_id: 'biz-1', source: 'api', code: 'template_rejected' },
    });
  });

  it('never throws when the DB insert fails', async () => {
    state.insertError = { message: 'db down' };
    await expect(
      reportError({ source: 'cron', code: 'x', message: 'y', businessId: null }),
    ).resolves.toBeUndefined();
  });

  it('never throws when the DB client itself throws', async () => {
    state.insertError = null;
    const { supabaseAdmin } = await import('@/lib/admin/admin-client');
    vi.mocked(supabaseAdmin).mockImplementationOnce(() => {
      throw new Error('network down');
    });
    await expect(
      reportError({ source: 'cron', code: 'x', message: 'y', businessId: null }),
    ).resolves.toBeUndefined();
  });
});
