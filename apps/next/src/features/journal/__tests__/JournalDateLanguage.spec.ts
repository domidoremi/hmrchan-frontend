import { describe, expect, it } from 'vitest'
import { journalDateLabel } from '../localizedDate'

describe('generated Journal calendar dates', () => {
  it('keeps the Taipei calendar day at year and leap-day boundaries', () => {
    expect(journalDateLabel('2026-01-01', 'en')).toContain('January 1, 2026')
    expect(journalDateLabel('2024-02-29', 'en')).toContain('February 29, 2024')
    expect(journalDateLabel('2026-11-11', 'en')).toContain('November 11, 2026')
    expect(journalDateLabel('2026-11-11', 'en')).toContain('Wed')
    expect(journalDateLabel('2026-11-11', 'en', true)).toContain('Nov 11')
  })

  it.each([
    ['0001-01-01', 'January 1, 1', 'Jan 1'],
    ['0004-02-29', 'February 29, 4', 'Feb 29'],
    ['0099-12-31', 'December 31, 99', 'Dec 31'],
    ['9999-12-31', 'December 31, 9999', 'Dec 31'],
  ])('formats a valid four-digit calendar date: %s', (value, full, compact) => {
    expect(journalDateLabel(value, 'en')).toContain(full)
    expect(journalDateLabel(value, 'en', true)).toContain(compact)
  })

  it('formats the year-zero leap day using Intl year numbering', () => {
    const expected = new Intl.DateTimeFormat('en', {
      timeZone: 'Asia/Taipei',
      weekday: 'short',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(new Date('0000-02-29T04:00:00Z'))

    expect(journalDateLabel('0000-02-29', 'en')).toBe(expected)
    expect(journalDateLabel('0000-02-29', 'en', true)).toContain('Feb 29')
  })

  it.each([
    '0000-02-30',
    '0001-02-29',
    '0099-02-29',
    '0100-02-29',
    '0099-04-31',
    '2026-02-30',
    '2026-13-01',
    '2026-00-11',
    '作者原日期',
    '2026-11-11T23:30:00Z',
  ])('keeps an invalid or legacy date source unchanged: %s', (value) => {
    expect(journalDateLabel(value, 'en')).toBe(value)
  })

  it('uses locale-specific calendar labels and returns to the original locale consistently', () => {
    const value = '2026-11-11'
    const english = journalDateLabel(value, 'en')
    expect(journalDateLabel(value, 'ja')).toContain('2026年11月11日')
    expect(journalDateLabel(value, 'zh-CN')).toContain('2026年11月11日')
    expect(journalDateLabel(value, 'zh-TW')).toContain('2026年11月11日')
    expect(journalDateLabel(value, 'en')).toBe(english)
  })
})
