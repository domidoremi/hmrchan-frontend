import { afterEach, describe, expect, it, vi } from 'vitest'

describe('locale storage resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.doUnmock('../locales/ja.json')
    vi.resetModules()
  })

  it('can initialize when storage reads are denied', async () => {
    vi.resetModules()
    const getItem = vi.fn(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    vi.stubGlobal('localStorage', { getItem })
    await expect(import('../index')).resolves.toHaveProperty('default')
    expect(getItem).toHaveBeenCalledWith('locale')
  })

  it('applies a locale even when persistence fails', async () => {
    const { setLocale } = await import('../index')
    const setItem = vi.fn(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })
    vi.stubGlobal('localStorage', { setItem })
    document.documentElement.lang = 'ja'
    await expect(setLocale('en')).resolves.toBeUndefined()
    expect(document.documentElement.lang).toBe('en')
    expect(setItem).toHaveBeenCalledWith('locale', 'en')
  })

  it.each(['en', 'zh-CN'] as const)(
    'keeps the last selected locale %s when earlier locale data loads later',
    async (locale) => {
      vi.resetModules()
      const japanese = Promise.withResolvers<{ default: Record<string, unknown> }>()
      vi.doMock('../locales/ja.json', () => japanese.promise)
      const setItem = vi.fn()
      vi.stubGlobal('localStorage', { getItem: () => 'en', setItem })

      const { default: i18n, latestLocaleChange, setLocale } = await import('../index')
      const japaneseRequest = setLocale('ja')
      const first = latestLocaleChange.value
      const nextRequest = setLocale(locale)
      const latest = latestLocaleChange.value
      expect(latest).not.toBe(first)
      await nextRequest
      expect(document.documentElement.lang).toBe(locale)

      japanese.resolve({ default: {} })
      await japaneseRequest

      expect(latestLocaleChange.value).toBe(latest)
      expect(i18n.global.locale.value).toBe(locale)
      expect(document.documentElement.lang).toBe(locale)
      expect(document.documentElement.dataset['locale']).toBe(locale)
      expect(setItem).toHaveBeenCalledExactlyOnceWith('locale', locale)
    }
  )
})
