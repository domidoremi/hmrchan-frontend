import { afterEach, describe, expect, it, vi } from 'vitest'

function deferJapaneseLocale() {
  const load = Promise.withResolvers<typeof import('../locales/ja.json')>()
  const started = Promise.withResolvers<void>()
  vi.doMock('../locales/ja.json', () => {
    started.resolve()
    return load.promise
  })
  return { ...load, started: started.promise }
}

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

  it.each([
    { selected: 'zh-TW', rejects: false },
    { selected: 'zh-TW', rejects: true },
    { selected: 'en', rejects: false },
  ] as const)(
    'keeps the latest $selected choice after an older load (rejects: $rejects)',
    async ({ selected, rejects }) => {
      vi.resetModules()
      const load = deferJapaneseLocale()
      const setItem = vi.fn()
      vi.stubGlobal('localStorage', { getItem: () => 'en', setItem })
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { default: i18n, setLocale } = await import('../index')
      const older = setLocale('ja')
      await load.started
      await setLocale(selected)
      expect(i18n.global.locale.value).toBe(selected)

      if (rejects) load.reject(new Error('Earlier locale unavailable'))
      else
        load.resolve(
          await vi.importActual<typeof import('../locales/ja.json')>('../locales/ja.json')
        )
      await older

      expect(i18n.global.locale.value).toBe(selected)
      expect(document.documentElement.lang).toBe(selected)
      expect(document.documentElement.dataset['locale']).toBe(selected)
      expect(document.documentElement.hasAttribute('data-cjk')).toBe(selected !== 'en')
      expect(setItem).toHaveBeenCalledExactlyOnceWith('locale', selected)
    }
  )

  it('falls back to English when the latest locale load fails', async () => {
    vi.resetModules()
    const load = deferJapaneseLocale()
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => 'en', setItem })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { default: i18n, setLocale } = await import('../index')
    await setLocale('zh-TW')
    const latest = setLocale('ja')
    await load.started
    load.reject(new Error('Latest locale unavailable'))
    await expect(latest).resolves.toBeUndefined()

    expect(i18n.global.locale.value).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(document.documentElement.hasAttribute('data-cjk')).toBe(false)
    expect(setItem).toHaveBeenLastCalledWith('locale', 'en')
  })
})
