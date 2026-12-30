import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { effectScope, nextTick, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type UserPreferences } from '@/api'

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

vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))

async function loadRuntime() {
  const [stores, sessionScope, syncService] = await Promise.all([
    import('@/stores'),
    import('../authSessionScope'),
    import('../preferencesSyncService'),
  ])
  return {
    useAuthStore: stores.useAuthStore,
    useSettingsStore: stores.useSettingsStore,
    transitionAuthSessionScope: sessionScope.transitionAuthSessionScope,
    usePreferencesSyncService: syncService.usePreferencesSyncService,
  }
}

describe('preferencesSyncService', () => {
  let runtime: Awaited<ReturnType<typeof loadRuntime>>
  let scope: EffectScope
  let pinia: Pinia

  beforeEach(async () => {
    vi.resetModules()
    vi.resetAllMocks()
    pinia = createPinia()
    setActivePinia(pinia)
    scope = effectScope()
    runtime = await loadRuntime()
    runtime.transitionAuthSessionScope(null)
    vi.useFakeTimers()
  })

  afterEach(() => {
    scope.stop()
    runtime.transitionAuthSessionScope(null)
    disposePinia(pinia)
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it.each([
    { undoBeforeFailure: true, status: 408, applied: true },
    { undoBeforeFailure: false, status: 503, applied: true },
    { undoBeforeFailure: true, status: 422, applied: false },
  ])('reconciles an undo with a failed save receipt (%j)', async (scenario) => {
    let cloudShowHero = true
    const pending = Promise.withResolvers<UserPreferences>()
    preferencesMocks.get.mockResolvedValueOnce({ show_hero_section: true })
    preferencesMocks.update
      .mockImplementationOnce((payload: UserPreferences) => {
        if (scenario.applied) cloudShowHero = payload.show_hero_section === true
        return pending.promise
      })
      .mockImplementationOnce(async (payload: UserPreferences) => {
        cloudShowHero = payload.show_hero_section === true
        return payload
      })
    runtime.transitionAuthSessionScope('user-a')
    runtime.useAuthStore().$patch({ user: { id: 'user-a' } as never })
    const settings = runtime.useSettingsStore()
    scope.run(runtime.usePreferencesSyncService)
    await vi.advanceTimersByTimeAsync(0)
    settings.updateSetting('showHeroSection', false)
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledOnce()
    if (scenario.undoBeforeFailure) settings.updateSetting('showHeroSection', true)
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledOnce()
    pending.reject(new ApiError('save failed', scenario.status))
    await vi.advanceTimersByTimeAsync(1000)
    expect(preferencesMocks.update).toHaveBeenCalledTimes(
      scenario.undoBeforeFailure && scenario.applied ? 2 : 1
    )
    if (!scenario.undoBeforeFailure) settings.updateSetting('showHeroSection', true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(cloudShowHero).toBe(true)
    expect(preferencesMocks.update).toHaveBeenCalledTimes(scenario.applied ? 2 : 1)
  })

  async function loadPreferences() {
    const authStore = runtime.useAuthStore()
    const settingsStore = runtime.useSettingsStore()
    runtime.transitionAuthSessionScope('user-a')
    authStore.user = {
      id: 'user-a',
      username: 'reader',
      email: 'reader@example.com',
      created_at: '2026-12-01T00:00:00Z',
    }
    preferencesMocks.get.mockResolvedValue({ posts_per_page: 20 })
    const sync = scope.run(runtime.usePreferencesSyncService)
    if (!sync) throw new Error('Expected a preferences sync instance')
    await flushPromises()
    expect(sync.hasLoadedPreferences.value).toBe(true)
    return { settingsStore, sync }
  }

  it.each([40, 20])(
    'preserves the final local page size %i while the initial preferences load is pending',
    async (pageSize) => {
      const response = Promise.withResolvers<UserPreferences>()
      preferencesMocks.get.mockReturnValueOnce(response.promise)
      preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = scope.run(runtime.usePreferencesSyncService)
      if (!sync) throw new Error('Expected a preferences sync instance')
      expect(sync.isLoadingPreferences.value).toBe(true)

      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      settingsStore.updateSetting('postsPerPage', pageSize)
      await vi.advanceTimersByTimeAsync(600)
      expect(preferencesMocks.update).not.toHaveBeenCalled()

      response.resolve({ posts_per_page: 60, enable_animations: false })
      await flushPromises()
      expect(settingsStore.settings.postsPerPage).toBe(pageSize)
      expect(settingsStore.settings.enableAnimations).toBe(false)
      expect(sync.isLoadingPreferences.value).toBe(false)
      expect(sync.hasLoadedPreferences.value).toBe(true)

      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
      expect(preferencesMocks.update).toHaveBeenCalledWith(
        expect.objectContaining({ posts_per_page: pageSize, enable_animations: false }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
    }
  )

  it.each(['initial', 'forced'] as const)(
    'keeps a local consent withdrawal during %s loading and saves it once',
    async (mode) => {
      const { useAuthStore, useSettingsStore, usePreferencesSyncService } = runtime
      const settingsStore = useSettingsStore()
      settingsStore.setAnalyticsEnabled(true)
      settingsStore.setPerformanceCookiesEnabled(true)
      const response = Promise.withResolvers<UserPreferences>()
      let sync: ReturnType<typeof usePreferencesSyncService> | undefined
      let reloading: Promise<void> | undefined
      if (mode === 'initial') {
        runtime.transitionAuthSessionScope('user-a')
        useAuthStore().$patch({ user: { id: 'user-a' } as never })
        preferencesMocks.get.mockReturnValueOnce(response.promise)
        sync = scope.run(usePreferencesSyncService)
      } else {
        sync = (await loadPreferences()).sync
        preferencesMocks.get.mockReturnValueOnce(response.promise)
        reloading = sync.loadPreferences({ force: true })
      }
      if (!sync) throw new Error('Expected a preferences sync instance')
      preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
      expect(sync.isLoadingPreferences.value).toBe(true)

      settingsStore.setCookieConsent(false)
      await nextTick()
      await sync.pushPreferences()
      // Do not send a local snapshot before it can include the remote fields.
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).not.toHaveBeenCalled()
      const consentChanges = vi.fn()
      const stop = settingsStore.$subscribe(
        (_, state) => consentChanges(state.settings.cookieConsent),
        { flush: 'sync' }
      )
      response.resolve({
        cookie_consent: true,
        analytics_enabled: true,
        performance_cookies_enabled: true,
        functional_cookies_enabled: false,
        posts_per_page: 40,
      })
      await reloading
      await flushPromises()
      stop()

      const expected = {
        cookie_consent: false,
        analytics_enabled: false,
        performance_cookies_enabled: false,
        functional_cookies_enabled: false,
        posts_per_page: 40,
      }
      expect(sync.hasLoadedPreferences.value).toBe(true)
      expect(settingsStore.exportPreferences()).toMatchObject(expected)
      expect(consentChanges).not.toHaveBeenCalledWith(true)
      await vi.advanceTimersByTimeAsync(499)
      expect(preferencesMocks.update).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(501)
      expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining(expected),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
    }
  )

  it('does not save a local edit that matches the normalized remote value', async () => {
    const { settingsStore, sync } = await loadPreferences()
    const response = Promise.withResolvers<UserPreferences>()
    preferencesMocks.get.mockReturnValueOnce(response.promise)
    const reloading = sync.loadPreferences({ force: true })

    settingsStore.updateSetting('postsPerPage', 40)
    response.resolve({ posts_per_page: 39.8, enable_animations: false })
    await reloading

    expect(settingsStore.settings.postsPerPage).toBe(40)
    expect(settingsStore.settings.enableAnimations).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
  })

  it.each([40, 20])(
    'keeps in-flight page size %i when a newer load supersedes the first for the same session',
    async (pageSize) => {
      const { settingsStore, sync } = await loadPreferences()
      const first = Promise.withResolvers<UserPreferences>()
      const second = Promise.withResolvers<UserPreferences>()
      preferencesMocks.get.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
      const firstLoad = sync.loadPreferences({ force: true })
      settingsStore.updateSetting('postsPerPage', 40)
      settingsStore.updateSetting('postsPerPage', pageSize)
      const secondLoad = sync.loadPreferences({ force: true })

      second.resolve({ posts_per_page: 50, show_hero_section: false })
      await secondLoad
      first.resolve({ posts_per_page: 70, show_hero_section: true })
      await firstLoad

      expect(settingsStore.exportPreferences()).toMatchObject({
        posts_per_page: pageSize,
        show_hero_section: false,
      })
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ posts_per_page: pageSize, show_hero_section: false }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
    }
  )

  it('resumes the queued save after a forced load fails without retrying the load', async () => {
    const { settingsStore, sync } = await loadPreferences()
    const response = Promise.withResolvers<UserPreferences>()
    preferencesMocks.get.mockReturnValueOnce(response.promise)
    preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
    const reloading = sync.loadPreferences({ force: true, silent: true })

    settingsStore.updateSetting('postsPerPage', 40)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
    response.reject(new Error('Temporary load failure'))
    await reloading

    expect(settingsStore.settings.postsPerPage).toBe(40)
    expect(sync.hasLoadedPreferences.value).toBe(true)
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ posts_per_page: 40 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(preferencesMocks.get).toHaveBeenCalledTimes(2)
  })

  it.each([401, 403])('does not send a queued save after a rejected read (%s)', async (status) => {
    const { settingsStore, sync } = await loadPreferences()
    const response = Promise.withResolvers<UserPreferences>()
    preferencesMocks.get.mockReturnValueOnce(response.promise)
    const reloading = sync.loadPreferences({ force: true })

    response.reject(new ApiError('Preferences not accessible', status))
    settingsStore.updateSetting('postsPerPage', 40)
    await reloading
    await vi.advanceTimersByTimeAsync(1000)

    expect(settingsStore.settings.postsPerPage).toBe(40)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
  })

  it('does not write after a failed first read even with local edits', async () => {
    const { useAuthStore, useSettingsStore, usePreferencesSyncService } = runtime
    const settingsStore = useSettingsStore()
    const response = Promise.withResolvers<UserPreferences>()
    preferencesMocks.get.mockReturnValueOnce(response.promise)
    runtime.transitionAuthSessionScope('user-a')
    useAuthStore().$patch({ user: { id: 'user-a' } as never })
    const sync = scope.run(usePreferencesSyncService)
    if (!sync) throw new Error('Expected a preferences sync instance')

    settingsStore.updateSetting('postsPerPage', 40)
    response.reject(new Error('Temporary load failure'))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1000)

    expect(settingsStore.settings.postsPerPage).toBe(40)
    expect(sync.hasLoadedPreferences.value).toBe(false)
    await expect(sync.replacePreferences()).resolves.toBe(false)
    await expect(sync.resetPreferences()).resolves.toBe(false)
    expect(preferencesMocks.reset).not.toHaveBeenCalled()
    expect(preferencesMocks.replace).not.toHaveBeenCalled()
    expect(preferencesMocks.update).not.toHaveBeenCalled()
    expect(preferencesMocks.get).toHaveBeenCalledTimes(1)
  })

  it('keeps local edits across failed initial reads and syncs only after a successful retry', async () => {
    const settingsStore = runtime.useSettingsStore()
    settingsStore.setAnalyticsEnabled(true)
    const initial = Promise.withResolvers<UserPreferences>()
    preferencesMocks.get
      .mockReturnValueOnce(initial.promise)
      .mockRejectedValueOnce(new Error('Still offline'))
      .mockResolvedValueOnce({
        cookie_consent: true,
        analytics_enabled: true,
        posts_per_page: 50,
        show_hero_section: false,
      })
    preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
    runtime.transitionAuthSessionScope('user-a')
    runtime.useAuthStore().$patch({ user: { id: 'user-a' } as never })
    const sync = scope.run(runtime.usePreferencesSyncService)
    if (!sync) throw new Error('Expected a preferences sync instance')

    settingsStore.setCookieConsent(false)
    initial.reject(new Error('Offline'))
    await flushPromises()
    settingsStore.updateSetting('postsPerPage', 30)
    await sync.loadPreferences({ silent: true })
    await vi.advanceTimersByTimeAsync(1000)
    expect(sync.hasLoadedPreferences.value).toBe(false)
    expect(preferencesMocks.update).not.toHaveBeenCalled()

    await sync.loadPreferences({ silent: true })
    const expected = {
      cookie_consent: false,
      analytics_enabled: false,
      posts_per_page: 30,
      show_hero_section: false,
    }
    expect(sync.hasLoadedPreferences.value).toBe(true)
    expect(settingsStore.exportPreferences()).toMatchObject(expected)
    await vi.advanceTimersByTimeAsync(1000)
    expect(preferencesMocks.get).toHaveBeenCalledTimes(3)
    expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(expected),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(preferencesMocks.reset).not.toHaveBeenCalled()
    expect(preferencesMocks.replace).not.toHaveBeenCalled()
  })

  it('clears loaded status when a different account cannot load preferences', async () => {
    const { settingsStore, sync } = await loadPreferences()
    settingsStore.updateSetting('postsPerPage', 30)
    await nextTick()
    const response = Promise.withResolvers<UserPreferences>()
    preferencesMocks.get.mockReturnValueOnce(response.promise)
    runtime.transitionAuthSessionScope('user-b')
    runtime.useAuthStore().$patch({ user: { id: 'user-b' } as never })
    await nextTick()
    expect(sync.isLoadingPreferences.value).toBe(true)
    expect(sync.hasLoadedPreferences.value).toBe(false)
    response.reject(new Error('Offline'))
    await flushPromises()
    expect(sync.hasLoadedPreferences.value).toBe(false)
    await expect(sync.resetPreferences()).resolves.toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(preferencesMocks.reset).not.toHaveBeenCalled()
    expect(preferencesMocks.update).not.toHaveBeenCalled()

    preferencesMocks.get.mockResolvedValueOnce({ posts_per_page: 50 })
    await sync.loadPreferences({ silent: true })
    expect(settingsStore.settings.postsPerPage).toBe(50)
    expect(sync.hasLoadedPreferences.value).toBe(true)
  })

  it('does not carry pending first-read edits across sessions for the same account', async () => {
    preferencesMocks.get
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ posts_per_page: 50 })
    runtime.transitionAuthSessionScope('user-a')
    runtime.useAuthStore().$patch({ user: { id: 'user-a' } as never })
    const sync = scope.run(runtime.usePreferencesSyncService)
    if (!sync) throw new Error('Expected a preferences sync instance')
    await flushPromises()
    const settingsStore = runtime.useSettingsStore()
    settingsStore.updateSetting('postsPerPage', 30)
    runtime.transitionAuthSessionScope('user-a')
    await sync.loadPreferences({ silent: true })
    expect(settingsStore.settings.postsPerPage).toBe(50)
    await vi.advanceTimersByTimeAsync(1000)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
  })

  it.each([
    { session: 'signed-in', authenticated: true },
    { session: 'signed-out', authenticated: false },
  ])('resets only synced preferences while $session', async ({ authenticated }) => {
    const sync = authenticated
      ? (await loadPreferences()).sync
      : scope.run(runtime.usePreferencesSyncService)
    if (!sync) throw new Error('Expected a preferences sync instance')
    const settingsStore = runtime.useSettingsStore()
    preferencesMocks.reset.mockResolvedValueOnce(undefined)
    settingsStore.updateSetting('postsPerPage', 40)
    settingsStore.setAppearancePreset('carbon-index')
    settingsStore.setAppUpdateStrategy('prompt-only')

    await expect(sync.resetPreferences()).resolves.toBe(true)
    await vi.advanceTimersByTimeAsync(1000)

    expect(settingsStore.settings).toMatchObject({
      postsPerPage: 20,
      appearancePreset: 'carbon-index',
      appUpdateStrategy: 'prompt-only',
    })
    expect(preferencesMocks.reset).toHaveBeenCalledTimes(authenticated ? 1 : 0)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
  })

  it.each(['replacePreferences', 'resetPreferences'] as const)(
    'lets an explicit %s supersede a forced load',
    async (method) => {
      const { settingsStore, sync } = await loadPreferences()
      const response = Promise.withResolvers<UserPreferences>()
      preferencesMocks.get.mockReturnValueOnce(response.promise)
      preferencesMocks.replace.mockImplementation(async (payload: UserPreferences) => payload)
      preferencesMocks.reset.mockResolvedValueOnce(undefined)
      const reloading = sync.loadPreferences({ force: true })
      settingsStore.updateSetting('postsPerPage', 40)

      await expect(sync[method]()).resolves.toBe(true)
      response.resolve({ posts_per_page: 70 })
      await reloading
      await vi.advanceTimersByTimeAsync(1000)

      expect(settingsStore.settings.postsPerPage).toBe(method === 'replacePreferences' ? 40 : 20)
      expect(
        preferencesMocks[method === 'replacePreferences' ? 'replace' : 'reset']
      ).toHaveBeenCalledTimes(1)
      expect(preferencesMocks.update).not.toHaveBeenCalled()
    }
  )

  it('loads untouched remote preferences without writing them back', async () => {
    const { settingsStore, sync } = await loadPreferences()
    expect(settingsStore.settings.postsPerPage).toBe(20)
    expect(sync.isLoadingPreferences.value).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
  })

  it('does not apply a deferred response after the authenticated principal changes', async () => {
    const {
      useAuthStore,
      useSettingsStore,
      transitionAuthSessionScope,
      usePreferencesSyncService,
    } = runtime
    const userAResponse = Promise.withResolvers<{ show_hero_section: boolean }>()
    const userBResponse = Promise.withResolvers<{ show_hero_section: boolean }>()
    preferencesMocks.get
      .mockReturnValueOnce(userAResponse.promise)
      .mockReturnValueOnce(userBResponse.promise)

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()

    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    scope.run(usePreferencesSyncService)
    await nextTick()

    settingsStore.toggleSetting('showHeroSection')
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
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
  })

  it.each(['pushPreferences', 'replacePreferences'] as const)(
    'preserves later edits while %s is pending and sends them on the next save',
    async (method) => {
      const { settingsStore, sync } = await loadPreferences()
      const response = Promise.withResolvers<UserPreferences>()
      const request =
        method === 'pushPreferences' ? preferencesMocks.update : preferencesMocks.replace
      preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
      request.mockReturnValueOnce(response.promise)

      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      const saving = sync[method]()
      expect(sync.isSavingPreferences.value).toBe(true)
      settingsStore.updateSetting('postsPerPage', 60)
      await nextTick()

      response.resolve({ posts_per_page: 40 })
      await saving
      await nextTick()
      expect(settingsStore.settings.postsPerPage).toBe(60)
      expect(sync.isSavingPreferences.value).toBe(false)

      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ posts_per_page: 60 }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(settingsStore.settings.postsPerPage).toBe(60)
    }
  )

  it.each(['pushPreferences', 'replacePreferences'] as const)(
    'resaves edits reverted during %s even if their earlier debounce already ran',
    async (method) => {
      const { settingsStore, sync } = await loadPreferences()
      const response = Promise.withResolvers<UserPreferences>()
      const request =
        method === 'pushPreferences' ? preferencesMocks.update : preferencesMocks.replace
      preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
      request.mockReturnValueOnce(response.promise)

      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      const saving = sync[method]()
      settingsStore.updateSetting('postsPerPage', 20)
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(method === 'pushPreferences' ? 1 : 0)

      response.resolve({ posts_per_page: 40 })
      await saving
      await nextTick()
      expect(settingsStore.settings.postsPerPage).toBe(20)

      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ posts_per_page: 20 }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(settingsStore.settings.postsPerPage).toBe(20)
    }
  )

  it.each(['pushPreferences', 'replacePreferences'] as const)(
    'saves newer edits after %s fails while a newer debounce is already consumed',
    async (method) => {
      const { settingsStore, sync } = await loadPreferences()
      const response = Promise.withResolvers<UserPreferences>()
      const request =
        method === 'pushPreferences' ? preferencesMocks.update : preferencesMocks.replace
      preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
      request.mockReturnValueOnce(response.promise)

      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      const saving = sync[method]().catch(() => {})
      settingsStore.updateSetting('postsPerPage', 60)
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(method === 'pushPreferences' ? 1 : 0)

      response.reject(new Error('Temporary save failure'))
      await saving
      expect(sync.isSavingPreferences.value).toBe(false)
      expect(settingsStore.settings.postsPerPage).toBe(60)

      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ posts_per_page: 60 }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(settingsStore.settings.postsPerPage).toBe(60)
    }
  )

  it.each(['pushPreferences', 'replacePreferences'] as const)(
    'unlocks saving after %s is cancelled by a new session for the same user',
    async (method) => {
      const { settingsStore, sync } = await loadPreferences()
      const response = Promise.withResolvers<UserPreferences>()
      const request =
        method === 'pushPreferences' ? preferencesMocks.update : preferencesMocks.replace
      preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
      request.mockReturnValueOnce(response.promise)

      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      const saving = sync[method]()
      runtime.transitionAuthSessionScope('user-a')
      response.resolve({ posts_per_page: 80 })
      const result = await saving
      expect(result).toBe(method === 'replacePreferences' ? false : undefined)

      expect(sync.isSavingPreferences.value).toBe(false)
      expect(settingsStore.settings.postsPerPage).toBe(40)
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ posts_per_page: 40 }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(preferencesMocks.update.mock.lastCall?.[1].signal.aborted).toBe(false)
    }
  )

  it('does not keep saving locked when a forced reload supersedes a save', async () => {
    const { settingsStore, sync } = await loadPreferences()
    const response = Promise.withResolvers<UserPreferences>()
    preferencesMocks.update
      .mockReturnValueOnce(response.promise)
      .mockImplementation(async (payload: UserPreferences) => payload)

    settingsStore.updateSetting('postsPerPage', 40)
    await nextTick()
    const saving = sync.pushPreferences()
    await sync.loadPreferences({ force: true })
    response.resolve({ posts_per_page: 80 })
    await saving

    expect(sync.isSavingPreferences.value).toBe(false)
    expect(settingsStore.settings.postsPerPage).toBe(20)
    settingsStore.updateSetting('postsPerPage', 60)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ posts_per_page: 60 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
  })

  it.each(['pushPreferences', 'replacePreferences'] as const)(
    'resaves reverted edits after the same user starts a new session during %s',
    async (method) => {
      const { settingsStore, sync } = await loadPreferences()
      const response = Promise.withResolvers<UserPreferences>()
      const request =
        method === 'pushPreferences' ? preferencesMocks.update : preferencesMocks.replace
      preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
      request.mockReturnValueOnce(response.promise)

      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      const saving = sync[method]()
      settingsStore.updateSetting('postsPerPage', 20)
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      runtime.transitionAuthSessionScope('user-a')
      response.resolve({ posts_per_page: 40 })
      await saving

      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ posts_per_page: 20 }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(settingsStore.settings.postsPerPage).toBe(20)
    }
  )

  it('merges edits made during a successful reset with synced defaults and saves once', async () => {
    const { settingsStore, sync } = await loadPreferences()
    const response = Promise.withResolvers<void>()
    preferencesMocks.reset.mockReturnValueOnce(response.promise)
    preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
    settingsStore.toggleSetting('showHeroSection')
    settingsStore.setCookieConsent(true)
    await nextTick()

    const resetting = sync.resetPreferences()
    settingsStore.updateSetting('postsPerPage', 50)
    settingsStore.setAnalyticsEnabled(true)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
    response.resolve()
    await resetting

    const expected = {
      posts_per_page: 50,
      show_hero_section: true,
      cookie_consent: true,
      analytics_enabled: true,
    }
    expect(settingsStore.exportPreferences()).toMatchObject(expected)
    await vi.advanceTimersByTimeAsync(499)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1501)
    expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(expected),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(preferencesMocks.reset).toHaveBeenCalledTimes(1)
  })

  it('restores an unsent edit after a temporary reset failure without replaying the reset', async () => {
    const { settingsStore, sync } = await loadPreferences()
    preferencesMocks.reset.mockRejectedValueOnce(new Error('Temporary reset failure'))
    preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
    settingsStore.updateSetting('postsPerPage', 30)
    await nextTick()

    await expect(sync.resetPreferences()).rejects.toThrow('Temporary reset failure')
    await vi.advanceTimersByTimeAsync(2000)

    expect(settingsStore.settings.postsPerPage).toBe(30)
    expect(preferencesMocks.reset).toHaveBeenCalledTimes(1)
    expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ posts_per_page: 30 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
  })

  it.each([401, 403])('does not push queued edits after a rejected reset (%s)', async (status) => {
    const { settingsStore, sync } = await loadPreferences()
    const response = Promise.withResolvers<void>()
    preferencesMocks.reset.mockReturnValueOnce(response.promise)
    preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
    settingsStore.updateSetting('postsPerPage', 30)
    await nextTick()

    const resetting = sync.resetPreferences()
    response.reject(new ApiError('Preferences not accessible', status))
    settingsStore.updateSetting('postsPerPage', 50)
    await expect(resetting).rejects.toThrow('Preferences not accessible')
    await vi.advanceTimersByTimeAsync(1000)
    expect(settingsStore.settings.postsPerPage).toBe(50)
    expect(preferencesMocks.update).not.toHaveBeenCalled()

    settingsStore.updateSetting('postsPerPage', 40)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ posts_per_page: 40 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
  })

  it.each(['pushPreferences', 'replacePreferences'] as const)(
    'does not auto-save later edits after access is denied to %s',
    async (method) => {
      const { settingsStore, sync } = await loadPreferences()
      const response = Promise.withResolvers<UserPreferences>()
      const request =
        method === 'pushPreferences' ? preferencesMocks.update : preferencesMocks.replace
      request.mockReturnValueOnce(response.promise)
      settingsStore.updateSetting('postsPerPage', 30)
      await nextTick()

      const saving = sync[method]().catch(() => {})
      settingsStore.updateSetting('postsPerPage', 50)
      await nextTick()
      response.reject(new ApiError('Preferences not accessible', 403))
      await saving
      await vi.advanceTimersByTimeAsync(1000)

      expect(settingsStore.settings.postsPerPage).toBe(50)
      expect(request).toHaveBeenCalledTimes(1)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(method === 'pushPreferences' ? 1 : 0)
    }
  )

  it.each(['failure', 'session change'] as const)(
    'saves edits made during a reset after its %s',
    async (outcome) => {
      const { settingsStore, sync } = await loadPreferences()
      const response = Promise.withResolvers<void>()
      preferencesMocks.reset.mockReturnValueOnce(response.promise)
      preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)

      const resetting = sync.resetPreferences().catch(() => {})
      settingsStore.updateSetting('postsPerPage', 60)
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).not.toHaveBeenCalled()

      if (outcome === 'failure') {
        response.reject(new Error('Temporary reset failure'))
      } else {
        runtime.transitionAuthSessionScope('user-a')
        response.resolve()
      }
      const result = await resetting
      expect(result).toBe(outcome === 'session change' ? false : undefined)
      expect(sync.isSavingPreferences.value).toBe(false)
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ posts_per_page: 60 }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(settingsStore.settings.postsPerPage).toBe(60)
    }
  )

  it.each(['pushPreferences', 'replacePreferences'] as const)(
    'does not retry %s indefinitely when it fails without any later edits',
    async (method) => {
      const { settingsStore, sync } = await loadPreferences()
      const request =
        method === 'pushPreferences' ? preferencesMocks.update : preferencesMocks.replace
      request.mockRejectedValueOnce(new Error('Temporary save failure'))
      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      await sync[method]().catch(() => {})

      await vi.advanceTimersByTimeAsync(5000)
      expect(request).toHaveBeenCalledTimes(1)
      expect(sync.isSavingPreferences.value).toBe(false)
    }
  )

  it.each(['pushPreferences', 'replacePreferences'] as const)(
    'applies the server result of %s when there are no later edits',
    async (method) => {
      const { settingsStore, sync } = await loadPreferences()
      const request =
        method === 'pushPreferences' ? preferencesMocks.update : preferencesMocks.replace
      request.mockResolvedValueOnce({ posts_per_page: 42 })

      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      await sync[method]()
      await nextTick()
      expect(settingsStore.settings.postsPerPage).toBe(42)
      expect(sync.isSavingPreferences.value).toBe(false)

      await vi.advanceTimersByTimeAsync(500)
      expect(request).toHaveBeenCalledTimes(1)
    }
  )

  describe('recovered pending preference operations', () => {
    it('keeps singleton sync observation active after its initial owner unmounts', async () => {
      preferencesMocks.get.mockResolvedValue({ show_hero_section: false })
      const authStore = runtime.useAuthStore()
      runtime.useSettingsStore()

      const ownerScope = effectScope()
      ownerScope.run(() => runtime.usePreferencesSyncService())
      ownerScope.stop()

      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      await nextTick()

      expect(preferencesMocks.get).toHaveBeenCalledOnce()
    })

    it('preserves a preference changed while the initial remote load is pending', async () => {
      vi.useFakeTimers()
      const initialLoad = Promise.withResolvers<{ show_hero_section: boolean }>()
      preferencesMocks.get.mockReturnValueOnce(initialLoad.promise)
      preferencesMocks.update.mockResolvedValue({ show_hero_section: false })

      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = runtime.usePreferencesSyncService()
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
      const staleLoad = Promise.withResolvers<{ show_hero_section: boolean }>()
      const currentLoad = Promise.withResolvers<{ show_hero_section: boolean }>()
      preferencesMocks.get
        .mockReturnValueOnce(staleLoad.promise)
        .mockReturnValueOnce(currentLoad.promise)
      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = runtime.usePreferencesSyncService()
      await nextTick()
      const staleSignal = preferencesMocks.get.mock.calls[0]?.[0]?.signal

      runtime.transitionAuthSessionScope('user-a')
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
      const staleLoad = Promise.withResolvers<{ show_hero_section: boolean }>()
      const currentLoad = Promise.withResolvers<{ show_hero_section: boolean }>()
      preferencesMocks.get
        .mockResolvedValueOnce({ show_hero_section: true })
        .mockReturnValueOnce(staleLoad.promise)
        .mockReturnValueOnce(currentLoad.promise)

      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = runtime.usePreferencesSyncService()
      await vi.advanceTimersByTimeAsync(0)
      expect(sync.hasLoadedPreferences.value).toBe(true)

      const loading = sync.loadPreferences({ force: true })
      await nextTick()
      const staleSignal = preferencesMocks.get.mock.calls[1]?.[0]?.signal

      runtime.transitionAuthSessionScope('user-a')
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
      const staleUpdate = Promise.withResolvers<{ show_hero_section: boolean }>()
      preferencesMocks.update
        .mockReturnValueOnce(staleUpdate.promise)
        .mockResolvedValue({ show_hero_section: false })
      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = runtime.usePreferencesSyncService()
      await vi.advanceTimersByTimeAsync(0)
      settingsStore.updateSetting('showHeroSection', false)
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      const staleSignal = preferencesMocks.update.mock.calls[0]?.[1]?.signal

      runtime.transitionAuthSessionScope('user-a')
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
      const initialLoad = Promise.withResolvers<{ show_hero_section: boolean }>()
      preferencesMocks.get.mockReturnValueOnce(initialLoad.promise)
      preferencesMocks.update.mockResolvedValue({ show_hero_section: true })

      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = runtime.usePreferencesSyncService()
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

    it('aborts a pending update when reset supersedes it and ignores its late response', async () => {
      vi.useFakeTimers()
      preferencesMocks.get.mockResolvedValue({ show_hero_section: true })
      const staleUpdate = Promise.withResolvers<{ show_hero_section: boolean }>()
      preferencesMocks.update.mockReturnValueOnce(staleUpdate.promise)
      preferencesMocks.reset.mockResolvedValue(undefined)

      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = runtime.usePreferencesSyncService()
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

      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = runtime.usePreferencesSyncService()
      await vi.advanceTimersByTimeAsync(0)

      const staleLoad = Promise.withResolvers<{ show_hero_section: boolean }>()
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
      const replacement = Promise.withResolvers<{ show_hero_section: boolean }>()
      preferencesMocks.replace.mockReturnValueOnce(replacement.promise)
      preferencesMocks.update.mockResolvedValue({ show_hero_section: false })

      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = runtime.usePreferencesSyncService()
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
      const resetting = Promise.withResolvers<void>()
      preferencesMocks.reset.mockReturnValueOnce(resetting.promise)
      preferencesMocks.update.mockImplementation(async (preferences) => preferences)

      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = runtime.usePreferencesSyncService()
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
      const resetting = Promise.withResolvers<void>()
      preferencesMocks.reset.mockReturnValueOnce(resetting.promise)
      preferencesMocks.update.mockImplementation(async (preferences) => preferences)

      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = runtime.usePreferencesSyncService()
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
})
