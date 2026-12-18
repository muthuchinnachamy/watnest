import { describe, it, expect, vi, afterEach } from 'vitest'

import {
  normalizeTemplateName,
  buildCustomTemplatePayload,
  validateCustomTemplateInput,
  createCustomTemplate,
  CustomTemplateValidationError,
  type CustomTemplateInput,
} from './custom-template'

describe('normalizeTemplateName', () => {
  it('lowercases and underscores spaces/punctuation', () => {
    expect(normalizeTemplateName('Order Confirmation!')).toBe('order_confirmation')
  })

  it('collapses repeated separators and trims leading/trailing underscores', () => {
    expect(normalizeTemplateName('  --Site Visit--  ')).toBe('site_visit')
  })

  it('leaves an already-valid name untouched', () => {
    expect(normalizeTemplateName('order_confirmation_v2')).toBe('order_confirmation_v2')
  })
})

function baseCustomInput(overrides: Partial<CustomTemplateInput> = {}): CustomTemplateInput {
  return {
    name: 'order_confirmation',
    language: 'en',
    category: 'UTILITY',
    headerType: 'none',
    bodyText: 'Hi {{1}}, your order {{2}} is confirmed.',
    bodyExamples: ['Priya', '#1042'],
    ...overrides,
  }
}

describe('buildCustomTemplatePayload', () => {
  it('detects {{n}} variables and attaches them as the body example, in order', () => {
    const payload = buildCustomTemplatePayload(baseCustomInput())
    const body = (payload.components as Array<Record<string, unknown>>).find((c) => c.type === 'BODY')
    expect(body).toEqual({
      type: 'BODY',
      text: 'Hi {{1}}, your order {{2}} is confirmed.',
      example: { body_text: [['Priya', '#1042']] },
    })
  })

  it('omits the body example when the body has no variables', () => {
    const payload = buildCustomTemplatePayload(baseCustomInput({ bodyText: 'Thanks for shopping with us.', bodyExamples: [] }))
    const body = (payload.components as Array<Record<string, unknown>>).find((c) => c.type === 'BODY')
    expect(body).toEqual({ type: 'BODY', text: 'Thanks for shopping with us.' })
  })

  it('attaches a TEXT header with its own example when it has a variable', () => {
    const payload = buildCustomTemplatePayload(
      baseCustomInput({ headerType: 'text', headerText: 'Hi {{1}}!', headerExample: 'Priya' }),
    )
    const header = (payload.components as Array<Record<string, unknown>>).find((c) => c.type === 'HEADER')
    expect(header).toEqual({ type: 'HEADER', format: 'TEXT', text: 'Hi {{1}}!', example: { header_text: ['Priya'] } })
  })

  it('attaches an IMAGE header using the uploaded handle', () => {
    const payload = buildCustomTemplatePayload(baseCustomInput({ headerType: 'image' }), 'handle-abc')
    const header = (payload.components as Array<Record<string, unknown>>).find((c) => c.type === 'HEADER')
    expect(header).toEqual({ type: 'HEADER', format: 'IMAGE', example: { header_handle: ['handle-abc'] } })
  })

  it('attaches a VIDEO header using the uploaded handle', () => {
    const payload = buildCustomTemplatePayload(baseCustomInput({ headerType: 'video' }), 'handle-vid')
    const header = (payload.components as Array<Record<string, unknown>>).find((c) => c.type === 'HEADER')
    expect(header).toEqual({ type: 'HEADER', format: 'VIDEO', example: { header_handle: ['handle-vid'] } })
  })

  it('attaches a DOCUMENT header using the uploaded handle', () => {
    const payload = buildCustomTemplatePayload(baseCustomInput({ headerType: 'document' }), 'handle-doc')
    const header = (payload.components as Array<Record<string, unknown>>).find((c) => c.type === 'HEADER')
    expect(header).toEqual({ type: 'HEADER', format: 'DOCUMENT', example: { header_handle: ['handle-doc'] } })
  })

  it('attaches up to 3 quick-reply buttons', () => {
    const payload = buildCustomTemplatePayload(baseCustomInput({ buttons: ['Track order', 'Contact us'] }))
    const buttons = (payload.components as Array<Record<string, unknown>>).find((c) => c.type === 'BUTTONS')
    expect(buttons).toEqual({
      type: 'BUTTONS',
      buttons: [
        { type: 'QUICK_REPLY', text: 'Track order' },
        { type: 'QUICK_REPLY', text: 'Contact us' },
      ],
    })
  })

  it('rejects a name with spaces/uppercase before hitting Meta', () => {
    expect(() => buildCustomTemplatePayload(baseCustomInput({ name: 'Order Confirmation' }))).toThrow(
      CustomTemplateValidationError,
    )
  })

  it('rejects a body that starts with a variable', () => {
    expect(() =>
      buildCustomTemplatePayload(baseCustomInput({ bodyText: '{{1}} hi', bodyExamples: ['x'] })),
    ).toThrow(/must not start or end with a variable/)
  })

  it('rejects a variable/example count mismatch', () => {
    expect(() => buildCustomTemplatePayload(baseCustomInput({ bodyExamples: ['Priya'] }))).toThrow(
      /2 variable\(s\) but 1 sample value/,
    )
  })

  it('rejects more than 3 buttons', () => {
    expect(() =>
      buildCustomTemplatePayload(baseCustomInput({ buttons: ['a', 'b', 'c', 'd'] })),
    ).toThrow(/at most 3/i)
  })

  it('rejects an IMAGE header with no uploaded handle', () => {
    expect(() => buildCustomTemplatePayload(baseCustomInput({ headerType: 'image' }))).toThrow(
      /header image is required/i,
    )
  })

  it('rejects a VIDEO header with no uploaded handle', () => {
    expect(() => buildCustomTemplatePayload(baseCustomInput({ headerType: 'video' }))).toThrow(
      /header video is required/i,
    )
  })
})

describe('validateCustomTemplateInput field attribution', () => {
  it('attaches the field name a UI input can key off of', () => {
    try {
      validateCustomTemplateInput(baseCustomInput({ name: 'Bad Name' }))
      expect.unreachable('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(CustomTemplateValidationError)
      expect((e as CustomTemplateValidationError).field).toBe('name')
    }
  })
})

describe('createCustomTemplate', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns success with Meta\'s id and status on a 200 response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ id: 'tpl-99', status: 'PENDING' }) }) as unknown as Response),
    )
    const result = await createCustomTemplate({ wabaId: 'waba-1', accessToken: 'token', input: baseCustomInput() })
    expect(result).toEqual({ success: true, id: 'tpl-99', status: 'PENDING' })
  })

  it('surfaces Meta\'s error message and error_user_msg instead of throwing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            ok: false,
            json: async () => ({
              error: { message: '(#100) Invalid parameter', error_user_msg: 'A template with this name already exists.' },
            }),
          }) as unknown as Response,
      ),
    )
    const result = await createCustomTemplate({ wabaId: 'waba-1', accessToken: 'token', input: baseCustomInput() })
    expect(result.success).toBe(false)
    expect(result.error).toBe('(#100) Invalid parameter')
    expect(result.errorUserMsg).toBe('A template with this name already exists.')
  })

  it('surfaces a local validation failure (field-attributed) without calling Meta at all', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const result = await createCustomTemplate({
      wabaId: 'waba-1',
      accessToken: 'token',
      input: baseCustomInput({ bodyExamples: [] }),
    })
    expect(result.success).toBe(false)
    expect(result.field).toBe('bodyExamples')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('requires META_APP_ID for an image header and never calls Meta without it', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const result = await createCustomTemplate({
      wabaId: 'waba-1',
      accessToken: 'token',
      input: baseCustomInput({ headerType: 'image' }),
      headerMediaBuffer: Buffer.from('fake-image-bytes'),
    })
    expect(result.success).toBe(false)
    expect(result.field).toBe('headerMedia')
    expect(result.error).toMatch(/META_APP_ID/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('requires the media buffer for a video header and never calls Meta without it', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const result = await createCustomTemplate({
      wabaId: 'waba-1',
      accessToken: 'token',
      appId: 'app-1',
      input: baseCustomInput({ headerType: 'video' }),
    })
    expect(result.success).toBe(false)
    expect(result.field).toBe('headerMedia')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('uploads a VIDEO header via the Resumable Upload API, then submits the template with the returned handle', async () => {
    const fetchSpy = vi
      .fn()
      // 1. POST /{app-id}/uploads — starts the session
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'upload:session-1' }) } as unknown as Response)
      // 2. POST /{upload_id} — sends the bytes, returns the handle
      .mockResolvedValueOnce({ ok: true, json: async () => ({ h: 'handle-vid-xyz' }) } as unknown as Response)
      // 3. POST /{waba_id}/message_templates — the actual template submission
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'tpl-55', status: 'PENDING' }) } as unknown as Response)
    vi.stubGlobal('fetch', fetchSpy)

    const result = await createCustomTemplate({
      wabaId: 'waba-1',
      accessToken: 'token',
      appId: 'app-1',
      input: baseCustomInput({ headerType: 'video' }),
      headerMediaBuffer: Buffer.from('fake-video-bytes'),
    })

    expect(result).toEqual({ success: true, id: 'tpl-55', status: 'PENDING' })
    expect(fetchSpy).toHaveBeenCalledTimes(3)

    // The final call is the actual template payload — it must carry
    // the handle the upload returned, not a placeholder.
    const finalCallBody = JSON.parse(fetchSpy.mock.calls[2][1].body as string)
    const header = (finalCallBody.components as Array<Record<string, unknown>>).find((c) => c.type === 'HEADER')
    expect(header).toEqual({ type: 'HEADER', format: 'VIDEO', example: { header_handle: ['handle-vid-xyz'] } })
  })
})
