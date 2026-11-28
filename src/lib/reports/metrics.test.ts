import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getReportMetricsForUser, hasReportActivity } from './metrics'

// ============================================================
// Fake Supabase client — same minimal in-memory query builder shape
// as src/lib/broadcasts/audience.test.ts, extended with lt/is (which
// metrics.ts issues) and in (for broadcast_recipients/messages joins).
// ============================================================
type Row = Record<string, unknown>

function makeFakeDb(tables: Record<string, Row[]>) {
  function from(table: string) {
    const rows = tables[table] ?? []
    const filters: ((r: Row) => boolean)[] = []

    const builder = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val)
        return builder
      },
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[col]))
        return builder
      },
      gte: (col: string, val: string) => {
        filters.push((r) => typeof r[col] === 'string' && (r[col] as string) >= val)
        return builder
      },
      lt: (col: string, val: string) => {
        filters.push((r) => typeof r[col] === 'string' && (r[col] as string) < val)
        return builder
      },
      is: (col: string, val: null) => {
        filters.push((r) => (r[col] ?? null) === val)
        return builder
      },
      order: () => builder,
      maybeSingle: async () => {
        const matched = rows.filter((r) => filters.every((f) => f(r)))
        return { data: matched[0] ?? null, error: null }
      },
      then: (resolve: (v: { data: Row[]; error: null }) => unknown, reject?: (e: unknown) => unknown) => {
        const matched = rows.filter((r) => filters.every((f) => f(r)))
        return Promise.resolve({ data: matched, error: null }).then(resolve, reject)
      },
    }
    return builder
  }
  return { from } as unknown as SupabaseClient
}

const OWNER = 'owner-1'

function contact(overrides: Row = {}): Row {
  return {
    user_id: OWNER,
    opt_in_status: 'yes',
    opt_in_source: 'manual',
    opt_in_channel: null,
    opt_in_at: '2026-06-10T00:00:00Z',
    opt_out_at: null,
    created_at: '2026-06-10T00:00:00Z',
    ...overrides,
  }
}

describe('getReportMetricsForUser — opt-ins', () => {
  const start = new Date('2026-06-01T00:00:00Z')
  const end = new Date('2026-07-01T00:00:00Z')

  it('counts a yes contact opted in inside the window, grouped by channel over source', async () => {
    const db = makeFakeDb({
      contacts: [contact({ opt_in_channel: 'counter', opt_in_source: 'qr' })],
      business_users: [],
      broadcasts: [],
      broadcast_recipients: [],
      button_responses: [],
      contact_coupons: [],
      conversations: [],
      messages: [],
    })
    const m = await getReportMetricsForUser(db, OWNER, start, end)
    expect(m.optIns.total).toBe(1)
    expect(m.optIns.bySource).toEqual({ counter: 1 })
  })

  it('falls back to opt_in_source when opt_in_channel is null', async () => {
    const db = makeFakeDb({
      contacts: [contact({ opt_in_channel: null, opt_in_source: 'keyword' })],
      business_users: [],
      broadcasts: [],
      broadcast_recipients: [],
      button_responses: [],
      contact_coupons: [],
      conversations: [],
      messages: [],
    })
    const m = await getReportMetricsForUser(db, OWNER, start, end)
    expect(m.optIns.bySource).toEqual({ keyword: 1 })
  })

  it('never counts another user\'s contacts', async () => {
    const db = makeFakeDb({
      contacts: [contact({ user_id: 'someone-else' })],
      business_users: [],
      broadcasts: [],
      broadcast_recipients: [],
      button_responses: [],
      contact_coupons: [],
      conversations: [],
      messages: [],
    })
    const m = await getReportMetricsForUser(db, OWNER, start, end)
    expect(m.optIns.total).toBe(0)
  })

  // Spec item 4: "including the time zone boundary at midnight IST".
  // The period [start, end) itself is computed by period.ts in IST —
  // this test just confirms the metrics query's gte/lt boundary is
  // inclusive-start/exclusive-end at whatever instant it's given,
  // which is what period.ts relies on.
  it('an opt-in exactly at the period start instant is included; one exactly at the end instant is not', async () => {
    const db = makeFakeDb({
      contacts: [
        contact({ opt_in_at: start.toISOString() }),
        { ...contact({ opt_in_at: end.toISOString() }), opt_in_source: 'should-be-excluded' },
      ],
      business_users: [],
      broadcasts: [],
      broadcast_recipients: [],
      button_responses: [],
      contact_coupons: [],
      conversations: [],
      messages: [],
    })
    const m = await getReportMetricsForUser(db, OWNER, start, end)
    expect(m.optIns.total).toBe(1)
    expect(m.optIns.bySource.manual).toBe(1)
  })

  it('counts opt-outs by opt_out_at within the window, independent of opt-ins', async () => {
    const db = makeFakeDb({
      contacts: [contact({ opt_in_status: 'no', opt_in_at: null, opt_out_at: '2026-06-20T00:00:00Z' })],
      business_users: [],
      broadcasts: [],
      broadcast_recipients: [],
      button_responses: [],
      contact_coupons: [],
      conversations: [],
      messages: [],
    })
    const m = await getReportMetricsForUser(db, OWNER, start, end)
    expect(m.optOuts).toBe(1)
    expect(m.optIns.total).toBe(0)
  })
})

describe('getReportMetricsForUser — broadcasts, coupons, button clicks', () => {
  const start = new Date('2026-06-01T00:00:00Z')
  const end = new Date('2026-07-01T00:00:00Z')

  function baseTables(overrides: Partial<Record<string, Row[]>> = {}) {
    return {
      contacts: [],
      business_users: [],
      broadcasts: [],
      broadcast_recipients: [],
      button_responses: [],
      contact_coupons: [],
      conversations: [],
      messages: [],
      ...overrides,
    }
  }

  it('sums broadcast aggregate columns and reports top failure reasons', async () => {
    const db = makeFakeDb(
      baseTables({
        broadcasts: [
          {
            id: 'b-1',
            user_id: OWNER,
            created_at: '2026-06-05T00:00:00Z',
            total_recipients: 100,
            sent_count: 95,
            delivered_count: 90,
            read_count: 40,
            failed_count: 5,
          },
        ],
        broadcast_recipients: [
          { broadcast_id: 'b-1', status: 'failed', error_title: 'Recipient opted out' },
          { broadcast_id: 'b-1', status: 'failed', error_title: 'Recipient opted out' },
          { broadcast_id: 'b-1', status: 'failed', error_title: 'Invalid number' },
          { broadcast_id: 'b-1', status: 'sent', error_title: null },
        ],
      }),
    )
    const m = await getReportMetricsForUser(db, OWNER, start, end)
    expect(m.broadcasts.count).toBe(1)
    expect(m.broadcasts.recipients).toBe(100)
    expect(m.broadcasts.sent).toBe(95)
    expect(m.broadcasts.delivered).toBe(90)
    expect(m.broadcasts.failed).toBe(5)
    expect(m.broadcasts.topFailureReasons[0]).toEqual({ reason: 'Recipient opted out', count: 2 })
  })

  it('combines welcome coupons and broadcast claim coupons into claims/redeemed/rate', async () => {
    const db = makeFakeDb(
      baseTables({
        contact_coupons: [
          { user_id: OWNER, created_at: '2026-06-02T00:00:00Z', redeemed_at: '2026-06-03T00:00:00Z', expires_at: '2026-12-01T00:00:00Z' },
          { user_id: OWNER, created_at: '2026-06-02T00:00:00Z', redeemed_at: null, expires_at: '2026-12-01T00:00:00Z' },
        ],
        button_responses: [
          { user_id: OWNER, action: 'claim_offer', code: 'CODE1', responded_at: '2026-06-05T00:00:00Z', redeemed_at: '2026-06-06T00:00:00Z', broadcast_id: 'b-1' },
          { user_id: OWNER, action: 'claim_offer', code: 'CODE2', responded_at: '2026-06-05T00:00:00Z', redeemed_at: null, broadcast_id: 'b-1' },
          { user_id: OWNER, action: 'get_details', code: null, responded_at: '2026-06-05T00:00:00Z', redeemed_at: null, broadcast_id: 'b-1' },
        ],
      }),
    )
    const m = await getReportMetricsForUser(db, OWNER, start, end)
    // welcome: 2 issued, 1 redeemed. claim: 2 issued (code set), 1 redeemed.
    expect(m.coupons.welcomeIssued).toBe(2)
    expect(m.coupons.welcomeRedeemed).toBe(1)
    expect(m.coupons.claimIssued).toBe(2)
    expect(m.coupons.claimRedeemed).toBe(1)
    expect(m.coupons.redemptionRatePct).toBe(50) // 2 redeemed / 4 issued
    expect(m.buttonClicks).toEqual({ claim_offer: 2, get_details: 1 })
  })

  it('a button_responses row without a code does not count as a claim issued', async () => {
    const db = makeFakeDb(
      baseTables({
        button_responses: [{ user_id: OWNER, action: 'claim_offer', code: null, responded_at: '2026-06-05T00:00:00Z', redeemed_at: null, broadcast_id: 'b-1' }],
      }),
    )
    const m = await getReportMetricsForUser(db, OWNER, start, end)
    expect(m.coupons.claimIssued).toBe(0)
  })
})

describe('getReportMetricsForUser — inbox / median first reply time', () => {
  const start = new Date('2026-06-01T00:00:00Z')
  const end = new Date('2026-07-01T00:00:00Z')

  it('computes the median first-reply gap across conversations with an inbound message', async () => {
    const db = makeFakeDb({
      contacts: [],
      business_users: [],
      broadcasts: [],
      broadcast_recipients: [],
      button_responses: [],
      contact_coupons: [],
      conversations: [{ id: 'c-1', user_id: OWNER }, { id: 'c-2', user_id: OWNER }],
      messages: [
        { conversation_id: 'c-1', sender_type: 'customer', created_at: '2026-06-05T10:00:00Z' },
        { conversation_id: 'c-1', sender_type: 'agent', created_at: '2026-06-05T10:10:00Z' }, // 10 min
        { conversation_id: 'c-2', sender_type: 'customer', created_at: '2026-06-06T10:00:00Z' },
        { conversation_id: 'c-2', sender_type: 'agent', created_at: '2026-06-06T10:30:00Z' }, // 30 min
      ],
    })
    const m = await getReportMetricsForUser(db, OWNER, start, end)
    expect(m.inbox.inboundMessages).toBe(2)
    expect(m.inbox.conversations).toBe(2)
    expect(m.inbox.medianFirstReplyMinutes).toBe(20) // median of [10, 30]
  })

  it('returns null median when no conversation in the window has a reply yet', async () => {
    const db = makeFakeDb({
      contacts: [],
      business_users: [],
      broadcasts: [],
      broadcast_recipients: [],
      button_responses: [],
      contact_coupons: [],
      conversations: [{ id: 'c-1', user_id: OWNER }],
      messages: [{ conversation_id: 'c-1', sender_type: 'customer', created_at: '2026-06-05T10:00:00Z' }],
    })
    const m = await getReportMetricsForUser(db, OWNER, start, end)
    expect(m.inbox.medianFirstReplyMinutes).toBeNull()
    expect(m.inbox.inboundMessages).toBe(1)
  })
})

describe('hasReportActivity', () => {
  function emptyMetrics() {
    return {
      optIns: { total: 0, bySource: {} },
      activeContacts: 0,
      optOuts: 0,
      broadcasts: { count: 0, recipients: 0, sent: 0, delivered: 0, read: 0, failed: 0, topFailureReasons: [] },
      buttonClicks: {},
      coupons: { welcomeIssued: 0, welcomeRedeemed: 0, welcomeExpired: 0, claimIssued: 0, claimRedeemed: 0, redemptionRatePct: 0 },
      inbox: { inboundMessages: 0, conversations: 0, medianFirstReplyMinutes: null },
      metaCostEstimateInr: 0,
    }
  }

  it('an entirely empty period has no activity', () => {
    expect(hasReportActivity(emptyMetrics())).toBe(false)
  })

  it('any single non-zero signal counts as activity', () => {
    expect(hasReportActivity({ ...emptyMetrics(), optIns: { total: 1, bySource: {} } })).toBe(true)
    expect(hasReportActivity({ ...emptyMetrics(), inbox: { inboundMessages: 1, conversations: 1, medianFirstReplyMinutes: null } })).toBe(true)
  })

  it('active contacts alone (no new activity this period) does not count as activity', () => {
    expect(hasReportActivity({ ...emptyMetrics(), activeContacts: 50 })).toBe(false)
  })
})
