import { describe, it, expect } from 'vitest'
import { INTERACTIVE_LIMITS } from '@/lib/whatsapp/meta-api'
import {
  LANGUAGE_PROMPT,
  buildMainMenu,
  buildProductCaption,
  buildProductButtons,
  buildSeeMoreButton,
  buildInterestedButtons,
  discountPct,
  MENU_KEYWORD_RE,
  type CategoryRow,
} from './catalog-copy'

const CATEGORIES: CategoryRow[] = [
  { key: 'new', name_en: 'New Arrivals', name_ta: 'புதிய வரவுகள்' },
  { key: 'sarees', name_en: 'Sarees', name_ta: 'புடவைகள்' },
  { key: 'kurtis', name_en: 'Kurtis', name_ta: 'குர்த்திகள்' },
  { key: 'kids', name_en: 'Kids Wear', name_ta: 'குழந்தைகள் உடை' },
]

describe('catalog-copy WhatsApp limits', () => {
  const LANGS = ['en', 'ta'] as const

  it('language prompt buttons fit the title limit', () => {
    for (const b of LANGUAGE_PROMPT.buttons) {
      expect(b.title.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.buttonTitleMaxLength)
    }
  })

  it('main menu list fits row/section/body limits in both languages', () => {
    for (const lang of LANGS) {
      const menu = buildMainMenu(lang, 'Sri X Textiles', CATEGORIES)
      expect(menu.buttonLabel.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.buttonTitleMaxLength)
      expect(menu.body.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.bodyMaxLength)
      const totalRows = menu.sections.reduce((n, s) => n + s.rows.length, 0)
      expect(totalRows).toBeLessThanOrEqual(INTERACTIVE_LIMITS.maxListRowsTotal)
      for (const section of menu.sections) {
        for (const row of section.rows) {
          expect(row.title.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.listRowTitleMaxLength)
          if (row.description) {
            expect(row.description.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.listRowDescriptionMaxLength)
          }
        }
      }
    }
  })

  it('product action buttons fit the 3-button / title limits in both languages', () => {
    for (const lang of LANGS) {
      const buttons = buildProductButtons(lang, 'p1')
      expect(buttons.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.maxButtons)
      for (const b of buttons) expect(b.title.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.buttonTitleMaxLength)
    }
  })

  it('see-more and interested-reply buttons fit the title limit in both languages', () => {
    for (const lang of LANGS) {
      for (const b of buildSeeMoreButton(lang, 'sarees', 3).buttons) {
        expect(b.title.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.buttonTitleMaxLength)
      }
      for (const b of buildInterestedButtons(lang, 'p1')) {
        expect(b.title.length).toBeLessThanOrEqual(INTERACTIVE_LIMITS.buttonTitleMaxLength)
      }
    }
  })

  it('product card captions stay within the 1024-char image caption limit', () => {
    const product = {
      id: 'p1',
      name_en: 'Kanchipuram Silk Saree',
      name_ta: 'காஞ்சிபுரம் பட்டுப் புடவை',
      mrp: 4999,
      offer_price: 3999,
      colours: 'Red, Green, Gold',
      image_url: null,
    }
    for (const lang of LANGS) {
      expect(buildProductCaption(lang, product).length).toBeLessThanOrEqual(1024)
    }
  })
})

describe('discountPct', () => {
  it('rounds the percentage off MRP', () => {
    expect(discountPct(4999, 3999)).toBe(20)
    expect(discountPct(2499, 1999)).toBe(20)
    expect(discountPct(100, 50)).toBe(50)
  })

  it('returns 0 for a non-positive MRP instead of dividing by zero', () => {
    expect(discountPct(0, 0)).toBe(0)
  })
})

describe('buildProductCaption', () => {
  it('includes the computed discount % and both price fields', () => {
    const product = { id: 'p1', name_en: 'Cotton Saree', name_ta: 'காட்டன் புடவை', mrp: 1199, offer_price: 899, colours: 'Blue', image_url: null }
    const en = buildProductCaption('en', product)
    expect(en).toContain('1199')
    expect(en).toContain('899')
    expect(en).toContain(`${discountPct(1199, 899)}% off`)
    const ta = buildProductCaption('ta', product)
    expect(ta).toContain('காட்டன் புடவை')
    expect(ta).toContain(`${discountPct(1199, 899)}%`)
  })
})

describe('MENU_KEYWORD_RE', () => {
  it('matches MENU/மெனு case-insensitively, nothing else', () => {
    expect(MENU_KEYWORD_RE.test('menu')).toBe(true)
    expect(MENU_KEYWORD_RE.test('MENU')).toBe(true)
    expect(MENU_KEYWORD_RE.test('மெனு')).toBe(true)
    expect(MENU_KEYWORD_RE.test('hello')).toBe(false)
    expect(MENU_KEYWORD_RE.test('menu please')).toBe(false)
  })
})
