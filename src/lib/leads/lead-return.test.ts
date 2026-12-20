import { describe, it, expect } from 'vitest'
import { DEMO_KEYWORD_RE, buildOffScriptClosureReply, buildReturnTopicLabel, buildReturnStep, parseReturnChoice } from './lead-return'

describe('DEMO_KEYWORD_RE', () => {
  it('matches only the bare word, case-insensitively', () => {
    expect(DEMO_KEYWORD_RE.test('demo')).toBe(true)
    expect(DEMO_KEYWORD_RE.test('Demo')).toBe(true)
    expect(DEMO_KEYWORD_RE.test('DEMO')).toBe(true)
    expect(DEMO_KEYWORD_RE.test('demo please')).toBe(false)
    expect(DEMO_KEYWORD_RE.test('see a demo')).toBe(false)
  })
})

describe('buildOffScriptClosureReply', () => {
  it('returns language-appropriate copy', () => {
    expect(buildOffScriptClosureReply('en')).toMatch(/team will reach out/i)
    expect(buildOffScriptClosureReply('ta')).toMatch(/குழு/)
  })
})

describe('buildReturnTopicLabel', () => {
  it('prefers the business name when set', () => {
    const label = buildReturnTopicLabel('en', { businessName: "Priya's Boutique", businessType: 'dress', businessTypeOther: null })
    expect(label).toBe("Priya's Boutique")
  })

  it('falls back to the business type label when there is no business name', () => {
    const label = buildReturnTopicLabel('en', { businessName: null, businessType: 'dress', businessTypeOther: null })
    expect(label).toBe('Dress / Textile')
  })

  it('uses the typed-in "other" business type when that is what was given', () => {
    const label = buildReturnTopicLabel('en', { businessName: null, businessType: 'other', businessTypeOther: 'Wedding photography' })
    expect(label).toBe('Wedding photography')
  })

  it('returns null when nothing was ever captured', () => {
    const label = buildReturnTopicLabel('en', { businessName: null, businessType: null, businessTypeOther: null })
    expect(label).toBeNull()
  })

  it('returns the Tamil title for a known business type', () => {
    const label = buildReturnTopicLabel('ta', { businessName: null, businessType: 'grocery', businessTypeOther: null })
    expect(label).toBe('மளிகை')
  })
})

describe('buildReturnStep', () => {
  it('greets by name and references the topic when both are known', () => {
    const step = buildReturnStep('en', 'Priya', "Priya's Boutique")
    expect(step.body).toMatch(/Hi Priya!/)
    expect(step.body).toMatch(/Priya's Boutique/)
    expect(step.buttons).toHaveLength(2)
    expect(step.buttons[0].id).toBe('PF:RETURN:demo')
    expect(step.buttons[1].id).toBe('PF:RETURN:talk')
  })

  it('falls back to a generic welcome-back with no name or topic', () => {
    const step = buildReturnStep('en', null, null)
    expect(step.body).toMatch(/^Hi! Welcome back/)
  })
})

describe('parseReturnChoice', () => {
  it('parses demo and talk, rejects anything else', () => {
    expect(parseReturnChoice('PF:RETURN:demo')).toBe('demo')
    expect(parseReturnChoice('PF:RETURN:talk')).toBe('talk')
    expect(parseReturnChoice('PF:STEP6:demo')).toBeNull()
    expect(parseReturnChoice(null)).toBeNull()
  })
})
