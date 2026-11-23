import { describe, it, expect } from 'vitest'
import {
  matchesGreetingTrigger,
  isYesReply,
  isWithinThrottle,
  isMediaExpired,
  buildWelcomeText,
  firstNameOrFallback,
  DEMO_THROTTLE_HOURS,
  MEDIA_MAX_AGE_DAYS,
} from './demo-greeting'

describe('matchesGreetingTrigger', () => {
  it.each(['hi', 'hii', 'hello', 'hai', 'hey', 'vanakkam', 'வணக்கம்', 'demo'])(
    'matches bare trigger word "%s"',
    (word) => {
      expect(matchesGreetingTrigger(word)).toBe(true)
    },
  )

  it('is case-insensitive and trims whitespace', () => {
    expect(matchesGreetingTrigger('  HELLO  ')).toBe(true)
    expect(matchesGreetingTrigger('Hi')).toBe(true)
  })

  it('strips punctuation', () => {
    expect(matchesGreetingTrigger('hi!!')).toBe(true)
    expect(matchesGreetingTrigger('hello.')).toBe(true)
    expect(matchesGreetingTrigger('hey?')).toBe(true)
  })

  it('strips emoji', () => {
    expect(matchesGreetingTrigger('hi 👋')).toBe(true)
    expect(matchesGreetingTrigger('👋 hello')).toBe(true)
  })

  it('does not match "OFFERS ..." text directly — that routing lives in webhook/route.ts via matchQrOptIn', () => {
    expect(matchesGreetingTrigger('OFFERS #demo')).toBe(false)
    expect(matchesGreetingTrigger('offers #counter')).toBe(false)
  })

  it('rejects unrelated text', () => {
    expect(matchesGreetingTrigger('what is the price')).toBe(false)
    expect(matchesGreetingTrigger('STOP')).toBe(false)
    expect(matchesGreetingTrigger('')).toBe(false)
    expect(matchesGreetingTrigger('   ')).toBe(false)
  })
})

describe('isYesReply', () => {
  it('matches "yes" case-insensitively, trimmed and punctuation-stripped', () => {
    expect(isYesReply('yes')).toBe(true)
    expect(isYesReply('YES')).toBe(true)
    expect(isYesReply('  Yes!  ')).toBe(true)
  })

  it('rejects anything else', () => {
    expect(isYesReply('yes please')).toBe(false)
    expect(isYesReply('no')).toBe(false)
    expect(isYesReply('hi')).toBe(false)
  })
})

describe('isWithinThrottle', () => {
  const now = new Date('2026-01-10T12:00:00Z')

  it('is false when there is no prior send', () => {
    expect(isWithinThrottle(null, now)).toBe(false)
    expect(isWithinThrottle(undefined, now)).toBe(false)
  })

  it(`is true within ${DEMO_THROTTLE_HOURS}h of the last send`, () => {
    const lastSent = new Date(now.getTime() - 1 * 60 * 60 * 1000).toISOString()
    expect(isWithinThrottle(lastSent, now)).toBe(true)
  })

  it(`is false once ${DEMO_THROTTLE_HOURS}h have passed`, () => {
    const lastSent = new Date(now.getTime() - 25 * 60 * 60 * 1000).toISOString()
    expect(isWithinThrottle(lastSent, now)).toBe(false)
  })
})

describe('isMediaExpired', () => {
  const now = new Date('2026-01-10T12:00:00Z')

  it('is expired when never uploaded', () => {
    expect(isMediaExpired(null, now)).toBe(true)
    expect(isMediaExpired(undefined, now)).toBe(true)
  })

  it(`is not expired within ${MEDIA_MAX_AGE_DAYS} days`, () => {
    const uploadedAt = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000).toISOString()
    expect(isMediaExpired(uploadedAt, now)).toBe(false)
  })

  it(`is expired past ${MEDIA_MAX_AGE_DAYS} days`, () => {
    const uploadedAt = new Date(now.getTime() - 26 * 24 * 60 * 60 * 1000).toISOString()
    expect(isMediaExpired(uploadedAt, now)).toBe(true)
  })
})

describe('firstNameOrFallback / buildWelcomeText', () => {
  it('uses the first name when present', () => {
    expect(firstNameOrFallback('Priya Kumar')).toBe('Priya')
    expect(buildWelcomeText('Priya Kumar')).toContain('Hi Priya 👋')
  })

  it('falls back to "there" when name is missing/blank', () => {
    expect(firstNameOrFallback(null)).toBe('there')
    expect(firstNameOrFallback('')).toBe('there')
    expect(buildWelcomeText(undefined)).toContain('Hi there 👋')
  })
})
