import { describe, it, expect } from 'vitest'
import { INTERACTIVE_LIMITS } from '@/lib/whatsapp/meta-api'
import {
  isLeadSourceTag,
  LANGUAGE_STEP,
  buildIntroLine,
  buildRoleStep,
  parseRole,
  buildBusinessTypeStep,
  parseBusinessType,
  buildOtherBusinessTypePrompt,
  buildNameConfirmStep,
  parseNameConfirmChoice,
  buildNameOtherPrompt,
  buildBusinessNamePrompt,
  buildAreaPrompt,
  buildReaskPrefix,
  isUnrelatedFreeText,
  buildDemoOrTalkStep,
  parseDemoOrTalkChoice,
  buildCatalogIntroLine,
  buildPostCatalogStep,
  parsePostCatalogChoice,
  buildTalkToUsReply,
  buildBookCallReply,
  buildPricingReply,
  START_KEYWORD_RE,
} from './lead-capture'

const LANGS = ['en', 'ta'] as const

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

describe('role (step 4)', () => {
  it('round-trips through its reply id', () => {
    for (const lang of LANGS) {
      for (const btn of buildRoleStep(lang).buttons) {
        expect(parseRole(btn.id)).not.toBeNull()
      }
    }
  })

  it('returns null for an unrelated id', () => {
    expect(parseRole('PF:ROLE:spaceship')).toBeNull()
    expect(parseRole('PF:LANG:en')).toBeNull()
    expect(parseRole(null)).toBeNull()
  })
})

describe('business type (step 5)', () => {
  it('owner branch has 5 rows, individual branch has 3, both round-trip', () => {
    for (const lang of LANGS) {
      const owner = buildBusinessTypeStep(lang, 'owner')
      expect(owner.sections[0].rows).toHaveLength(5)
      for (const row of owner.sections[0].rows) expect(parseBusinessType(row.id)).not.toBeNull()

      const individual = buildBusinessTypeStep(lang, 'individual')
      expect(individual.sections[0].rows).toHaveLength(3)
      for (const row of individual.sections[0].rows) expect(parseBusinessType(row.id)).not.toBeNull()
    }
  })

  it('both branches share an "other" row', () => {
    const owner = buildBusinessTypeStep('en', 'owner')
    const individual = buildBusinessTypeStep('en', 'individual')
    expect(owner.sections[0].rows.some((r) => r.id === 'PF:BTYPE:other')).toBe(true)
    expect(individual.sections[0].rows.some((r) => r.id === 'PF:BTYPE:other')).toBe(true)
  })

  it('returns null for an unrelated id', () => {
    expect(parseBusinessType('PF:BTYPE:spaceship')).toBeNull()
    expect(parseBusinessType(null)).toBeNull()
  })
})

describe('mandatory details (migration 041)', () => {
  it('name-confirm step interpolates the given name and round-trips through its reply id', () => {
    for (const lang of LANGS) {
      const step = buildNameConfirmStep(lang, 'Priya')
      expect(step.body).toContain('Priya')
      for (const btn of step.buttons) expect(parseNameConfirmChoice(btn.id)).not.toBeNull()
    }
  })

  it('parseNameConfirmChoice returns null for an unrelated id', () => {
    expect(parseNameConfirmChoice('PF:NAME:spaceship')).toBeNull()
    expect(parseNameConfirmChoice('PF:ROLE:owner')).toBeNull()
    expect(parseNameConfirmChoice(null)).toBeNull()
  })

  it('isUnrelatedFreeText flags blank text and the MENU keyword (both languages), nothing else', () => {
    expect(isUnrelatedFreeText('')).toBe(true)
    expect(isUnrelatedFreeText('   ')).toBe(true)
    expect(isUnrelatedFreeText('menu')).toBe(true)
    expect(isUnrelatedFreeText('MENU')).toBe(true)
    expect(isUnrelatedFreeText('மெனு')).toBe(true)
    expect(isUnrelatedFreeText('Priya')).toBe(false)
    expect(isUnrelatedFreeText('Coimbatore')).toBe(false)
  })
})

describe('demo-or-talk (step 6) / post-catalog (step 8)', () => {
  it('round-trip through their reply ids', () => {
    for (const lang of LANGS) {
      for (const btn of buildDemoOrTalkStep(lang).buttons) expect(parseDemoOrTalkChoice(btn.id)).not.toBeNull()
      for (const btn of buildPostCatalogStep(lang).buttons) expect(parsePostCatalogChoice(btn.id)).not.toBeNull()
    }
  })

  it('reject ids from the other step', () => {
    expect(parseDemoOrTalkChoice('PF:STEP8:book')).toBeNull()
    expect(parsePostCatalogChoice('PF:STEP6:demo')).toBeNull()
  })
})

describe('START_KEYWORD_RE', () => {
  it('matches "start" case-insensitively, nothing else', () => {
    expect(START_KEYWORD_RE.test('start')).toBe(true)
    expect(START_KEYWORD_RE.test('START')).toBe(true)
    expect(START_KEYWORD_RE.test('restart')).toBe(false)
    expect(START_KEYWORD_RE.test('start over')).toBe(false)
  })
})

describe('WhatsApp limits (both languages)', () => {
  it('every button title, list row, and body/buttonLabel fits', () => {
    for (const b of LANGUAGE_STEP.buttons) expect(b.title.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.buttonTitleMaxLength)
    expect(LANGUAGE_STEP.body.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.bodyMaxLength)

    for (const lang of LANGS) {
      const role = buildRoleStep(lang)
      expect(role.buttons.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.maxButtons)
      for (const b of role.buttons) expect(b.title.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.buttonTitleMaxLength)
      expect(role.body.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.bodyMaxLength)

      for (const r of ['owner', 'individual'] as const) {
        const bt = buildBusinessTypeStep(lang, r)
        expect(bt.buttonLabel.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.buttonTitleMaxLength)
        expect(bt.body.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.bodyMaxLength)
        const totalRows = bt.sections.reduce((n, s) => n + s.rows.length, 0)
        expect(totalRows).toBeLessThanOrEqual(INTERACTIVE_LIMITS.maxListRowsTotal)
        for (const row of bt.sections[0].rows) {
          expect(row.title.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.listRowTitleMaxLength)
        }
      }

      const nameConfirm = buildNameConfirmStep(lang, 'Priyadarshini Subramaniam')
      expect(nameConfirm.buttons.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.maxButtons)
      for (const b of nameConfirm.buttons) expect(b.title.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.buttonTitleMaxLength)
      expect(nameConfirm.body.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.bodyMaxLength)

      const step6 = buildDemoOrTalkStep(lang)
      expect(step6.buttons.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.maxButtons)
      for (const b of step6.buttons) expect(b.title.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.buttonTitleMaxLength)

      const step8 = buildPostCatalogStep(lang)
      expect(step8.buttons.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.maxButtons)
      for (const b of step8.buttons) expect(b.title.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.buttonTitleMaxLength)

      // Plain-text sends (no interactive limit, but must still be sane).
      expect(buildIntroLine(lang).length).toBeGreaterThan(0)
      expect(buildCatalogIntroLine(lang).length).toBeGreaterThan(0)
      expect(buildOtherBusinessTypePrompt(lang).length).toBeGreaterThan(0)
      expect(buildNameOtherPrompt(lang).length).toBeGreaterThan(0)
      expect(buildBusinessNamePrompt(lang).length).toBeGreaterThan(0)
      expect(buildAreaPrompt(lang).length).toBeGreaterThan(0)
      expect(buildReaskPrefix(lang).length).toBeGreaterThan(0)
      expect(buildTalkToUsReply(lang).length).toBeGreaterThan(0)
      expect(buildBookCallReply(lang).length).toBeGreaterThan(0)
      expect(buildPricingReply(lang).length).toBeGreaterThan(0)
    }
  })
})
