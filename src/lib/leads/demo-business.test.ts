import { describe, it, expect, afterEach } from 'vitest'
import { getDemoBusinessId, isDemoBusiness } from './demo-business'

const ORIGINAL = process.env.DEMO_BUSINESS_ID

describe('isDemoBusiness', () => {
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.DEMO_BUSINESS_ID
    else process.env.DEMO_BUSINESS_ID = ORIGINAL
  })

  it('is false when DEMO_BUSINESS_ID is unset', () => {
    delete process.env.DEMO_BUSINESS_ID
    expect(getDemoBusinessId()).toBeNull()
    expect(isDemoBusiness('biz-1')).toBe(false)
  })

  it('matches only the configured business id', () => {
    process.env.DEMO_BUSINESS_ID = 'biz-demo'
    expect(isDemoBusiness('biz-demo')).toBe(true)
    expect(isDemoBusiness('biz-other')).toBe(false)
  })

  it('is false for a null/undefined business id even when configured', () => {
    process.env.DEMO_BUSINESS_ID = 'biz-demo'
    expect(isDemoBusiness(null)).toBe(false)
    expect(isDemoBusiness(undefined)).toBe(false)
  })
})
