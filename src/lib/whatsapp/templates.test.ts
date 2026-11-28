import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import {
  TEMPLATE_DEFS,
  validateTemplateDef,
  buildTemplatePayload,
  createStandardTemplates,
  TemplateDefError,
} from './templates'

describe('TEMPLATE_DEFS', () => {
  it('every definition is internally valid', () => {
    for (const def of TEMPLATE_DEFS) {
      expect(() => validateTemplateDef(def)).not.toThrow()
    }
  })

  it('includes site_visit_v2 (M1-4 addition)', () => {
    expect(TEMPLATE_DEFS.some((d) => d.name === 'site_visit_v2')).toBe(true)
  })

  it('buildTemplatePayload attaches an IMAGE header using the given handle', () => {
    const def = TEMPLATE_DEFS[0]
    const payload = buildTemplatePayload(def, 'handle-123')
    const header = (payload.components as Array<Record<string, unknown>>).find((c) => c.type === 'HEADER')
    expect(header).toEqual({ type: 'HEADER', format: 'IMAGE', example: { header_handle: ['handle-123'] } })
  })

  it('rejects a body that starts with a variable', () => {
    expect(() =>
      validateTemplateDef({ name: 'bad', language: 'en', body: '{{1}} hi', bodyExamples: ['x'], footer: 'f', quickReplyText: 'ok' }),
    ).toThrow(TemplateDefError)
  })
})

describe('createStandardTemplates', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/message_templates?')) {
          return { ok: true, json: async () => ({ data: [] }) } as Response
        }
        if (url.includes('/uploads?')) {
          return { ok: true, json: async () => ({ id: 'upload-session-1' }) } as Response
        }
        if (url.includes('upload-session-1')) {
          return { ok: true, json: async () => ({ h: 'header-handle-1' }) } as Response
        }
        if (url.includes('/message_templates') && !url.includes('?')) {
          return { ok: true, json: async () => ({ id: 'tpl-1', status: 'PENDING' }) } as Response
        }
        throw new Error(`unexpected fetch: ${url}`)
      }),
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('creates every template when none exist yet', async () => {
    const results = await createStandardTemplates({
      wabaId: 'waba-1',
      accessToken: 'token',
      appId: 'app-1',
      imageBuffer: Buffer.from('fake-image-bytes'),
      only: ['site_visit_v2'],
    })
    expect(results).toEqual([
      { name: 'site_visit_v2', language: 'en', result: 'created (id=tpl-1, status=PENDING)' },
    ])
  })

  it('skips a template that already exists on the WABA', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/message_templates?')) {
          return { ok: true, json: async () => ({ data: [{ name: 'site_visit_v2', language: 'en', status: 'APPROVED' }] }) } as Response
        }
        throw new Error(`unexpected fetch: ${url}`)
      }),
    )
    const results = await createStandardTemplates({
      wabaId: 'waba-1',
      accessToken: 'token',
      appId: 'app-1',
      imageBuffer: Buffer.from('fake-image-bytes'),
      only: ['site_visit_v2'],
    })
    expect(results).toEqual([
      { name: 'site_visit_v2', language: 'en', result: 'skipped (already exists, status=APPROVED)' },
    ])
  })
})
