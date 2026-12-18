import { describe, it, expect } from 'vitest'
import { resolveInteractiveBubbleView } from './message-bubble'

describe('resolveInteractiveBubbleView', () => {
  it('treats a customer message as a tap, using content_text as the tapped title', () => {
    const view = resolveInteractiveBubbleView({
      sender_type: 'customer',
      content_text: 'Existing customer',
      interactive_options: null,
    })
    expect(view).toEqual({ kind: 'tapped', label: 'Existing customer' })
  })

  it('falls back to a placeholder label when a customer tap has no content_text', () => {
    const view = resolveInteractiveBubbleView({
      sender_type: 'customer',
      content_text: undefined,
      interactive_options: null,
    })
    expect(view).toEqual({ kind: 'tapped', label: '[Interactive reply]' })
  })

  it('treats a bot message as sent, surfacing the offered options as chips', () => {
    const view = resolveInteractiveBubbleView({
      sender_type: 'bot',
      content_text: 'Pick one:',
      interactive_options: ['Yes', 'No', 'Maybe'],
    })
    expect(view).toEqual({ kind: 'sent', bodyText: 'Pick one:', options: ['Yes', 'No', 'Maybe'] })
  })

  it('defaults to an empty options list for a bot message with none stored (pre-migration-043 rows)', () => {
    const view = resolveInteractiveBubbleView({
      sender_type: 'bot',
      content_text: 'Pick one:',
      interactive_options: null,
    })
    expect(view).toEqual({ kind: 'sent', bodyText: 'Pick one:', options: [] })
  })

  it('never shows a "tapped" view for a bot-sent message, even with no body text', () => {
    const view = resolveInteractiveBubbleView({
      sender_type: 'bot',
      content_text: undefined,
      interactive_options: ['Option A'],
    })
    expect(view).toEqual({ kind: 'sent', bodyText: null, options: ['Option A'] })
  })
})
