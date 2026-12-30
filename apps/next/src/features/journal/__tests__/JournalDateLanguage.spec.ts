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

  it('formats accepted early years without adding 1900 years', () => {
    expect(journalDateLabel('0099-12-01', 'en')).toContain('December 1, 99')
    expect(journalDateLabel('0099-12-01', 'en')).toContain('Tue')
    expect(journalDateLabel('0000-02-29', 'en')).toContain('February 29')
    expect(journalDateLabel('0000-02-29', 'en', true)).toBe('Feb 29')
  })

  it.each([
    { locale: 'en', yearZero: 'February 29, 1 BC', yearOne: 'January 1, 1' },
    { locale: 'zh-CN', yearZero: '公元前1年2月29日', yearOne: '1年1月1日' },
    { locale: 'ja', yearZero: '紀元前1年2月29日', yearOne: '1年1月1日' },
  ])('distinguishes year zero from year one in $locale labels', ({ locale, yearZero, yearOne }) => {
    const regular = journalDateLabel('0001-01-01', locale)
    expect(regular).toContain(yearOne)
    const ancient = journalDateLabel('0000-02-29', locale)
    expect(ancient).toContain(yearZero)
    expect(journalDateLabel('0001-01-01', locale)).toBe(regular)
    expect(journalDateLabel('0000-02-29', locale)).toBe(ancient)
  })

  it.each([
    '2026-02-30',
    '2026-13-01',
    '2026-00-11',
    '0001-02-29',
    '0000-02-30',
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
