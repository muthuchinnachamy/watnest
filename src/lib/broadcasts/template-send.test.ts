import { describe, it, expect, vi } from 'vitest'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { sendTemplateWithFallbacks, isTemplateLanguageError, isMediaError } from './template-send'

const baseArgs = {
  phoneNumberId: 'pnid-1',
  accessToken: 'token-1',
  to: '+911234567890',
  templateName: 'offer_image_ta_v1',
}

describe('isTemplateLanguageError', () => {
  it('matches MetaApiError code 132001', () => {
    expect(isTemplateLanguageError(new MetaApiError('nope', 400, 132001))).toBe(true)
  })

  it('matches the documented message text', () => {
    expect(isTemplateLanguageError(new Error('Template name does not exist in the translation'))).toBe(true)
  })

  it('rejects unrelated errors', () => {
    expect(isTemplateLanguageError(new Error('Invalid phone number'))).toBe(false)
    expect(isTemplateLanguageError(new MetaApiError('nope', 400, 132012))).toBe(false)
  })
})

describe('isMediaError', () => {
  it('matches known media error codes', () => {
    expect(isMediaError(new MetaApiError('nope', 400, 131053))).toBe(true)
  })

  it('matches a message mentioning media', () => {
    expect(isMediaError(new Error('Media id is no longer valid'))).toBe(true)
  })

  it('rejects unrelated errors', () => {
    expect(isMediaError(new Error('Invalid phone number'))).toBe(false)
  })
})

describe('sendTemplateWithFallbacks', () => {
  it('returns the result as-is when the first send succeeds', async () => {
    const send = vi.fn().mockResolvedValue({ messageId: 'm1' })
    const result = await sendTemplateWithFallbacks({ ...baseArgs, language: 'ta' }, { send })
    expect(result).toEqual({ messageId: 'm1' })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('retries once in the fallback language when the requested language is not approved', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new MetaApiError('not found', 400, 132001))
      .mockResolvedValueOnce({ messageId: 'm2' })

    const result = await sendTemplateWithFallbacks({ ...baseArgs, language: 'ta' }, { send })

    expect(result).toEqual({ messageId: 'm2' })
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'en' }))
  })

  it('throws a clear error when both the requested language and the fallback are missing', async () => {
    const send = vi.fn().mockRejectedValue(new MetaApiError('not found', 400, 132001))

    await expect(sendTemplateWithFallbacks({ ...baseArgs, language: 'ta' }, { send })).rejects.toThrow(
      /no approved variant in language "ta" or fallback "en"/,
    )
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('does not retry when the language is already the fallback language', async () => {
    const send = vi.fn().mockRejectedValue(new MetaApiError('not found', 400, 132001))
    await expect(sendTemplateWithFallbacks({ ...baseArgs, language: 'en' }, { send })).rejects.toThrow()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('re-uploads the header image once and retries on a media error', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('Media id has expired'))
      .mockResolvedValueOnce({ messageId: 'm3' })
    const reuploadHeaderImage = vi.fn().mockResolvedValue('fresh-media-id')

    const result = await sendTemplateWithFallbacks(
      { ...baseArgs, headerImage: { id: 'stale-media-id' } },
      { send, reuploadHeaderImage },
    )

    expect(result).toEqual({ messageId: 'm3' })
    expect(reuploadHeaderImage).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ headerImage: { id: 'fresh-media-id' } }))
  })

  it('propagates a media error untouched when there is no reuploadHeaderImage dep', async () => {
    const send = vi.fn().mockRejectedValue(new Error('Media id has expired'))
    await expect(
      sendTemplateWithFallbacks({ ...baseArgs, headerImage: { id: 'stale-media-id' } }, { send }),
    ).rejects.toThrow('Media id has expired')
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('propagates an unrelated error untouched', async () => {
    const send = vi.fn().mockRejectedValue(new Error('Invalid phone number'))
    await expect(sendTemplateWithFallbacks(baseArgs, { send })).rejects.toThrow('Invalid phone number')
    expect(send).toHaveBeenCalledTimes(1)
  })
})
