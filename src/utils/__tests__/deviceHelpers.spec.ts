import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatRelativeTime } from '../deviceHelpers'

afterEach(() => {
  vi.useRealTimers()
})

describe('device date formatting', () => {
  it('interprets a server timestamp without a timezone as UTC', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-14T08:30:00Z'))

    expect(
      formatRelativeTime('2026-04-14T08:15:00', (key, params) => `${key}:${params?.['count']}`)
    ).toBe('devices.time.minutesAgo:15')
  })

  it('parses compact numeric timezone offsets', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-14T00:31:00Z'))

    expect(
      formatRelativeTime('2026-04-14T08:30:00+0800', (key, params) => `${key}:${params?.['count']}`)
    ).toBe('devices.time.minutesAgo:1')
  })
})
