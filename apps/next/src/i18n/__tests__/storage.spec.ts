import { afterEach, describe, expect, it, vi } from 'vitest'

async function createPendingLocales() {
  vi.resetModules()
  const chinese = Promise.withResolvers<{ default: { localeRace: string } }>()
  const japanese = Promise.withResolvers<{ default: { localeRace: string } }>()
  const loadChinese = vi.fn(() => chinese.promise)
  const loadJapanese = vi.fn(() => japanese.promise)
  vi.doMock('../locales/zh-CN.json', loadChinese)
  vi.doMock('../locales/ja.json', loadJapanese)
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { getItem: () => 'en', setItem })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const runtime = await import('../index')
  return { ...runtime, chinese, japanese, loadJapanese, setItem }
}

describe('locale storage resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.doUnmock('../locales/zh-CN.json')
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

  it('keeps the latest selection when an earlier dictionary finishes last and caches that dictionary', async () => {
    const { default: i18n, setLocale, chinese, japanese, setItem } = await createPendingLocales()
    const earlier = setLocale('zh-CN')
    const latest = setLocale('ja')
    japanese.resolve({ default: { localeRace: 'Japanese' } })
    await latest
    chinese.resolve({ default: { localeRace: 'Chinese' } })
    await earlier

    expect(i18n.global.locale.value).toBe('ja')
    expect(document.documentElement.lang).toBe('ja')
    expect(document.documentElement.dataset['locale']).toBe('ja')
    expect(setItem.mock.calls).toEqual([['locale', 'ja']])
    expect(i18n.global.getLocaleMessage('zh-CN')).toMatchObject({ localeRace: 'Chinese' })

    const setMessages = vi.spyOn(i18n.global, 'setLocaleMessage')
    await setLocale('zh-CN')
    expect(i18n.global.locale.value).toBe('zh-CN')
    expect(setMessages).not.toHaveBeenCalled()
  })

  it('keeps the latest selection when an earlier dictionary fails last', async () => {
    const { default: i18n, setLocale, chinese, japanese, setItem } = await createPendingLocales()
    const earlier = setLocale('zh-CN')
    const latest = setLocale('ja')
    japanese.resolve({ default: { localeRace: 'Japanese' } })
    await latest
    chinese.reject(new Error('Earlier locale unavailable'))
    await earlier

    expect(i18n.global.locale.value).toBe('ja')
    expect(document.documentElement.lang).toBe('ja')
    expect(document.documentElement.dataset['locale']).toBe('ja')
    expect(setItem.mock.calls).toEqual([['locale', 'ja']])
  })

  it('keeps the latest failed selection on the English fallback when an earlier load succeeds', async () => {
    const {
      default: i18n,
      setLocale,
      chinese,
      japanese,
      loadJapanese,
      setItem,
    } = await createPendingLocales()
    const earlier = setLocale('zh-CN')
    const latest = setLocale('ja')
    await vi.waitFor(() => expect(loadJapanese).toHaveBeenCalledOnce())
    japanese.reject(new Error('Latest locale unavailable'))
    await latest
    chinese.resolve({ default: { localeRace: 'Chinese' } })
    await earlier

    expect(i18n.global.locale.value).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(document.documentElement.dataset['locale']).toBe('en')
    expect(document.documentElement.dataset['localeScript']).toBe('latin')
    expect(document.documentElement.hasAttribute('data-cjk')).toBe(false)
    expect(setItem.mock.calls).toEqual([['locale', 'en']])
  })

  it('lets reselecting the current locale supersede a pending selection', async () => {
    const { default: i18n, setLocale, chinese, setItem } = await createPendingLocales()
    const earlier = setLocale('zh-CN')
    await setLocale('en')
    chinese.resolve({ default: { localeRace: 'Chinese' } })
    await earlier

    expect(i18n.global.locale.value).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(document.documentElement.dataset['locale']).toBe('en')
    expect(setItem.mock.calls).toEqual([['locale', 'en']])
  })
})
