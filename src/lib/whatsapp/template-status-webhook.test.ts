import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  handleTemplateStatusUpdate,
  handleTemplateQualityUpdate,
  normalizeTemplateStatus,
} from './template-status-webhook'

interface FakeRow {
  id: string
  meta_template_id?: string | null
  waba_id?: string
  name?: string
  language?: string
  business_id?: string
}

const reportErrorMock = vi.fn(async (..._args: unknown[]) => {})
vi.mock('@/lib/errors/report', () => ({ reportError: (...args: unknown[]) => reportErrorMock(...args) }))

function makeFakeDb(rows: FakeRow[], updateError: { message: string } | null = null) {
  const updates: Array<{ id: string; patch: Record<string, unknown> }> = []

  function selectBuilder() {
    const filters: Record<string, unknown> = {}
    const builder = {
      eq(col: string, val: unknown) {
        filters[col] = val
        return builder
      },
      async maybeSingle() {
        const match = rows.find((r) =>
          Object.entries(filters).every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v),
        )
        return {
          data: match ? { id: match.id, business_id: match.business_id ?? 'biz-x', name: match.name ?? 'tpl' } : null,
          error: null,
        }
      },
    }
    return builder
  }

  function updateBuilder(patch: Record<string, unknown>) {
    return {
      async eq(_col: string, id: unknown) {
        updates.push({ id: id as string, patch })
        return { error: updateError }
      },
    }
  }

  const from = vi.fn(() => ({
    select: () => selectBuilder(),
    update: (patch: Record<string, unknown>) => updateBuilder(patch),
  }))

  return { db: { from } as unknown as SupabaseClient, updates, from }
}

describe('normalizeTemplateStatus', () => {
  it('maps every Meta event to its own distinct TitleCase status', () => {
    expect(normalizeTemplateStatus('APPROVED')).toBe('Approved')
    expect(normalizeTemplateStatus('REJECTED')).toBe('Rejected')
    expect(normalizeTemplateStatus('PAUSED')).toBe('Paused')
    expect(normalizeTemplateStatus('DISABLED')).toBe('Disabled')
    expect(normalizeTemplateStatus('PENDING_DELETION')).toBe('Pending_deletion')
    expect(normalizeTemplateStatus('PENDING')).toBe('Pending')
    expect(normalizeTemplateStatus('IN_APPEAL')).toBe('Pending')
    expect(normalizeTemplateStatus('something-unexpected')).toBe('Draft')
  })
})

describe('handleTemplateStatusUpdate', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    reportErrorMock.mockClear()
  })

  it('approved: matches by message_template_id and clears any rejection reason', async () => {
    const { db, updates } = makeFakeDb([{ id: 'tpl-1', meta_template_id: '555' }])

    const result = await handleTemplateStatusUpdate(db, 'waba-1', {
      message_template_id: '555',
      event: 'APPROVED',
      reason: 'NONE',
    })

    expect(result).toEqual({ matched: true })
    expect(updates).toHaveLength(1)
    expect(updates[0].id).toBe('tpl-1')
    expect(updates[0].patch.status).toBe('Approved')
    expect(updates[0].patch.rejection_reason).toBeNull()
  })

  it('rejected with reason: stores the real reason code, not NONE', async () => {
    const { db, updates } = makeFakeDb([{ id: 'tpl-2', meta_template_id: '777', business_id: 'biz-2', name: 'offer' }])

    const result = await handleTemplateStatusUpdate(db, 'waba-1', {
      message_template_id: 777,
      event: 'REJECTED',
      reason: 'INVALID_FORMAT',
    })

    expect(result).toEqual({ matched: true })
    expect(updates[0].patch).toEqual(
      expect.objectContaining({ status: 'Rejected', rejection_reason: 'INVALID_FORMAT' }),
    )
    expect(reportErrorMock).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'webhook', code: 'template_rejected', businessId: 'biz-2' }),
    )
  })

  it('approved: does not report an error', async () => {
    const { db } = makeFakeDb([{ id: 'tpl-1', meta_template_id: '555' }])
    await handleTemplateStatusUpdate(db, 'waba-1', { message_template_id: '555', event: 'APPROVED' })
    expect(reportErrorMock).not.toHaveBeenCalled()
  })

  it('unknown template: logs the id only and returns without throwing or updating', async () => {
    const { db, updates } = makeFakeDb([{ id: 'tpl-1', meta_template_id: '555' }])

    const result = await handleTemplateStatusUpdate(db, 'waba-1', {
      message_template_id: '999-does-not-exist',
      event: 'APPROVED',
    })

    expect(result).toEqual({ matched: false })
    expect(updates).toHaveLength(0)
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('unknown template'), '999-does-not-exist')
  })

  it('duplicate event: replaying the same event twice is safe and produces the same result', async () => {
    const { db, updates } = makeFakeDb([{ id: 'tpl-3', meta_template_id: '42' }])
    const event = { message_template_id: '42', event: 'APPROVED', reason: 'NONE' }

    const first = await handleTemplateStatusUpdate(db, 'waba-1', event)
    const second = await handleTemplateStatusUpdate(db, 'waba-1', event)

    expect(first).toEqual({ matched: true })
    expect(second).toEqual({ matched: true })
    expect(updates).toHaveLength(2)
    expect(updates[0].patch.status).toBe(updates[1].patch.status)
  })

  it('cross-business isolation: the fallback (name+language) match never crosses a waba_id boundary', async () => {
    const { db, updates } = makeFakeDb([
      { id: 'biz-a-tpl', waba_id: 'waba-a', name: 'welcome_offer', language: 'en' },
      { id: 'biz-b-tpl', waba_id: 'waba-b', name: 'welcome_offer', language: 'en' },
    ])

    const result = await handleTemplateStatusUpdate(db, 'waba-a', {
      message_template_name: 'welcome_offer',
      message_template_language: 'en',
      event: 'APPROVED',
    })

    expect(result).toEqual({ matched: true })
    expect(updates).toHaveLength(1)
    expect(updates[0].id).toBe('biz-a-tpl')
  })

  it('throws with the db error message when the update itself fails', async () => {
    const { db } = makeFakeDb([{ id: 'tpl-1', meta_template_id: '1' }], { message: 'connection reset' })
    await expect(
      handleTemplateStatusUpdate(db, 'waba-1', { message_template_id: '1', event: 'APPROVED' }),
    ).rejects.toThrow(/connection reset/)
  })
})

describe('handleTemplateQualityUpdate', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('matches by message_template_id and stores the new quality score', async () => {
    const { db, updates } = makeFakeDb([{ id: 'tpl-1', meta_template_id: '555' }])

    const result = await handleTemplateQualityUpdate(db, 'waba-1', {
      message_template_id: '555',
      new_quality_score: 'YELLOW',
    })

    expect(result).toEqual({ matched: true })
    expect(updates[0].patch).toEqual(expect.objectContaining({ quality_score: 'YELLOW' }))
  })

  it('unknown template: returns matched false without updating', async () => {
    const { db, updates } = makeFakeDb([{ id: 'tpl-1', meta_template_id: '555' }])

    const result = await handleTemplateQualityUpdate(db, 'waba-1', {
      message_template_id: 'missing',
      new_quality_score: 'RED',
    })

    expect(result).toEqual({ matched: false })
    expect(updates).toHaveLength(0)
  })
})
