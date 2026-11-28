import { describe, it, expect } from 'vitest'
import {
  isLeadSourceTag,
  buildLeadTypeRows,
  parseLeadTypeRowId,
  LEAD_BUSINESS_TYPES,
} from './lead-capture'

describe('isLeadSourceTag', () => {
  it('accepts the four reserved lead-source tags', () => {
    expect(isLeadSourceTag('demo')).toBe(true)
    expect(isLeadSourceTag('expo')).toBe(true)
    expect(isLeadSourceTag('paper')).toBe(true)
    expect(isLeadSourceTag('web')).toBe(true)
  })

  it('rejects anything else, including a shop coupon tag or null', () => {
    expect(isLeadSourceTag('srix')).toBe(false)
    expect(isLeadSourceTag(null)).toBe(false)
  })
})

describe('buildLeadTypeRows / parseLeadTypeRowId', () => {
  it('builds one row per business type, round-tripping through the id', () => {
    const rows = buildLeadTypeRows()
    expect(rows).toHaveLength(LEAD_BUSINESS_TYPES.length)
    for (const row of rows) {
      expect(parseLeadTypeRowId(row.id)).not.toBeNull()
    }
  })

  it('capitalizes the row title', () => {
    const rows = buildLeadTypeRows()
    expect(rows.find((r) => r.id === 'lead_type_dress')?.title).toBe('Dress')
  })

  it('returns null for an unrelated or malformed id', () => {
    expect(parseLeadTypeRowId('lead_type_spaceship')).toBeNull()
    expect(parseLeadTypeRowId('some_other_flow_id')).toBeNull()
    expect(parseLeadTypeRowId(null)).toBeNull()
    expect(parseLeadTypeRowId(undefined)).toBeNull()
  })
})
