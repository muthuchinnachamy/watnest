import { describe, it, expect } from 'vitest'
import { monthlyPeriod, weeklyPeriod, previousPeriod } from './period'

describe('monthlyPeriod', () => {
  it('last month, with "now" well inside the current month', () => {
    const now = new Date('2026-06-15T10:00:00Z') // 15:30 IST
    const p = monthlyPeriod(now, 1)
    expect(p.label).toBe('May 2026')
    expect(p.periodStartDate).toBe('2026-05-01')
    expect(p.periodEndDate).toBe('2026-05-31')
    // IST midnight May 1 == Apr 30 18:30 UTC.
    expect(p.start.toISOString()).toBe('2026-04-30T18:30:00.000Z')
    expect(p.end.toISOString()).toBe('2026-05-31T18:30:00.000Z')
  })

  it('midnight-IST boundary: 18:29:59 UTC on the 31st is still IST May (this month, not June)', () => {
    // 2026-05-31T18:29:59Z is 2026-05-31 23:59:59 IST — still May.
    const now = new Date('2026-05-31T18:29:59Z')
    const p = monthlyPeriod(now, 0)
    expect(p.label).toBe('May 2026')
  })

  it('midnight-IST boundary: 18:30:00 UTC on the 31st has rolled into IST June', () => {
    // 2026-05-31T18:30:00Z is 2026-06-01 00:00:00 IST — June has begun.
    const now = new Date('2026-05-31T18:30:00Z')
    const p = monthlyPeriod(now, 0)
    expect(p.label).toBe('June 2026')
  })

  it('rolls the year back correctly when "last month" from January', () => {
    const now = new Date('2026-01-10T00:00:00Z')
    const p = monthlyPeriod(now, 1)
    expect(p.label).toBe('December 2025')
    expect(p.periodStartDate).toBe('2025-12-01')
  })
})

describe('weeklyPeriod', () => {
  it('"last week" is the Monday-Sunday IST week before this one', () => {
    // 2026-06-17 is a Wednesday (IST).
    const now = new Date('2026-06-17T06:00:00Z') // 11:30 IST
    const p = weeklyPeriod(now, 1)
    expect(p.periodStartDate).toBe('2026-06-08') // Monday
    expect(p.periodEndDate).toBe('2026-06-14') // Sunday
  })

  it('"this week" when now falls exactly on Monday 00:00 IST', () => {
    // 2026-06-15 is a Monday. IST midnight = 2026-06-14T18:30:00Z.
    const now = new Date('2026-06-14T18:30:00Z')
    const p = weeklyPeriod(now, 0)
    expect(p.periodStartDate).toBe('2026-06-15')
    expect(p.periodEndDate).toBe('2026-06-21')
  })

  it('a timestamp one second before Monday IST midnight still belongs to the previous week', () => {
    const now = new Date('2026-06-14T18:29:59Z')
    const p = weeklyPeriod(now, 0)
    expect(p.periodStartDate).toBe('2026-06-08')
  })
})

describe('previousPeriod', () => {
  it('shifts a monthly period back by exactly one month-length window', () => {
    const now = new Date('2026-06-15T00:00:00Z')
    const current = monthlyPeriod(now, 0) // June 2026
    const prev = previousPeriod(current)
    expect(prev.periodStartDate).toBe('2026-05-01')
    expect(prev.end.getTime()).toBe(current.start.getTime())
  })

  it('shifts a weekly period back by exactly 7 days', () => {
    const now = new Date('2026-06-17T00:00:00Z')
    const current = weeklyPeriod(now, 0)
    const prev = previousPeriod(current)
    expect(prev.end.getTime()).toBe(current.start.getTime())
    expect(current.start.getTime() - prev.start.getTime()).toBe(7 * 24 * 60 * 60 * 1000)
  })
})
