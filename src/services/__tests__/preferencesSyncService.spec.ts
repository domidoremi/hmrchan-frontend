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
let effectScope: (typeof import('vue'))['effectScope']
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
    effectScope = vue.effectScope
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

  it('keeps singleton sync observation active after its initial owner unmounts', async () => {
    preferencesMocks.get.mockResolvedValue({ show_hero_section: false })
    const authStore = useAuthStore()
    useSettingsStore()

    const ownerScope = effectScope()
    ownerScope.run(() => usePreferencesSyncService())
    ownerScope.stop()

    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    await nextTick()

    expect(preferencesMocks.get).toHaveBeenCalledOnce()
  })

  it('preserves a preference changed while the initial remote load is pending', async () => {
    vi.useFakeTimers()
    const initialLoad = deferred<{ show_hero_section: boolean }>()
    preferencesMocks.get.mockReturnValueOnce(initialLoad.promise)
    preferencesMocks.update.mockResolvedValue({ show_hero_section: false })

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()
    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = usePreferencesSyncService()
    await nextTick()

    expect(sync.isLoadingPreferences.value).toBe(true)
    settingsStore.updateSetting('showHeroSection', false)
    await nextTick()

    initialLoad.resolve({ show_hero_section: true })
    await vi.advanceTimersByTimeAsync(0)

    expect(settingsStore.settings.showHeroSection).toBe(false)
    expect(sync.hasLoadedPreferences.value).toBe(true)

    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledOnce()
    expect(preferencesMocks.update.mock.calls[0]?.[0]?.show_hero_section).toBe(false)
    expect(sync.isSavingPreferences.value).toBe(false)
  })

  it('restarts an initial load when the same principal establishes a new session', async () => {
    vi.useFakeTimers()
    const staleLoad = deferred<{ show_hero_section: boolean }>()
    const currentLoad = deferred<{ show_hero_section: boolean }>()
    preferencesMocks.get
      .mockReturnValueOnce(staleLoad.promise)
      .mockReturnValueOnce(currentLoad.promise)
    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()
    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = usePreferencesSyncService()
    await nextTick()
    const staleSignal = preferencesMocks.get.mock.calls[0]?.[0]?.signal

    transitionAuthSessionScope('user-a')
    expect(staleSignal?.aborted).toBe(true)
    expect(sync.isLoadingPreferences.value).toBe(false)
    await nextTick()
    expect(preferencesMocks.get).toHaveBeenCalledTimes(2)

    currentLoad.resolve({ show_hero_section: false })
    await vi.advanceTimersByTimeAsync(0)
    expect(sync.isLoadingPreferences.value).toBe(false)
    expect(sync.hasLoadedPreferences.value).toBe(true)
    expect(settingsStore.settings.showHeroSection).toBe(false)

    staleLoad.resolve({ show_hero_section: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(settingsStore.settings.showHeroSection).toBe(false)
    expect(sync.isLoadingPreferences.value).toBe(false)
  })

  it('restarts a forced load when the same principal establishes a new session', async () => {
    vi.useFakeTimers()
    preferencesMocks.get.mockResolvedValue({ show_hero_section: true })
    const staleLoad = deferred<{ show_hero_section: boolean }>()
    const currentLoad = deferred<{ show_hero_section: boolean }>()
    preferencesMocks.get
      .mockResolvedValueOnce({ show_hero_section: true })
      .mockReturnValueOnce(staleLoad.promise)
      .mockReturnValueOnce(currentLoad.promise)

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()
    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = usePreferencesSyncService()
    await vi.advanceTimersByTimeAsync(0)
    expect(sync.hasLoadedPreferences.value).toBe(true)

    const loading = sync.loadPreferences({ force: true })
    await nextTick()
    const staleSignal = preferencesMocks.get.mock.calls[1]?.[0]?.signal

    transitionAuthSessionScope('user-a')
    expect(staleSignal?.aborted).toBe(true)
    expect(sync.isLoadingPreferences.value).toBe(false)
    await nextTick()
    expect(preferencesMocks.get).toHaveBeenCalledTimes(3)

    currentLoad.resolve({ show_hero_section: false })
    await vi.advanceTimersByTimeAsync(0)
    staleLoad.resolve({ show_hero_section: true })
    await vi.advanceTimersByTimeAsync(0)
    await loading
    expect(sync.isLoadingPreferences.value).toBe(false)
    expect(settingsStore.settings.showHeroSection).toBe(false)
  })

  it('retries an interrupted save after the same principal establishes a new session', async () => {
    vi.useFakeTimers()
    preferencesMocks.get.mockResolvedValue({ show_hero_section: true })
    const staleUpdate = deferred<{ show_hero_section: boolean }>()
    preferencesMocks.update
      .mockReturnValueOnce(staleUpdate.promise)
      .mockResolvedValue({ show_hero_section: false })
    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()
    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = usePreferencesSyncService()
    await vi.advanceTimersByTimeAsync(0)
    settingsStore.updateSetting('showHeroSection', false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    const staleSignal = preferencesMocks.update.mock.calls[0]?.[1]?.signal

    transitionAuthSessionScope('user-a')
    expect(staleSignal?.aborted).toBe(true)
    expect(sync.isSavingPreferences.value).toBe(false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledTimes(2)
    expect(preferencesMocks.update.mock.calls[1]?.[0]?.show_hero_section).toBe(false)
    expect(sync.isSavingPreferences.value).toBe(false)

    staleUpdate.resolve({ show_hero_section: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(settingsStore.settings.showHeroSection).toBe(false)
    expect(sync.isSavingPreferences.value).toBe(false)
  })

  it('preserves a preference reverted to its local value while loading', async () => {
    vi.useFakeTimers()
    const initialLoad = deferred<{ show_hero_section: boolean }>()
    preferencesMocks.get.mockReturnValueOnce(initialLoad.promise)
    preferencesMocks.update.mockResolvedValue({ show_hero_section: true })

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()
    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = usePreferencesSyncService()
    await nextTick()

    settingsStore.updateSetting('showHeroSection', false)
    await nextTick()
    settingsStore.updateSetting('showHeroSection', true)
    await nextTick()

    initialLoad.resolve({ show_hero_section: false })
    await vi.advanceTimersByTimeAsync(0)

    expect(settingsStore.settings.showHeroSection).toBe(true)
    expect(sync.hasLoadedPreferences.value).toBe(true)

    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledOnce()
    expect(preferencesMocks.update.mock.calls[0]?.[0]?.show_hero_section).toBe(true)
    expect(sync.isSavingPreferences.value).toBe(false)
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

  it('aborts a pending update when reset supersedes it and ignores its late response', async () => {
    vi.useFakeTimers()
    preferencesMocks.get.mockResolvedValue({ show_hero_section: true })
    const staleUpdate = deferred<{ show_hero_section: boolean }>()
    preferencesMocks.update.mockReturnValueOnce(staleUpdate.promise)
    preferencesMocks.reset.mockResolvedValue(undefined)

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()
    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = usePreferencesSyncService()
    await vi.advanceTimersByTimeAsync(0)

    settingsStore.updateSetting('showHeroSection', false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    const updateSignal = preferencesMocks.update.mock.calls[0]?.[1]?.signal
    expect(updateSignal?.aborted).toBe(false)
    expect(sync.isSavingPreferences.value).toBe(true)

    await sync.resetPreferences()
    expect(preferencesMocks.reset).toHaveBeenCalledOnce()
    expect(updateSignal?.aborted).toBe(true)
    expect(settingsStore.settings.showHeroSection).toBe(true)
    expect(sync.isSavingPreferences.value).toBe(false)

    staleUpdate.resolve({ show_hero_section: false })
    await vi.advanceTimersByTimeAsync(0)

    expect(settingsStore.settings.showHeroSection).toBe(true)
    expect(preferencesMocks.update).toHaveBeenCalledOnce()
    expect(sync.isSavingPreferences.value).toBe(false)
  })

  it('clears loading when reset supersedes a forced load', async () => {
    vi.useFakeTimers()
    preferencesMocks.get.mockResolvedValue({ show_hero_section: true })
    preferencesMocks.reset.mockResolvedValue(undefined)

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()
    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = usePreferencesSyncService()
    await vi.advanceTimersByTimeAsync(0)

    const staleLoad = deferred<{ show_hero_section: boolean }>()
    preferencesMocks.get.mockReturnValueOnce(staleLoad.promise)
    const loading = sync.loadPreferences({ force: true })
    const loadSignal = preferencesMocks.get.mock.calls[1]?.[0]?.signal
    expect(sync.isLoadingPreferences.value).toBe(true)

    await sync.resetPreferences()

    expect(loadSignal?.aborted).toBe(true)
    expect(sync.isLoadingPreferences.value).toBe(false)
    expect(sync.isSavingPreferences.value).toBe(false)

    staleLoad.resolve({ show_hero_section: false })
    await loading

    expect(settingsStore.settings.showHeroSection).toBe(true)
    expect(sync.isLoadingPreferences.value).toBe(false)
    expect(sync.isSavingPreferences.value).toBe(false)
  })

  it('waits for a replacement before pushing newer local preferences', async () => {
    vi.useFakeTimers()
    preferencesMocks.get.mockResolvedValue({ show_hero_section: true })
    const replacement = deferred<{ show_hero_section: boolean }>()
    preferencesMocks.replace.mockReturnValueOnce(replacement.promise)
    preferencesMocks.update.mockResolvedValue({ show_hero_section: false })

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()
    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = usePreferencesSyncService()
    await vi.advanceTimersByTimeAsync(0)

    const replacing = sync.replacePreferences()
    const replaceSignal = preferencesMocks.replace.mock.calls[0]?.[1]?.signal
    settingsStore.updateSetting('showHeroSection', false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)

    expect(preferencesMocks.update).not.toHaveBeenCalled()
    expect(replaceSignal?.aborted).toBe(false)
    expect(sync.isSavingPreferences.value).toBe(true)

    replacement.resolve({ show_hero_section: true })
    await replacing
    expect(settingsStore.settings.showHeroSection).toBe(false)

    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledOnce()
    expect(preferencesMocks.update.mock.calls[0]?.[0]?.show_hero_section).toBe(false)
    expect(settingsStore.settings.showHeroSection).toBe(false)
    expect(sync.isSavingPreferences.value).toBe(false)
  })

  it('waits for reset and then saves preferences changed while resetting', async () => {
    vi.useFakeTimers()
    preferencesMocks.get.mockResolvedValue({
      show_hero_section: false,
      enable_animations: true,
    })
    const resetting = deferred<void>()
    preferencesMocks.reset.mockReturnValueOnce(resetting.promise)
    preferencesMocks.update.mockImplementation(async (preferences) => preferences)

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()
    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = usePreferencesSyncService()
    await vi.advanceTimersByTimeAsync(0)

    const reset = sync.resetPreferences()
    const resetSignal = preferencesMocks.reset.mock.calls[0]?.[0]?.signal
    settingsStore.updateSetting('enableAnimations', false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)

    expect(preferencesMocks.update).not.toHaveBeenCalled()
    expect(resetSignal?.aborted).toBe(false)
    expect(sync.isSavingPreferences.value).toBe(true)

    resetting.resolve()
    await reset
    expect(settingsStore.settings.showHeroSection).toBe(true)
    expect(settingsStore.settings.enableAnimations).toBe(false)

    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledOnce()
    expect(preferencesMocks.update.mock.calls[0]?.[0]).toMatchObject({
      show_hero_section: true,
      enable_animations: false,
    })
    expect(sync.isSavingPreferences.value).toBe(false)
  })

  it('preserves a new analytics opt-in and its consent when reset completes', async () => {
    vi.useFakeTimers()
    preferencesMocks.get.mockResolvedValue({
      cookie_consent: true,
      analytics_enabled: false,
    })
    const resetting = deferred<void>()
    preferencesMocks.reset.mockReturnValueOnce(resetting.promise)
    preferencesMocks.update.mockImplementation(async (preferences) => preferences)

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()
    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = usePreferencesSyncService()
    await vi.advanceTimersByTimeAsync(0)

    const reset = sync.resetPreferences()
    settingsStore.setAnalyticsEnabled(true)
    await nextTick()
    resetting.resolve()
    await reset

    expect(settingsStore.settings.analyticsEnabled).toBe(true)
    expect(settingsStore.settings.cookieConsent).toBe(true)

    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledOnce()
    expect(preferencesMocks.update.mock.calls[0]?.[0]).toMatchObject({
      cookie_consent: true,
      analytics_enabled: true,
    })
    expect(sync.isSavingPreferences.value).toBe(false)
  })
})
