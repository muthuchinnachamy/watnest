import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contact } from '@/types';
import {
  partitionEligibility,
  resolveFrequencyCappedIds,
  resolveBroadcastAudience,
} from './audience';

function contact(overrides: Partial<Contact> & { business_id?: string } = {}): Contact {
  return {
    id: overrides.id ?? 'c-1',
    user_id: 'user-1',
    business_id: 'business-1',
    phone: '+919876543210',
    opt_in_status: 'yes',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  } as Contact;
}

// ============================================================
// partitionEligibility — pure, no I/O
// ============================================================
describe('partitionEligibility', () => {
  it('puts an opted-in, uncapped, valid-phone contact in eligible', () => {
    const result = partitionEligibility([contact()], new Set(), true);
    expect(result.eligible).toHaveLength(1);
    expect(result.excluded.notOptedIn).toHaveLength(0);
    expect(result.excluded.frequencyCapped).toHaveLength(0);
    expect(result.excluded.invalid).toHaveLength(0);
  });

  it('excludes a pending contact as notOptedIn', () => {
    const result = partitionEligibility([contact({ opt_in_status: 'pending' })], new Set(), true);
    expect(result.eligible).toHaveLength(0);
    expect(result.excluded.notOptedIn).toHaveLength(1);
  });

  it('excludes an opted-out contact as notOptedIn', () => {
    const result = partitionEligibility([contact({ opt_in_status: 'no' })], new Set(), true);
    expect(result.excluded.notOptedIn).toHaveLength(1);
  });

  it('excludes a frequency-capped contact, even though otherwise opted in', () => {
    const c = contact({ id: 'capped-1' });
    const result = partitionEligibility([c], new Set(['capped-1']), true);
    expect(result.eligible).toHaveLength(0);
    expect(result.excluded.frequencyCapped).toHaveLength(1);
  });

  it('excludes an invalid phone before checking consent or the cap', () => {
    // Opted out AND invalid phone AND capped — should land in `invalid`,
    // not notOptedIn or frequencyCapped, since the phone check runs first.
    const c = contact({ id: 'bad-1', phone: 'not-a-phone', opt_in_status: 'no' });
    const result = partitionEligibility([c], new Set(['bad-1']), true);
    expect(result.excluded.invalid).toHaveLength(1);
    expect(result.excluded.notOptedIn).toHaveLength(0);
    expect(result.excluded.frequencyCapped).toHaveLength(0);
  });

  it('treats an empty phone as invalid', () => {
    const result = partitionEligibility([contact({ phone: '' })], new Set(), true);
    expect(result.excluded.invalid).toHaveLength(1);
  });

  it('when enforceConsent is false, a pending/opted-out/capped contact is still eligible', () => {
    const c = contact({ id: 'x', opt_in_status: 'no' });
    const result = partitionEligibility([c], new Set(['x']), false);
    expect(result.eligible).toHaveLength(1);
    expect(result.excluded.notOptedIn).toHaveLength(0);
    expect(result.excluded.frequencyCapped).toHaveLength(0);
  });

  it('still excludes an invalid phone when enforceConsent is false', () => {
    const result = partitionEligibility([contact({ phone: 'garbage' })], new Set(), false);
    expect(result.excluded.invalid).toHaveLength(1);
  });

  it('partitions a mixed batch into the right buckets, each contact exactly once', () => {
    const contacts = [
      contact({ id: 'ok' }),
      contact({ id: 'pending', opt_in_status: 'pending' }),
      contact({ id: 'capped' }),
      contact({ id: 'bad-phone', phone: '123' }),
    ];
    const result = partitionEligibility(contacts, new Set(['capped']), true);
    expect(result.eligible.map((c) => c.id)).toEqual(['ok']);
    expect(result.excluded.notOptedIn.map((c) => c.id)).toEqual(['pending']);
    expect(result.excluded.frequencyCapped.map((c) => c.id)).toEqual(['capped']);
    expect(result.excluded.invalid.map((c) => c.id)).toEqual(['bad-phone']);
  });
});

// ============================================================
// Fake Supabase client — a minimal in-memory query builder
// supporting exactly the operations audience.ts issues
// (eq/neq/ilike/in/gte/maybeSingle/insert+select/await-as-array).
// ============================================================
type Row = Record<string, unknown>;

function makeFakeDb(tables: Record<string, unknown[]>) {
  function from(table: string) {
    const rows = (tables[table] ?? []) as Row[];
    const filters: ((r: Row) => boolean)[] = [];

    const builder = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return builder;
      },
      neq: (col: string, val: unknown) => {
        filters.push((r) => r[col] !== val);
        return builder;
      },
      ilike: (col: string, pattern: string) => {
        const re = new RegExp(
          '^' + pattern.split('%').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$',
          'i',
        );
        filters.push((r) => re.test(String(r[col] ?? '')));
        return builder;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      gte: (col: string, val: string) => {
        filters.push((r) => String(r[col]) >= val);
        return builder;
      },
      maybeSingle: async () => {
        const matched = rows.filter((r) => filters.every((f) => f(r)));
        return { data: matched[0] ?? null, error: null };
      },
      insert: (payload: Row | Row[]) => {
        const inserted = (Array.isArray(payload) ? payload : [payload]).map((row, i) => ({
          id: `inserted-${rows.length + i}`,
          ...row,
        }));
        rows.push(...inserted);
        return {
          select: async () => ({ data: inserted, error: null }),
        };
      },
      then: (
        resolve: (v: { data: Row[]; error: null }) => unknown,
        reject?: (e: unknown) => unknown,
      ) => {
        const matched = rows.filter((r) => filters.every((f) => f(r)));
        return Promise.resolve({ data: matched, error: null }).then(resolve, reject);
      },
    };
    return builder;
  }
  return { from } as unknown as SupabaseClient;
}

const USER = 'user-1';
const OTHER_USER = 'user-2';
const BUSINESS = 'business-1';
const OTHER_BUSINESS = 'business-2';

// ============================================================
// resolveFrequencyCappedIds — DB-fetching, cap + window edges
// ============================================================
describe('resolveFrequencyCappedIds', () => {
  const now = new Date('2026-06-15T00:00:00Z');

  function baseTables(overrides: Partial<Record<string, Row[]>> = {}) {
    return {
      message_templates: [{ business_id: BUSINESS, name: 'Diwali Sale', category: 'Marketing' }],
      broadcasts: [{ id: 'b-1', business_id: BUSINESS, template_name: 'Diwali Sale', created_at: now.toISOString() }],
      broadcast_recipients: [],
      ...overrides,
    };
  }

  it('returns empty when there are no contactIds to check', async () => {
    const db = makeFakeDb(baseTables());
    const result = await resolveFrequencyCappedIds(db, BUSINESS, [], 2, now);
    expect(result.size).toBe(0);
  });

  it('returns empty when the account has no Marketing templates', async () => {
    const db = makeFakeDb(baseTables({ message_templates: [] }));
    const result = await resolveFrequencyCappedIds(db, BUSINESS, ['c-1'], 2, now);
    expect(result.size).toBe(0);
  });

  it('counts only "received" statuses (sent/delivered/read/replied), not pending/failed/skipped', async () => {
    const db = makeFakeDb(
      baseTables({
        broadcast_recipients: [
          { broadcast_id: 'b-1', contact_id: 'c-1', status: 'pending' },
          { broadcast_id: 'b-1', contact_id: 'c-1', status: 'failed' },
          { broadcast_id: 'b-1', contact_id: 'c-1', status: 'skipped_no_consent' },
        ],
      }),
    );
    const result = await resolveFrequencyCappedIds(db, BUSINESS, ['c-1'], 1, now);
    expect(result.has('c-1')).toBe(false);
  });

  it('cap edge: a contact exactly at the cap is capped, one below is not', async () => {
    const db = makeFakeDb(
      baseTables({
        broadcast_recipients: [
          { broadcast_id: 'b-1', contact_id: 'at-cap', status: 'sent' },
          { broadcast_id: 'b-1', contact_id: 'at-cap', status: 'sent' },
          { broadcast_id: 'b-1', contact_id: 'below-cap', status: 'sent' },
        ],
      }),
    );
    const result = await resolveFrequencyCappedIds(db, BUSINESS, ['at-cap', 'below-cap'], 2, now);
    expect(result.has('at-cap')).toBe(true);
    expect(result.has('below-cap')).toBe(false);
  });

  it('window edge: a broadcast exactly 7 days old still counts (gte, inclusive)', async () => {
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const db = makeFakeDb(
      baseTables({
        broadcasts: [{ id: 'b-old', business_id: BUSINESS, template_name: 'Diwali Sale', created_at: sevenDaysAgo }],
        broadcast_recipients: [{ broadcast_id: 'b-old', contact_id: 'c-1', status: 'sent' }],
      }),
    );
    const result = await resolveFrequencyCappedIds(db, BUSINESS, ['c-1'], 1, now);
    expect(result.has('c-1')).toBe(true);
  });

  it('window edge: a broadcast just outside 7 days no longer counts', async () => {
    const eightDaysAgo = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const db = makeFakeDb(
      baseTables({
        broadcasts: [{ id: 'b-old', business_id: BUSINESS, template_name: 'Diwali Sale', created_at: eightDaysAgo }],
        broadcast_recipients: [{ broadcast_id: 'b-old', contact_id: 'c-1', status: 'sent' }],
      }),
    );
    const result = await resolveFrequencyCappedIds(db, BUSINESS, ['c-1'], 1, now);
    expect(result.has('c-1')).toBe(false);
  });

  it('ignores Utility-category broadcasts — only Marketing counts toward the cap', async () => {
    const db = makeFakeDb(
      baseTables({
        message_templates: [{ business_id: BUSINESS, name: 'OTP Code', category: 'Utility' }],
        broadcasts: [{ id: 'b-1', business_id: BUSINESS, template_name: 'OTP Code', created_at: now.toISOString() }],
        broadcast_recipients: [{ broadcast_id: 'b-1', contact_id: 'c-1', status: 'sent' }],
      }),
    );
    const result = await resolveFrequencyCappedIds(db, BUSINESS, ['c-1'], 1, now);
    expect(result.has('c-1')).toBe(false);
  });
});

// ============================================================
// resolveBroadcastAudience — end-to-end resolver wiring
// ============================================================
describe('resolveBroadcastAudience', () => {
  it('excludes pending/opted-out contacts from eligible for a Marketing template', async () => {
    const db = makeFakeDb({
      contacts: [
        contact({ id: 'yes-1' }),
        contact({ id: 'pending-1', opt_in_status: 'pending' }),
      ],
      consent_settings: [{ business_id: BUSINESS, broadcast_frequency_cap: 2 }],
      message_templates: [],
      broadcasts: [],
      broadcast_recipients: [],
    });

    const partition = await resolveBroadcastAudience(db, USER, BUSINESS, { type: 'all' }, { templateCategory: 'Marketing' });
    expect(partition.eligible.map((c) => c.id)).toEqual(['yes-1']);
    expect(partition.excluded.notOptedIn.map((c) => c.id)).toEqual(['pending-1']);
  });

  it('never leaks another business\'s contacts, even for the "all" audience type', async () => {
    const db = makeFakeDb({
      contacts: [contact({ id: 'mine' }), contact({ id: 'theirs', business_id: OTHER_BUSINESS })],
      consent_settings: [],
      message_templates: [],
      broadcasts: [],
      broadcast_recipients: [],
    });

    const partition = await resolveBroadcastAudience(db, USER, BUSINESS, { type: 'all' }, { templateCategory: 'Marketing' });
    const allIds = [
      ...partition.eligible,
      ...partition.excluded.notOptedIn,
      ...partition.excluded.frequencyCapped,
      ...partition.excluded.invalid,
    ].map((c) => c.id);
    expect(allIds).toEqual(['mine']);
  });

  it('includes a contact created by a different member of the same business (regression: must scope by business_id, not user_id)', async () => {
    const db = makeFakeDb({
      contacts: [contact({ id: 'teammates-contact', user_id: OTHER_USER, business_id: BUSINESS })],
      consent_settings: [],
      message_templates: [],
      broadcasts: [],
      broadcast_recipients: [],
    });

    // Resolved as USER (a different business_users member than whoever
    // this contact's user_id/created_by is) — must still see it.
    const partition = await resolveBroadcastAudience(db, USER, BUSINESS, { type: 'all' }, { templateCategory: 'Marketing' });
    expect(partition.eligible.map((c) => c.id)).toEqual(['teammates-contact']);
  });

  it('does not enforce consent for a non-Marketing template — opted-out contacts become eligible', async () => {
    const db = makeFakeDb({
      contacts: [contact({ id: 'opted-out-1', opt_in_status: 'no' })],
      consent_settings: [],
      message_templates: [],
      broadcasts: [],
      broadcast_recipients: [],
    });

    const partition = await resolveBroadcastAudience(db, USER, BUSINESS, { type: 'all' }, { templateCategory: 'Utility' });
    expect(partition.eligible.map((c) => c.id)).toEqual(['opted-out-1']);
  });

  it('enforces consent when templateCategory is omitted entirely — never silently disabled', async () => {
    const db = makeFakeDb({
      contacts: [contact({ id: 'opted-out-1', opt_in_status: 'no' })],
      consent_settings: [],
      message_templates: [],
      broadcasts: [],
      broadcast_recipients: [],
    });

    const partition = await resolveBroadcastAudience(db, USER, BUSINESS, { type: 'all' });
    expect(partition.eligible).toHaveLength(0);
    expect(partition.excluded.notOptedIn.map((c) => c.id)).toEqual(['opted-out-1']);
  });

  it('resolves the "tags" audience type via contact_tags, scoped to this user\'s contacts', async () => {
    const db = makeFakeDb({
      contact_tags: [
        { contact_id: 'tagged-1', tag_id: 'tag-vip' },
        { contact_id: 'untagged-1', tag_id: 'tag-other' },
      ],
      contacts: [contact({ id: 'tagged-1' }), contact({ id: 'untagged-1' })],
      consent_settings: [],
      message_templates: [],
      broadcasts: [],
      broadcast_recipients: [],
    });

    const partition = await resolveBroadcastAudience(
      db,
      USER,
      BUSINESS,
      { type: 'tags', tagIds: ['tag-vip'] },
      { templateCategory: 'Marketing' },
    );
    expect(partition.eligible.map((c) => c.id)).toEqual(['tagged-1']);
  });

  it('applies excludeTagIds on top of the base audience', async () => {
    const db = makeFakeDb({
      contact_tags: [{ contact_id: 'vip-but-excluded', tag_id: 'tag-blocked' }],
      contacts: [contact({ id: 'vip-but-excluded' }), contact({ id: 'kept' })],
      consent_settings: [],
      message_templates: [],
      broadcasts: [],
      broadcast_recipients: [],
    });

    const partition = await resolveBroadcastAudience(
      db,
      USER,
      BUSINESS,
      { type: 'all', excludeTagIds: ['tag-blocked'] },
      { templateCategory: 'Marketing' },
    );
    expect(partition.eligible.map((c) => c.id).sort()).toEqual(['kept']);
  });

  it('falls back to a frequency cap of 2 when consent_settings has no row for this business', async () => {
    const db = makeFakeDb({
      contacts: [contact({ id: 'c-1' })],
      consent_settings: [],
      message_templates: [{ business_id: BUSINESS, name: 'Sale', category: 'Marketing' }],
      broadcasts: [{ id: 'b-1', business_id: BUSINESS, template_name: 'Sale', created_at: new Date().toISOString() }],
      broadcast_recipients: [
        { broadcast_id: 'b-1', contact_id: 'c-1', status: 'sent' },
        { broadcast_id: 'b-1', contact_id: 'c-1', status: 'sent' },
      ],
    });

    const partition = await resolveBroadcastAudience(db, USER, BUSINESS, { type: 'all' }, { templateCategory: 'Marketing' });
    expect(partition.excluded.frequencyCapped.map((c) => c.id)).toEqual(['c-1']);
  });
});
