import { describe, it, expect } from 'vitest'
import { parseMetaStatusError, getErrorHint, META_ERROR_HINTS } from './meta-error-hints'

describe('parseMetaStatusError', () => {
  it('parses a realistic Meta errors[] array', () => {
    const errors = [
      {
        code: 131047,
        title: 'Re-engagement message',
        message: 'Message failed to send because more than 24 hours have passed since the customer last replied to this number.',
        error_data: { details: 'Message failed to send because more than 24 hours have passed.' },
      },
    ]
    const parsed = parseMetaStatusError(errors)
    expect(parsed).toEqual({
      code: '131047',
      title: 'Re-engagement message',
      detail: 'Message failed to send because more than 24 hours have passed.',
      raw: errors,
    })
  })

  it('falls back to message when error_data.details is absent', () => {
    const errors = [{ code: 131026, title: 'Message Undeliverable', message: 'The message could not be delivered.' }]
    const parsed = parseMetaStatusError(errors)
    expect(parsed?.detail).toBe('The message could not be delivered.')
  })

  it('returns null for an empty or missing array', () => {
    expect(parseMetaStatusError([])).toBeNull()
    expect(parseMetaStatusError(undefined)).toBeNull()
    expect(parseMetaStatusError(null)).toBeNull()
    expect(parseMetaStatusError('not an array')).toBeNull()
  })

  it('handles a minimal error object (no title/message/error_data)', () => {
    const parsed = parseMetaStatusError([{ code: 131049 }])
    expect(parsed).toEqual({ code: '131049', title: null, detail: null, raw: [{ code: 131049 }] })
  })
})

describe('getErrorHint', () => {
  it('returns a hint for every documented code', () => {
    for (const code of Object.keys(META_ERROR_HINTS)) {
      expect(getErrorHint(code)).toBeTruthy()
      expect(getErrorHint(Number(code))).toBeTruthy()
    }
  })

  it.each([
    ['131047', /24-hour/i],
    ['131026', /undeliverable|unreachable/i],
    ['132000', /parameter count/i],
    ['132001', /does not exist in that language/i],
    ['132012', /parameter format|header/i],
    ['131049', /chose not to deliver/i],
    ['131056', /rate limit/i],
    ['470', /opted out/i],
    ['131050', /opted out/i],
  ])('maps code %s to a hint matching %s', (code, pattern) => {
    expect(getErrorHint(code)).toMatch(pattern)
  })

  it('returns undefined for an unknown or missing code', () => {
    expect(getErrorHint('999999')).toBeUndefined()
    expect(getErrorHint(undefined)).toBeUndefined()
    expect(getErrorHint(null)).toBeUndefined()
  })
})
