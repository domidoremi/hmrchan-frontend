import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatDate, formatDateTime, formatRelativeTime } from '../date'

describe('server date formatting', () => {
  let previousLanguage: string

  beforeEach(() => {
    previousLanguage = document.documentElement.lang
    document.documentElement.lang = 'en'
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-20T12:35:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    document.documentElement.lang = previousLanguage
  })

  it.each([
    '2026-12-20T20:30:00+0800',
    '2026-12-20T08:00:00-0430',
    '2026-12-20T12:30:00+0000',
    '  2026-12-20T20:30:00+0800  ',
    '2026-12-20T20:30:00+08:00',
    '2026-12-20T08:00:00-04:30',
    '2026-12-20T12:30:00Z',
    '2026-12-20T12:30:00',
  ])('preserves the instant of a recent server timestamp: %s', (input) => {
    const translate = vi.fn((key: string) => key)

    expect(formatRelativeTime(input, translate)).toBe('common.minutesAgo')
    expect(translate).toHaveBeenCalledExactlyOnceWith('common.minutesAgo', { n: 5 })
  })

  it.each([
    '2026-11-20T20:30:00+0800',
    '2026-11-20T08:00:00-0430',
    '2026-11-20T12:30:00+0000',
    '  2026-11-20T20:30:00+0800  ',
    '2026-11-20T20:30:00+08:00',
    '2026-11-20T08:00:00-04:30',
    '2026-11-20T12:30:00Z',
    '2026-11-20T12:30:00',
  ])('formats an older server timestamp in the current locale: %s', (input) => {
    const expected = new Date('2026-11-20T12:30:00Z')
    const translate = vi.fn((key: string) => key)

    expect(formatDate(input)).toBe(expected.toLocaleDateString('en-US'))
    expect(formatDateTime(input)).toBe(expected.toLocaleString('en-US'))
    expect(formatRelativeTime(input, translate)).toBe(expected.toLocaleDateString('en-US'))
    expect(translate).not.toHaveBeenCalled()
  })

  it.each(['', '   ', 'not-a-date', 1700000000, null, {}])(
    'omits invalid server dates instead of rendering an error: %j',
    (input) => {
      const translate = vi.fn((key: string) => key)
      expect(formatRelativeTime(input, translate)).toBe('')
      expect(formatDate(input)).toBe('')
      expect(formatDateTime(input)).toBe('')
      expect(translate).not.toHaveBeenCalled()
    }
  )

  it('uses an explicit date locale instead of the document language', () => {
    const translate = vi.fn((key: string) => key)
    const input = '2026-11-20T12:30:00Z'

    expect(formatRelativeTime(input, translate, 'zh-CN')).toBe(
      new Date(input).toLocaleDateString('zh-CN')
    )
    expect(document.documentElement.lang).toBe('en')
    expect(translate).not.toHaveBeenCalled()
  })
})
