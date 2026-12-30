// @vitest-environment node

import { describe, expect, it } from 'vitest'
import {
  formatDiscussionCategory,
  formatDuration,
  formatIsoDate,
  formatIsoDateTime,
  formatMetric,
  formatPlatform,
  formatScheduleCategory,
  normalizeText,
} from '../detailDocumentFormatting'

describe('detail document formatting', () => {
  it.each([
    ['\t A\n B \u00a0', 'A B'],
    [null, ''],
    [123, ''],
    [{ title: 'A' }, ''],
  ] as const)('normalizes text %j without coercing other values', (input, expected) => {
    expect(normalizeText(input)).toBe(expected)
  })

  it.each([
    [' TWITTER ', 'X'],
    ['Custom BRAND', 'Custom BRAND'],
    ['\t ', 'Public post'],
  ])('formats platform %j', (input, expected) => {
    expect(formatPlatform(input)).toBe(expected)
  })

  it.each([
    ['VIP ROOM', 'Vip room'],
    ['\t ', 'Discussion'],
  ])('formats discussion category %j', (input, expected) => {
    expect(formatDiscussionCategory(input)).toBe(expected)
  })

  it.each([
    [' BiRTH ', 'Birthday'],
    ['VIP LIVE', 'Vip live'],
    ['\t ', 'Event'],
  ])('formats schedule category %j', (input, expected) => {
    expect(formatScheduleCategory(input)).toBe(expected)
  })

  it.each([
    [null, null],
    [-1, null],
    [0, '0'],
    [999, '999'],
    [1000, '1K'],
    [999999, '1000K'],
    [1000000, '1M'],
    [1250000, '1.3M'],
  ] as const)('formats metric %j across display thresholds', (input, expected) => {
    expect(formatMetric(input)).toBe(expected)
  })

  it.each([
    [null, null, null],
    [undefined, null, null],
    ['\t ', null, null],
    ['not-a-date', null, null],
    ['2026-03-14T00:30:56.999+09:00', '2026-03-13', '2026-03-13 15:30 UTC'],
  ] as const)('formats date %j in UTC without seconds', (input, expectedDate, expectedTime) => {
    expect(formatIsoDate(input)).toBe(expectedDate)
    expect(formatIsoDateTime(input)).toBe(expectedTime)
  })

  it.each([
    [null, null],
    [0, null],
    [-1, null],
    [0.49, '0s'],
    [0.5, '1s'],
    [59.9, '59s'],
    [60, '1m'],
    [3599, '59m 59s'],
    [3600, '1h'],
    [3661, '1h 1m'],
  ] as const)('formats duration %j across unit boundaries', (input, expected) => {
    expect(formatDuration(input)).toBe(expected)
  })
})
