import { describe, expect, it, vi } from 'vitest'
import { formatDate, formatDateTime, formatRelativeTime, parseServerDate } from '../date'

describe('server date helpers', () => {
  it.each(['', '   ', 'not-a-date'])('returns no display text for invalid date %j', (value) => {
    expect(formatDate(value)).toBe('')
    expect(formatDateTime(value)).toBe('')
    expect(
      formatRelativeTime(
        value,
        vi.fn((key) => key)
      )
    ).toBe('')
  })

  it('treats timestamps without a timezone as UTC', () => {
    expect(parseServerDate('2026-04-14T08:30:00').toISOString()).toBe('2026-04-14T08:30:00.000Z')
  })

  it('parses compact and colonized numeric timezone offsets equally', () => {
    expect(parseServerDate('2026-04-14T08:30:00+0800').getTime()).toBe(
      parseServerDate('2026-04-14T08:30:00+08:00').getTime()
    )
  })
})
