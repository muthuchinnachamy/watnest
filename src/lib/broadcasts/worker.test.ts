import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { runWorkerCycle } from './worker';
import { MetaApiError } from '@/lib/whatsapp/meta-api';

const reportErrorMock = vi.fn(async (..._args: unknown[]) => {});
vi.mock('@/lib/errors/report', () => ({ reportError: (...args: unknown[]) => reportErrorMock(...args) }));

// ============================================================
// Fake admin db — a generic in-memory query builder covering the
// select/update/eq/in/maybeSingle/count-head shapes worker.ts issues,
// plus hand-rolled claim_broadcast_recipients / reap_stale_broadcast_sends
// RPCs mirroring migration 018's SQL semantics (same spirit as
// claim.test.ts's fake, reused here because the worker calls through
// the claim.ts wrappers too).
// ============================================================
type Row = Record<string, unknown>;

function makeFakeDb(seed: {
  broadcasts: Row[];
  broadcast_recipients: Row[];
  contacts: Row[];
  business_users: Row[];
  whatsapp_accounts: Row[];
  contact_custom_values?: Row[];
  /** Defaults every business referenced by business_users to status
   *  'active' — only pass this to test the suspended/archived skip
   *  path (assertBusinessActive) itself. */
  businesses?: Row[];
}) {
  const tables: Record<string, Row[]> = {
    broadcasts: seed.broadcasts,
    broadcast_recipients: seed.broadcast_recipients,
    contacts: seed.contacts,
    business_users: seed.business_users,
    whatsapp_accounts: seed.whatsapp_accounts,
    contact_custom_values: seed.contact_custom_values ?? [],
    businesses:
      seed.businesses ??
      [...new Set(seed.business_users.map((bu) => bu.business_id as string))].map((id) => ({ id, status: 'active' })),
  };

  function from(table: string) {
    const rows = tables[table] ?? [];
    const filters: ((r: Row) => boolean)[] = [];
    let mode: 'select' | 'update' = 'select';
    let patch: Row | null = null;
    let headCount = false;

    const builder = {
      select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
        headCount = Boolean(opts?.head);
        return builder;
      },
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
      maybeSingle: async () => {
        const matched = rows.filter((r) => filters.every((f) => f(r)));
        if (mode === 'update' && patch) {
          applyPatch(table, matched, patch);
        }
        return { data: matched[0] ?? null, error: null };
      },
      then: (
        resolve: (v: { data: Row[] | null; count?: number; error: null }) => unknown,
        reject?: (e: unknown) => unknown,
      ) => {
        const matched = rows.filter((r) => filters.every((f) => f(r)));
        if (mode === 'update' && patch) {
          applyPatch(table, matched, patch);
        }
        const result = headCount
          ? { data: null, count: matched.length, error: null }
          : { data: matched, error: null };
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return builder;
  }

  // Mirrors the real _bcast_cols_for_status ladder (migration 005) just
  // enough for these tests: only 'sent' / 'failed' are statuses the
  // worker itself ever writes that contribute to a broadcasts counter
  // (queued/sending/skipped_no_consent/cancelled all contribute zero,
  // same reasoning as migrations 005/017/018).
  function contribCol(status: unknown): 'sent_count' | 'failed_count' | null {
    if (status === 'sent') return 'sent_count';
    if (status === 'failed') return 'failed_count';
    return null;
  }

  function applyPatch(table: string, matched: Row[], patch: Row) {
    if (table === 'broadcast_recipients' && patch.status !== undefined) {
      for (const r of matched) {
        if (patch.status !== r.status) {
          const oldCol = contribCol(r.status);
          const newCol = contribCol(patch.status);
          const bc = tables.broadcasts.find((b) => b.id === r.broadcast_id);
          if (bc) {
            if (oldCol) bc[oldCol] = ((bc[oldCol] as number) ?? 0) - 1;
            if (newCol) bc[newCol] = ((bc[newCol] as number) ?? 0) + 1;
          }
        }
      }
    }
    for (const r of matched) Object.assign(r, patch);
  }

  async function rpc(fn: string, args: Record<string, unknown>) {
    if (fn === 'claim_broadcast_recipients') {
      const limit = args.p_limit as number;
      const nowMs = Date.now();
      const statusById = new Map(tables.broadcasts.map((b) => [b.id as string, b.status as string]));
      const candidates = tables.broadcast_recipients
        .filter(
          (r) =>
            r.status === 'queued' &&
            new Date(r.run_at as string).getTime() <= nowMs &&
            ['queued', 'sending', 'scheduled'].includes(statusById.get(r.broadcast_id as string) ?? ''),
        )
        .sort((a, b) => new Date(a.run_at as string).getTime() - new Date(b.run_at as string).getTime())
        .slice(0, limit);
      for (const row of candidates) {
        row.status = 'sending';
        row.attempt_count = (row.attempt_count as number) + 1;
        row.updated_at = new Date(nowMs).toISOString();
      }
      return { data: candidates.map((r) => ({ ...r })), error: null };
    }
    if (fn === 'reap_stale_broadcast_sends') {
      const staleMs = (args.p_stale_minutes as number) * 60_000;
      const nowMs = Date.now();
      let n = 0;
      for (const row of tables.broadcast_recipients) {
        if (
          row.status === 'sending' &&
          nowMs - new Date(row.updated_at as string).getTime() > staleMs
        ) {
          row.status = 'queued';
          n += 1;
        }
      }
      return { data: n, error: null };
    }
    throw new Error(`unexpected rpc in test: ${fn}`);
  }

  return { from, rpc, __tables: tables } as unknown as SupabaseClient & { __tables: typeof tables };
}

const NOW = '2026-01-01T00:00:00.000Z';

function broadcastRow(overrides: Row = {}): Row {
  return {
    id: 'b-1',
    user_id: 'user-1',
    business_id: 'biz-1',
    name: 'Test broadcast',
    template_name: 'offer_template',
    template_language: 'en_US',
    template_variables: {},
    rate_per_second: 10,
    status: 'queued',
    sent_count: 0,
    ...overrides,
  };
}

function recipientRow(overrides: Row = {}): Row {
  return {
    id: 'r-1',
    broadcast_id: 'b-1',
    contact_id: 'c-1',
    status: 'queued',
    run_at: NOW,
    attempt_count: 0,
    updated_at: NOW,
    ...overrides,
  };
}

function contactRow(overrides: Row = {}): Row {
  return {
    id: 'c-1',
    user_id: 'user-1',
    phone: '+919876543210',
    opt_in_status: 'yes',
    ...overrides,
  };
}

function businessUserRow(overrides: Row = {}): Row {
  return { user_id: 'user-1', business_id: 'business-1', role: 'owner', ...overrides };
}

function accountRow(overrides: Row = {}): Row {
  return {
    business_id: 'business-1',
    phone_number_id: 'pnid-1',
    waba_id: 'waba-1',
    token_source: 'platform_system_user',
    access_token_encrypted: null,
    is_default: true,
    ...overrides,
  };
}

describe('runWorkerCycle — per-row outcomes', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date(NOW));
    reportErrorMock.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends to an eligible contact and marks the recipient sent', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    const summary = await runWorkerCycle(db, { send });

    expect(summary.sent).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(db.__tables.broadcast_recipients[0].status).toBe('sent');
    expect(db.__tables.broadcast_recipients[0].whatsapp_message_id).toBe('wamid.1');
  });

  it('passes headerImage by Meta media id through to send() when the broadcast has one (T7)', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow({ header_media_id: 'media-999' })],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    await runWorkerCycle(db, { send });

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ headerImage: { id: 'media-999' } }));
  });

  it('re-uploads the header image once and retries when send() rejects with a media error (T7 follow-up)', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow({ header_media_id: 'stale-media-id' })],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('Media id has expired'))
      .mockResolvedValueOnce({ messageId: 'wamid.1' });
    const reuploadHeaderImage = vi.fn().mockResolvedValue('fresh-media-id');

    const summary = await runWorkerCycle(db, { send, reuploadHeaderImage });

    expect(summary.sent).toBe(1);
    expect(reuploadHeaderImage).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ headerImage: { id: 'fresh-media-id' } }));
  });

  it('falls back to the "en" language once when the requested language has no approved variant (T7 follow-up)', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow({ template_language: 'ta' })],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi
      .fn()
      .mockRejectedValueOnce(new MetaApiError('not found', 400, 132001))
      .mockResolvedValueOnce({ messageId: 'wamid.1' });

    const summary = await runWorkerCycle(db, { send });

    expect(summary.sent).toBe(1);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'en' }));
  });

  it('omits headerImage when the broadcast has no header_media_id', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    await runWorkerCycle(db, { send });

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ headerImage: undefined }));
  });

  it('passes the BTN:<action>:<broadcastId> quick-reply payload through to send() when button_action is set (T8)', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow({ id: 'b-42', button_action: 'claim_offer' })],
      broadcast_recipients: [recipientRow({ broadcast_id: 'b-42' })],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    await runWorkerCycle(db, { send });

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        buttons: [{ type: 'quick_reply', index: 0, payload: 'BTN:claim_offer:b-42' }],
      }),
    );
  });

  it('omits buttons when the broadcast has no button_action', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    await runWorkerCycle(db, { send });

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ buttons: undefined }));
  });

  it('skips a pending/opted-out contact without ever calling Meta (consent re-check)', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow({ opt_in_status: 'no' })],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    const summary = await runWorkerCycle(db, { send });

    expect(summary.skippedNoConsent).toBe(1);
    expect(send).not.toHaveBeenCalled();
    expect(db.__tables.broadcast_recipients[0].status).toBe('skipped_no_consent');
  });

  it('skips a contact belonging to a different user (cross-tenant contact_id)', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow({ user_id: 'user-1' })],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow({ user_id: 'someone-elses-account' })],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    const summary = await runWorkerCycle(db, { send });

    expect(summary.skippedNoConsent).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('fails an invalid phone number immediately, without a Meta call', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow({ phone: 'not-a-phone' })],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    const summary = await runWorkerCycle(db, { send });

    expect(summary.failed).toBe(1);
    expect(send).not.toHaveBeenCalled();
    expect(db.__tables.broadcast_recipients[0].error_message).toBe('Invalid phone number format');
  });

  it('fails a recipient immediately for a suspended business, without a Meta call (assertBusinessActive)', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()],
      whatsapp_accounts: [accountRow()],
      businesses: [{ id: 'business-1', status: 'suspended' }],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    const summary = await runWorkerCycle(db, { send });

    expect(summary.failed).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('fails a recipient immediately for an archived business, without a Meta call', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()],
      whatsapp_accounts: [accountRow()],
      businesses: [{ id: 'business-1', status: 'archived' }],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    const summary = await runWorkerCycle(db, { send });

    expect(summary.failed).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('requeues a retryable Meta error (429) with a 1-minute backoff run_at', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => {
      throw new MetaApiError('rate limited', 429);
    });

    const summary = await runWorkerCycle(db, { send });

    expect(summary.retried).toBe(1);
    const stored = db.__tables.broadcast_recipients[0];
    expect(stored.status).toBe('queued');
    expect(stored.attempt_count).toBe(1);
    expect(new Date(stored.run_at as string).toISOString()).toBe('2026-01-01T00:01:00.000Z');
  });

  it('marks failed immediately on a permanent Meta error, saving the error code', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => {
      throw new MetaApiError('not a WhatsApp user', 400, 131, 131026);
    });

    const summary = await runWorkerCycle(db, { send });

    expect(summary.failed).toBe(1);
    const stored = db.__tables.broadcast_recipients[0];
    expect(stored.status).toBe('failed');
    expect(stored.error_code).toBe('131026');
  });

  it('gives up after the 4th attempt (1 initial + 3 retries) and marks failed', async () => {
    // attempt_count already at 3 — this is attempt #4 claiming it.
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow({ attempt_count: 3 })],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => {
      throw new MetaApiError('rate limited', 429);
    });

    const summary = await runWorkerCycle(db, { send });

    expect(summary.failed).toBe(1);
    expect(summary.retried).toBe(0);
    expect(db.__tables.broadcast_recipients[0].status).toBe('failed');
  });

  it('flips a queued broadcast to sending on first claim, then to sent once its only recipient lands', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow({ status: 'queued' })],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    await runWorkerCycle(db, { send });

    expect(db.__tables.broadcasts[0].status).toBe('sent');
  });

  it('finalizes to failed when every recipient ends up failed/skipped (none sent)', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow({ id: 'r-1', contact_id: 'c-1' })],
      contacts: [contactRow({ id: 'c-1', opt_in_status: 'no' })],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    await runWorkerCycle(db, { send });

    expect(db.__tables.broadcasts[0].status).toBe('failed');
    expect(reportErrorMock).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'worker', code: 'broadcast_failed', businessId: 'biz-1' }),
    );
  });

  it('does not claim rows for a paused broadcast', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow({ status: 'paused' })],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    const summary = await runWorkerCycle(db, { send });

    expect(summary.claimedTotal).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(db.__tables.broadcast_recipients[0].status).toBe('queued');
  });

  // STATUS.md open item 3 — Coexistence throughput clamp + payment
  // error + disconnected pre-check (Part F).
  it('clamps a coexistence account to COEX_MPS even when rate_per_second asks for more', async () => {
    const originalCoexMps = process.env.COEX_MPS;
    process.env.COEX_MPS = '5';
    try {
      const db = makeFakeDb({
        broadcasts: [broadcastRow({ rate_per_second: 20 })],
        broadcast_recipients: [recipientRow({ id: 'r-1' }), recipientRow({ id: 'r-2', contact_id: 'c-2' })],
        contacts: [contactRow(), contactRow({ id: 'c-2', phone: '+919876543211' })],
        business_users: [businessUserRow()],
        whatsapp_accounts: [accountRow({ onboarding_type: 'coexistence' })],
      });
      const send = vi.fn(async () => ({ messageId: 'wamid.1' }));
      const sleepCalls: number[] = [];
      const sleep = vi.fn(async (ms: number) => {
        sleepCalls.push(ms);
      });

      await runWorkerCycle(db, { send, sleep });

      // Second send must wait ~1000/5 = 200ms, not 1000/20 = 50ms.
      expect(sleepCalls.some((ms) => ms >= 150)).toBe(true);
    } finally {
      if (originalCoexMps === undefined) delete process.env.COEX_MPS;
      else process.env.COEX_MPS = originalCoexMps;
    }
  });

  it('never claims more than 20 mps for a coexistence account even without COEX_MPS set', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow({ rate_per_second: 20 })],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()],
      whatsapp_accounts: [accountRow({ onboarding_type: 'coexistence' })],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    const summary = await runWorkerCycle(db, { send });

    expect(summary.sent).toBe(1);
  });

  it('marks blocked_payment (not failed) on Meta error 131042', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => {
      throw new MetaApiError('Business Eligibility Payment Issue', 400, 131042);
    });

    const summary = await runWorkerCycle(db, { send });

    expect(summary.blockedPayment).toBe(1);
    expect(db.__tables.broadcast_recipients[0].status).toBe('blocked_payment');
    expect(db.__tables.broadcast_recipients[0].error_message).toMatch(/Billing issue/);
  });

  it('short-circuits to failed, without calling send(), when the account is link_status=disconnected', async () => {
    const db = makeFakeDb({
      broadcasts: [broadcastRow()],
      broadcast_recipients: [recipientRow()],
      contacts: [contactRow()],
      business_users: [businessUserRow()],
      whatsapp_accounts: [accountRow({ link_status: 'disconnected' })],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));

    const summary = await runWorkerCycle(db, { send });

    expect(send).not.toHaveBeenCalled();
    expect(summary.failed).toBe(1);
    expect(db.__tables.broadcast_recipients[0].error_message).toMatch(/disconnected/);
  });
});

describe('runWorkerCycle — time budget', () => {
  it('stops claiming once the time budget is exhausted, leaving the rest queued for the next tick', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));

    const recipients = Array.from({ length: 5 }, (_, i) => recipientRow({ id: `r-${i}`, contact_id: `c-${i}` }));
    const contacts = Array.from({ length: 5 }, (_, i) => contactRow({ id: `c-${i}` }));
    const db = makeFakeDb({
      broadcasts: [broadcastRow({ rate_per_second: 1 })], // 1/s → 1000ms between sends
      broadcast_recipients: recipients,
      contacts,
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });
    const send = vi.fn(async () => ({ messageId: 'wamid.x' }));

    // Budget only large enough for ~2 sends at 1/s.
    const cyclePromise = runWorkerCycle(db, {
      send,
      timeBudgetMs: 2_500,
      batchSize: 50,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    const summary = await cyclePromise;

    expect(summary.sent).toBeGreaterThan(0);
    expect(summary.sent).toBeLessThan(5);
    // The whole claimed batch (5 rows, since batchSize=50 > 5) flips to
    // 'sending' atomically on claim, before the budget check inside the
    // per-row loop can stop processing — so the leftovers are 'sending',
    // not 'queued', until a later cron tick's reap_stale_broadcast_sends
    // resets them. Either way, none of them should be terminal.
    const unfinished = db.__tables.broadcast_recipients.filter(
      (r) => r.status === 'queued' || r.status === 'sending',
    );
    expect(unfinished.length).toBe(5 - summary.sent);

    vi.useRealTimers();
  });
});

describe('runWorkerCycle — 1,000-recipient acceptance test', () => {
  it('drains 1,000 queued recipients without exceeding the hard-capped rate, with correct final counts', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));

    const N = 1000;
    const recipients = Array.from({ length: N }, (_, i) =>
      recipientRow({ id: `r-${i}`, contact_id: `c-${i}` }),
    );
    const contacts = Array.from({ length: N }, (_, i) => contactRow({ id: `c-${i}` }));
    // Request a rate above the hard max (20/s) — the worker must clamp
    // to 20/s, not honor the requested 100/s.
    const db = makeFakeDb({
      broadcasts: [broadcastRow({ rate_per_second: 100 })],
      broadcast_recipients: recipients,
      contacts,
      business_users: [businessUserRow()], whatsapp_accounts: [accountRow()],
    });

    const sendTimestamps: number[] = [];
    const send = vi.fn(async () => {
      sendTimestamps.push(Date.now());
      return { messageId: `wamid.${sendTimestamps.length}` };
    });

    // Generous budget (virtual time, costs nothing in real test time) —
    // this test is about rate + correctness, not the budget-exit path
    // (covered separately above).
    const cyclePromise = runWorkerCycle(db, {
      send,
      timeBudgetMs: 120_000,
      batchSize: 50,
    });
    await vi.advanceTimersByTimeAsync(120_000);
    const summary = await cyclePromise;

    expect(summary.sent).toBe(N);
    expect(send).toHaveBeenCalledTimes(N);

    const statuses = db.__tables.broadcast_recipients.map((r) => r.status);
    expect(statuses.every((s) => s === 'sent')).toBe(true);
    expect(db.__tables.broadcasts[0].status).toBe('sent');
    expect(db.__tables.broadcasts[0].sent_count).toBe(N);

    // Hard cap is 20/s → minimum 50ms between consecutive sends, even
    // though the broadcast asked for 100/s.
    const MIN_INTERVAL_MS = 50;
    for (let i = 1; i < sendTimestamps.length; i++) {
      const gap = sendTimestamps[i] - sendTimestamps[i - 1];
      expect(gap).toBeGreaterThanOrEqual(MIN_INTERVAL_MS - 1); // -1ms tolerance for rounding
    }

    vi.useRealTimers();
  });
});
