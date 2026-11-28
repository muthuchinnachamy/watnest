/**
 * T9 report periods, all boundaries computed in Asia/Kolkata (IST,
 * fixed UTC+5:30, no DST — so plain offset math is correct and
 * doesn't need a timezone library) even though every stored
 * timestamp is UTC. `start`/`end` are the UTC instants a caller
 * compares stored timestamps against ([start, end) — end exclusive).
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

export interface Period {
  /** 'custom' (the /reports dashboard's custom date-range picker) is
   *  never used as report_runs.period_type — only the cron's
   *  monthly/weekly runs write there. previousPeriod() relies on this
   *  to know whether a fixed-duration subtraction is exact (weekly,
   *  custom) or would land on the wrong day (monthly — months aren't
   *  all the same length). */
  type: 'monthly' | 'weekly' | 'custom'
  /** UTC instant of IST midnight on the first day of the period (inclusive). */
  start: Date
  /** UTC instant of IST midnight on the first day after the period (exclusive). */
  end: Date
  /** IST calendar date of `start`, for the report_runs unique key. */
  periodStartDate: string
  periodEndDate: string
  label: string
}

function istFields(date: Date): { year: number; month: number; day: number } {
  const ist = new Date(date.getTime() + IST_OFFSET_MS)
  return { year: ist.getUTCFullYear(), month: ist.getUTCMonth(), day: ist.getUTCDate() }
}

/** The UTC instant corresponding to IST midnight on the given IST calendar date. */
function istMidnightUtc(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day, 0, 0, 0) - IST_OFFSET_MS)
}

/** The IST calendar date (YYYY-MM-DD) a UTC instant falls on. */
export function toDateOnly(utcInstant: Date): string {
  const ist = new Date(utcInstant.getTime() + IST_OFFSET_MS)
  return ist.toISOString().slice(0, 10)
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/** The calendar month containing `now` (IST), offset by `monthsAgo` months. monthsAgo=1 → last month. */
export function monthlyPeriod(now: Date, monthsAgo: number = 1): Period {
  const { year, month } = istFields(now)
  const targetMonthIndex = month - monthsAgo
  const start = istMidnightUtc(year, targetMonthIndex, 1)
  const end = istMidnightUtc(year, targetMonthIndex + 1, 1)
  const startFields = istFields(start)
  return {
    type: 'monthly',
    start,
    end,
    periodStartDate: toDateOnly(start),
    periodEndDate: toDateOnly(new Date(end.getTime() - 1)),
    label: `${MONTH_NAMES[startFields.month]} ${startFields.year}`,
  }
}

/** Monday–Sunday week containing `now` (IST), offset by `weeksAgo` weeks. weeksAgo=1 → last week. */
export function weeklyPeriod(now: Date, weeksAgo: number = 1): Period {
  const { year, month, day } = istFields(now)
  const thisWeekStart = istMidnightUtc(year, month, day)
  // getUTCDay() on the IST-shifted instant: 0=Sun..6=Sat. ISO week starts Monday.
  const istDow = new Date(now.getTime() + IST_OFFSET_MS).getUTCDay()
  const daysSinceMonday = (istDow + 6) % 7
  const mondayThisWeek = new Date(thisWeekStart.getTime() - daysSinceMonday * 24 * 60 * 60 * 1000)
  const start = new Date(mondayThisWeek.getTime() - weeksAgo * 7 * 24 * 60 * 60 * 1000)
  const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000)
  const startDateOnly = toDateOnly(start)
  const endDateOnly = toDateOnly(new Date(end.getTime() - 1))
  return {
    type: 'weekly',
    start,
    end,
    periodStartDate: startDateOnly,
    periodEndDate: endDateOnly,
    label: `${startDateOnly} – ${endDateOnly}`,
  }
}

/** The period immediately before `period`, for the "± change" comparison.
 *  Monthly periods shift by one calendar month (not a fixed duration —
 *  months aren't all the same length, so duration-based subtraction
 *  would land on the wrong day for a 31-day month). Weekly (and any
 *  other, e.g. a dashboard custom range) periods are always a fixed
 *  duration, so subtracting it is exact. */
export function previousPeriod(period: Period): Period {
  if (period.type === 'monthly') {
    const { year, month } = istFields(period.start)
    const start = istMidnightUtc(year, month - 1, 1)
    const end = period.start
    const startFields = istFields(start)
    return {
      type: 'monthly',
      start,
      end,
      periodStartDate: toDateOnly(start),
      periodEndDate: toDateOnly(new Date(end.getTime() - 1)),
      label: `${MONTH_NAMES[startFields.month]} ${startFields.year}`,
    }
  }

  const durationMs = period.end.getTime() - period.start.getTime()
  const start = new Date(period.start.getTime() - durationMs)
  const end = period.start
  return {
    type: period.type,
    start,
    end,
    periodStartDate: toDateOnly(start),
    periodEndDate: toDateOnly(new Date(end.getTime() - 1)),
    label: `${toDateOnly(start)} – ${toDateOnly(new Date(end.getTime() - 1))}`,
  }
}
