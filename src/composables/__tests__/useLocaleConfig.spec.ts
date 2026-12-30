import { effectScope, ref, type EffectScope, type Ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLocaleConfig } from '../useLocaleConfig'

const { useI18nMock } = vi.hoisted(() => ({ useI18nMock: vi.fn() }))

vi.mock('vue-i18n', () => ({ useI18n: useI18nMock }))

describe('useLocaleConfig formatting', () => {
  const scopes: EffectScope[] = []
  let locale: Ref<string>
  let previousAttributes: Array<[string, string]>

  function createConfig() {
    const scope = effectScope()
    scopes.push(scope)
    const config = scope.run(useLocaleConfig)
    if (!config) throw new Error('Locale configuration scope did not run')
    return config
  }

  beforeEach(() => {
    previousAttributes = Array.from(document.documentElement.attributes, ({ name, value }) => [
      name,
      value,
    ])
    locale = ref('en')
    useI18nMock.mockReturnValue({ locale })
  })

  afterEach(() => {
    scopes.splice(0).forEach((scope) => scope.stop())
    for (const attribute of Array.from(document.documentElement.attributes)) {
      document.documentElement.removeAttribute(attribute.name)
    }
    for (const [name, value] of previousAttributes) {
      document.documentElement.setAttribute(name, value)
    }
    vi.clearAllMocks()
  })

  it.each([
    ['zh-CN', 'zh-CN', false],
    ['zh-TW', 'zh-TW', false],
    ['ja', 'ja-JP', false],
    ['en', 'en-US', true],
    ['unsupported', 'en-US', true],
  ] as const)('preserves date and number presentation for %s', (language, bcp47, english) => {
    locale.value = language
    const config = createConfig()
    const input = '2026-12-20T12:30:00Z'
    const dateOptions: Intl.DateTimeFormatOptions = {
      year: 'numeric',
      month: english ? 'short' : '2-digit',
      day: english ? 'numeric' : '2-digit',
    }

    expect(config.formatDate(input)).toBe(
      new Intl.DateTimeFormat(bcp47, dateOptions).format(new Date(input))
    )
    expect(config.formatDateTime(input)).toBe(
      new Intl.DateTimeFormat(bcp47, {
        ...dateOptions,
        hour: english ? 'numeric' : '2-digit',
        minute: '2-digit',
        hour12: english,
      }).format(new Date(input))
    )
    expect(config.formatNumber(123456.7)).toBe(
      new Intl.NumberFormat(bcp47, { useGrouping: true }).format(123456.7)
    )
    expect(config.formatCompactNumber(123456)).toBe(
      new Intl.NumberFormat(bcp47, {
        notation: 'compact',
        maximumFractionDigits: 1,
      }).format(123456)
    )
  })

  it('updates existing formatters when the language changes', () => {
    const config = createConfig()
    const input = '2026-12-20T12:30:00Z'
    const englishDate = config.formatDate(input)
    const englishNumber = config.formatCompactNumber(123456)

    locale.value = 'ja'

    expect(config.formatDate(input)).toBe(
      new Intl.DateTimeFormat('ja-JP', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(input))
    )
    expect(config.formatCompactNumber(123456)).toBe(
      new Intl.NumberFormat('ja-JP', { notation: 'compact', maximumFractionDigits: 1 }).format(
        123456
      )
    )
    expect(config.formatDate(input)).not.toBe(englishDate)
    expect(config.formatCompactNumber(123456)).not.toBe(englishNumber)
  })
})
