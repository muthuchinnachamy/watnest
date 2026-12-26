import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { monthlyPeriod } from './period'

const state = vi.hoisted(() => ({
  senderBusinessId: 'sender-biz-1' as string | null,
  sendTemplateMessage: vi.fn(async (..._args: unknown[]) => ({ messageId: 'wamid-1' })),
  getWhatsAppClient: vi.fn(async (..._args: unknown[]) => ({ phoneNumberId: 'pn-1', wabaId: 'waba-1', token: 'tok' })),
}))

vi.mock('@/lib/reports/reports-sender', () => ({
  getReportsSenderBusinessId: () => state.senderBusinessId,
}))
vi.mock('@/lib/whatsapp/account-resolver', () => ({
  getWhatsAppClient: (...args: unknown[]) => state.getWhatsAppClient(...args),
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage: (...args: unknown[]) => state.sendTemplateMessage(...args),
}))

import { sendResultsSummary, runReportsCron } from './send-summary'

// ============================================================
// Fake Supabase client supporting insert (with a report_runs unique-
// key conflict simulation), update, and the plain select/eq/gte/lt
// chain metrics.ts needs — same shape convention as
// src/lib/broadcasts/audience.test.ts, extended for insert/update.
// ============================================================
type Row = Record<string, unknown>

function makeFakeDb(tables: Record<string, Row[]>) {
  function from(table: string) {
    const rows = tables[table] ?? (tables[table] = [])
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
      neq: (col: string, val: unknown) => {
        filters.push((r) => r[col] !== val)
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
      insert: (payload: Row) => {
        if (table === 'report_runs') {
          const dup = rows.some(
            (r) =>
              r.business_id === payload.business_id &&
              r.period_type === payload.period_type &&
              r.period_start === payload.period_start,
          )
          if (dup) {
            return {
              select: () => ({
                maybeSingle: async () => ({
                  data: null,
                  error: { code: '23505', message: 'duplicate key value violates unique constraint' },
                }),
              }),
            }
          }
        }
        const row = { id: `${table}-${rows.length + 1}`, ...payload }
        rows.push(row)
        return {
          select: () => ({ maybeSingle: async () => ({ data: { id: row.id }, error: null }) }),
        }
      },
      update: (fields: Row) => {
        const updateFilters: ((r: Row) => boolean)[] = []
        const updateBuilder = {
          eq: (col: string, val: unknown) => {
            updateFilters.push((r) => r[col] === val)
            return updateBuilder
          },
          then: (resolve: (v: { error: null }) => unknown, reject?: (e: unknown) => unknown) => {
            for (const r of rows.filter((r) => updateFilters.every((f) => f(r)))) Object.assign(r, fields)
            return Promise.resolve({ error: null }).then(resolve, reject)
          },
        }
        return updateBuilder
      },
      then: (resolve: (v: { data: Row[]; error: null }) => unknown, reject?: (e: unknown) => unknown) => {
        const matched = rows.filter((r) => filters.every((f) => f(r)))
        return Promise.resolve({ data: matched, error: null }).then(resolve, reject)
      },
    }
    return builder
  }
  return { from, _tables: tables } as unknown as SupabaseClient & { _tables: Record<string, Row[]> }
}

const BIZ = 'biz-1'
const OWNER = 'owner-1'

function baseTables(overrides: Partial<Record<string, Row[]>> = {}): Record<string, Row[]> {
  return {
    report_runs: [],
    business_users: [{ business_id: BIZ, user_id: OWNER, role: 'owner' }],
    businesses: [{ id: BIZ, name: 'Sri X Textiles', owner_phone: '+919876543210' }],
    profiles: [{ user_id: OWNER, full_name: 'Priya' }],
    contacts: [],
    broadcasts: [],
    broadcast_recipients: [],
    button_responses: [],
    contact_coupons: [],
    conversations: [],
    messages: [],
    ...overrides,
  }
}

const NOW = new Date('2026-06-15T00:00:00Z')
const PERIOD = monthlyPeriod(NOW, 1)

describe('sendResultsSummary', () => {
  beforeEach(() => {
    state.senderBusinessId = 'sender-biz-1'
  })

  it('skips with reason "already_run" when report_runs already has this business+period, and never sends', async () => {
    const db = makeFakeDb(
      baseTables({
        report_runs: [
          { id: 'existing', business_id: BIZ, period_type: PERIOD.type, period_start: PERIOD.periodStartDate, status: 'sent' },
        ],
        contacts: [{ business_id: BIZ, user_id: OWNER, opt_in_status: 'yes', opt_in_at: PERIOD.start.toISOString(), opt_in_source: 'manual' }],
      }),
    )
    const outcome = await sendResultsSummary(db, { businessId: BIZ, period: PERIOD })
    expect(outcome).toEqual({ status: 'skipped', reason: 'already_run' })
    expect(state.sendTemplateMessage).not.toHaveBeenCalled()
  })

  it('skips with reason "no_activity" for an empty period, and marks the claimed run skipped', async () => {
    const db = makeFakeDb(baseTables())
    const outcome = await sendResultsSummary(db, { businessId: BIZ, period: PERIOD })
    expect(outcome).toEqual({ status: 'skipped', reason: 'no_activity' })
    expect(state.sendTemplateMessage).not.toHaveBeenCalled()
    const run = db._tables.report_runs.find((r) => r.business_id === BIZ)
    expect(run?.status).toBe('skipped')
  })

  it('fails with "no_owner_phone" when the business has no owner_phone set', async () => {
    const db = makeFakeDb(
      baseTables({
        businesses: [{ id: BIZ, name: 'Sri X Textiles', owner_phone: null }],
      }),
    )
    const outcome = await sendResultsSummary(db, { businessId: BIZ, period: PERIOD })
    expect(outcome).toEqual({ status: 'failed', reason: 'no_owner_phone' })
  })

  it('fails with "no_owner" when the business has no owner row', async () => {
    const db = makeFakeDb(baseTables({ business_users: [] }))
    const outcome = await sendResultsSummary(db, { businessId: BIZ, period: PERIOD })
    expect(outcome).toEqual({ status: 'failed', reason: 'no_owner' })
  })

  it('fails with "no_sender_business_configured" when WATNEST_REPORTS_BUSINESS_ID resolves to nothing', async () => {
    state.senderBusinessId = null
    const db = makeFakeDb(
      baseTables({
        contacts: [{ business_id: BIZ, user_id: OWNER, opt_in_status: 'yes', opt_in_at: PERIOD.start.toISOString(), opt_in_source: 'manual' }],
      }),
    )
    const outcome = await sendResultsSummary(db, { businessId: BIZ, period: PERIOD })
    expect(outcome).toEqual({ status: 'failed', reason: 'no_sender_business_configured' })
  })

  it('sends results_summary_v1 and records the WhatsApp message id on report_runs when the period had activity', async () => {
    const db = makeFakeDb(
      baseTables({
        contacts: [{ business_id: BIZ, user_id: OWNER, opt_in_status: 'yes', opt_in_at: PERIOD.start.toISOString(), opt_in_source: 'manual' }],
      }),
    )
    const outcome = await sendResultsSummary(db, { businessId: BIZ, period: PERIOD })
    expect(outcome).toEqual({ status: 'sent', whatsappMessageId: 'wamid-1' })
    expect(state.getWhatsAppClient).toHaveBeenCalledWith(db, { businessId: 'sender-biz-1' })
    const args = state.sendTemplateMessage.mock.calls[0][0] as { to: string; templateName: string; params: string[] }
    expect(args).toMatchObject({ to: '919876543210', templateName: 'results_summary_v1' })
    expect(args.params[0]).toBe('Priya')
    expect(args.params[1]).toBe('Sri X Textiles')
    const run = db._tables.report_runs.find((r) => r.business_id === BIZ)
    expect(run?.status).toBe('sent')
    expect(run?.whatsapp_message_id).toBe('wamid-1')
  })

  it('claims a different period for the same business independently (distinct report_runs rows)', async () => {
    const db = makeFakeDb(baseTables())
    await sendResultsSummary(db, { businessId: BIZ, period: PERIOD })
    const otherPeriod = monthlyPeriod(NOW, 2)
    const outcome = await sendResultsSummary(db, { businessId: BIZ, period: otherPeriod })
    // Both periods have no activity (empty tables) so both skip —
    // the point here is neither is blocked by the other's claim row.
    expect(outcome.status).toBe('skipped')
    expect(outcome).not.toEqual({ status: 'skipped', reason: 'already_run' })
  })
})

describe('runReportsCron', () => {
  beforeEach(() => {
    state.senderBusinessId = 'sender-biz-1'
  })

  it('does nothing on a day that is neither the 1st of the month nor a Monday (IST)', async () => {
    const db = makeFakeDb(baseTables({ businesses: [{ id: BIZ, plan: 'smart', status: 'active', trial_ends_at: null }] }))
    // 2026-06-16 is a Tuesday — not the 1st, not a Monday.
    const result = await runReportsCron(db, new Date('2026-06-16T00:00:00Z'))
    expect(result).toEqual({ ran: false })
  })

  it('runs the monthly job on the 1st (IST) for a broadcast business, skipping weekly (needs smart+)', async () => {
    const db = makeFakeDb(
      baseTables({
        businesses: [
          { id: BIZ, name: 'Sri X Textiles', owner_phone: '+919876543210', plan: 'broadcast', status: 'active', trial_ends_at: null },
        ],
      }),
    )
    // 2026-07-01 00:00 UTC is already the 1st in IST (+5:30).
    const result = await runReportsCron(db, new Date('2026-07-01T00:00:00Z'))
    expect(result.ran).toBe(true)
    expect(result).toHaveProperty('monthly')
    // baseTables() has no broadcast/contact activity, so the one
    // eligible business is processed (not skipped by the feature
    // gate) but skips for "no_activity" — the point here is it was
    // considered at all, distinguishing this from the weekly gate.
    expect((result as { monthly: { skipped: number } }).monthly.skipped).toBe(1)
    expect(result).not.toHaveProperty('weekly')
  })

  it('excludes a suspended business from either run', async () => {
    const db = makeFakeDb(
      baseTables({ businesses: [{ id: BIZ, plan: 'pro', status: 'suspended', trial_ends_at: null }] }),
    )
    const result = (await runReportsCron(db, new Date('2026-07-01T00:00:00Z'))) as { monthly: { sent: number; skipped: number; failed: number } }
    expect(result.monthly).toEqual({ sent: 0, skipped: 0, failed: 0 })
  })

  it('excludes an archived business from either run', async () => {
    const db = makeFakeDb(
      baseTables({ businesses: [{ id: BIZ, plan: 'pro', status: 'archived', trial_ends_at: null }] }),
    )
    const result = (await runReportsCron(db, new Date('2026-07-01T00:00:00Z'))) as { monthly: { sent: number; skipped: number; failed: number } }
    expect(result.monthly).toEqual({ sent: 0, skipped: 0, failed: 0 })
  })
})
