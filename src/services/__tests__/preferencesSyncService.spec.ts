import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const preferencesMocks = vi.hoisted(() => ({
  get: vi.fn(),
  replace: vi.fn(),
  reset: vi.fn(),
  update: vi.fn(),
}))

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  preferencesService: preferencesMocks,
}))

let createPinia: (typeof import('pinia'))['createPinia']
let setActivePinia: (typeof import('pinia'))['setActivePinia']
let nextTick: (typeof import('vue'))['nextTick']
let useAuthStore: (typeof import('@/stores'))['useAuthStore']
let useSettingsStore: (typeof import('@/stores'))['useSettingsStore']
let transitionAuthSessionScope: (typeof import('../authSessionScope'))['transitionAuthSessionScope']
let usePreferencesSyncService: (typeof import('../preferencesSyncService'))['usePreferencesSyncService']

afterEach(() => vi.useRealTimers())

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}

describe('preferencesSyncService', () => {
  beforeEach(async () => {
    vi.resetModules()
    vi.clearAllMocks()

    const [pinia, vue, stores, authSession, preferencesSync] = await Promise.all([
      import('pinia'),
      import('vue'),
      import('@/stores'),
      import('../authSessionScope'),
      import('../preferencesSyncService'),
    ])

    createPinia = pinia.createPinia
    setActivePinia = pinia.setActivePinia
    nextTick = vue.nextTick
    useAuthStore = stores.useAuthStore
    useSettingsStore = stores.useSettingsStore
    transitionAuthSessionScope = authSession.transitionAuthSessionScope
    usePreferencesSyncService = preferencesSync.usePreferencesSyncService

    setActivePinia(createPinia())
    transitionAuthSessionScope(null)
  })

  it('does not apply a deferred response after the authenticated principal changes', async () => {
    const userAResponse = deferred<{ show_hero_section: boolean }>()
    const userBResponse = deferred<{ show_hero_section: boolean }>()
    preferencesMocks.get
      .mockReturnValueOnce(userAResponse.promise)
      .mockReturnValueOnce(userBResponse.promise)

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()

    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    usePreferencesSyncService()
    await nextTick()

    transitionAuthSessionScope('user-b')
    authStore.$patch({ user: { id: 'user-b' } as never })
    await nextTick()

    userBResponse.resolve({ show_hero_section: true })
    await Promise.resolve()
    await nextTick()
    expect(settingsStore.exportPreferences().show_hero_section).toBe(true)

    userAResponse.resolve({ show_hero_section: false })
    await Promise.resolve()
    await nextTick()
    expect(settingsStore.exportPreferences().show_hero_section).toBe(true)
  })

  it('preserves a setting changed back to its saved value while an update is pending', async () => {
    vi.useFakeTimers()
    preferencesMocks.get.mockResolvedValue({ show_hero_section: true })
    const staleUpdate = deferred<{ show_hero_section: boolean }>()
    preferencesMocks.update
      .mockReturnValueOnce(staleUpdate.promise)
      .mockResolvedValue({ show_hero_section: true })

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()
    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = usePreferencesSyncService()
    await vi.advanceTimersByTimeAsync(0)

    settingsStore.updateSetting('showHeroSection', false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledOnce()
    expect(preferencesMocks.update.mock.calls[0]?.[0]?.show_hero_section).toBe(false)

    settingsStore.updateSetting('showHeroSection', true)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledOnce()

    staleUpdate.resolve({ show_hero_section: false })
    await vi.advanceTimersByTimeAsync(0)
    expect(settingsStore.settings.showHeroSection).toBe(true)

    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledTimes(2)
    expect(preferencesMocks.update.mock.calls[1]?.[0]?.show_hero_section).toBe(true)
    expect(settingsStore.settings.showHeroSection).toBe(true)
    expect(sync.isSavingPreferences.value).toBe(false)
  })
})
