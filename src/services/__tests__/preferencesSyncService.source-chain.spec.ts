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
  let onlineListeners: Array<EventListenerOrEventListenerObject>

  beforeEach(async () => {
    vi.resetModules()
    vi.resetAllMocks()
    onlineListeners = []
    const addEventListener = window.addEventListener.bind(window)
    vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
      if (type === 'online') onlineListeners.push(listener)
      addEventListener(type, listener, options)
    })
    pinia = createPinia()
    setActivePinia(pinia)
    scope = effectScope()
    runtime = await loadRuntime()
    runtime.transitionAuthSessionScope(null)
    vi.useFakeTimers()
  })

  afterEach(() => {
    onlineListeners.forEach((listener) => window.removeEventListener('online', listener))
    vi.restoreAllMocks()
    scope.stop()
    runtime.transitionAuthSessionScope(null)
    disposePinia(pinia)
    vi.clearAllTimers()
    vi.useRealTimers()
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

  async function startLoadWithConsent() {
    const response = Promise.withResolvers<UserPreferences>()
    preferencesMocks.get.mockReturnValueOnce(response.promise)
    preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
    const authStore = runtime.useAuthStore()
    const settingsStore = runtime.useSettingsStore()
    const defaultPreferences = settingsStore.exportPreferences()
    settingsStore.setCookieConsent(true)
    runtime.transitionAuthSessionScope('user-a')
    authStore.user = {
      id: 'user-a',
      username: 'reader',
      email: 'reader@example.com',
      created_at: '2026-12-01T00:00:00Z',
    }
    const sync = scope.run(runtime.usePreferencesSyncService)
    if (!sync) throw new Error('Expected a preferences sync instance')
    await nextTick()
    return { settingsStore, sync, response, defaultPreferences }
  }

  it.each(['same-user sign-in', 'reconnect', 'early reconnect'] as const)(
    'resumes the initial load after %s without losing pending edits',
    async (reason) => {
      const { settingsStore, sync, response: initial } = await startLoadWithConsent()
      const retry = Promise.withResolvers<UserPreferences>()
      preferencesMocks.get.mockReturnValueOnce(retry.promise)
      settingsStore.updateSetting('postsPerPage', 60)

      if (reason === 'same-user sign-in') {
        runtime.transitionAuthSessionScope('user-a')
      } else {
        if (reason === 'early reconnect') window.dispatchEvent(new Event('online'))
        initial.reject(new ApiError('Unavailable', 503))
        await flushPromises()
        if (reason === 'reconnect') window.dispatchEvent(new Event('online'))
      }
      await nextTick()
      expect(preferencesMocks.get).toHaveBeenCalledTimes(2)
      expect(preferencesMocks.get.mock.calls[0]![0].signal.aborted).toBe(
        reason === 'same-user sign-in'
      )
      expect(preferencesMocks.get.mock.calls[1]![0].signal.aborted).toBe(false)
      expect(sync.isLoadingPreferences.value).toBe(true)

      retry.resolve({ posts_per_page: 40, show_hero_section: false })
      await flushPromises()
      if (reason === 'same-user sign-in') {
        initial.resolve({ posts_per_page: 10, show_hero_section: true })
        await flushPromises()
      }
      expect(sync.hasLoadedPreferences.value).toBe(true)
      expect(sync.isLoadingPreferences.value).toBe(false)
      expect(settingsStore.settings.postsPerPage).toBe(60)
      expect(settingsStore.settings.showHeroSection).toBe(false)
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ posts_per_page: 60, show_hero_section: false }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
    }
  )

  describe('animation choices during initial preferences loading', () => {
    it.each(['initial response', 'reconnect retry'] as const)(
      'preserves a reduced animation choice after the %s and saves it once',
      async (phase) => {
        const { settingsStore, sync, response: initial } = await startLoadWithConsent()
        expect(settingsStore.settings.animationIntensity).toBe('full')
        expect(settingsStore.settings.enableAnimations).toBe(true)

        settingsStore.setAnimationIntensity('reduced')
        await nextTick()
        expect(settingsStore.motionMode).toBe('reduced')

        let response = initial
        let failedLoadState: { loaded: boolean; loading: boolean } | null = null
        if (phase === 'reconnect retry') {
          initial.reject(new ApiError('Preferences unavailable', 503))
          await flushPromises()
          failedLoadState = {
            loaded: sync.hasLoadedPreferences.value,
            loading: sync.isLoadingPreferences.value,
          }

          response = Promise.withResolvers<UserPreferences>()
          preferencesMocks.get.mockReturnValueOnce(response.promise)
          window.dispatchEvent(new Event('online'))
          await nextTick()
        }

        expect(failedLoadState).toEqual(
          phase === 'reconnect retry' ? { loaded: false, loading: false } : null
        )
        expect(sync.isLoadingPreferences.value).toBe(true)
        expect(preferencesMocks.get).toHaveBeenCalledTimes(phase === 'initial response' ? 1 : 2)
        expect(preferencesMocks.update).not.toHaveBeenCalled()
        response.resolve({ enable_animations: false })
        await flushPromises()

        expect(sync.hasLoadedPreferences.value).toBe(true)
        expect(sync.isLoadingPreferences.value).toBe(false)
        expect.soft(settingsStore.settings).toMatchObject({
          animationIntensity: 'reduced',
          enableAnimations: true,
        })
        expect.soft(settingsStore.motionMode).toBe('reduced')
        expect(preferencesMocks.update).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(499)
        expect(preferencesMocks.update).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        expect
          .soft(preferencesMocks.update)
          .toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ enable_animations: true }),
            expect.objectContaining({ signal: expect.any(AbortSignal) })
          )
        await vi.advanceTimersByTimeAsync(5000)
        expect.soft(preferencesMocks.update).toHaveBeenCalledTimes(1)
        expect.soft(settingsStore.settings).toMatchObject({
          animationIntensity: 'reduced',
          enableAnimations: true,
        })
        expect.soft(settingsStore.motionMode).toBe('reduced')
      }
    )
  })

  describe('automatic save recovery after reconnecting', () => {
    async function failAutomaticSave(status = 0) {
      const { settingsStore, sync } = await loadPreferences()
      preferencesMocks.update
        .mockRejectedValueOnce(new ApiError('Temporary save failure', status))
        .mockImplementation(async (payload: UserPreferences) => payload)
      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
      expect(sync.isSavingPreferences.value).toBe(false)
      expect(settingsStore.settings.postsPerPage).toBe(40)
      return { settingsStore, sync }
    }

    it.each([0, 408, 429, 503])(
      'retries a save with status %s once after reconnecting',
      async (status) => {
        const { sync } = await failAutomaticSave(status)
        await vi.advanceTimersByTimeAsync(1000)
        expect(preferencesMocks.update).toHaveBeenCalledTimes(1)

        window.dispatchEvent(new Event('online'))
        window.dispatchEvent(new Event('online'))
        await flushPromises()

        expect(preferencesMocks.update).toHaveBeenCalledTimes(2)
        expect(preferencesMocks.update).toHaveBeenLastCalledWith(
          expect.objectContaining({ posts_per_page: 40 }),
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        )
        expect(sync.hasLoadedPreferences.value).toBe(true)
        expect(sync.isSavingPreferences.value).toBe(false)
        window.dispatchEvent(new Event('online'))
        await flushPromises()
        await vi.advanceTimersByTimeAsync(1000)
        expect(preferencesMocks.update).toHaveBeenCalledTimes(2)
      }
    )

    it('retries once when reconnecting before the current save failure settles', async () => {
      const { settingsStore, sync } = await loadPreferences()
      const response = Promise.withResolvers<UserPreferences>()
      preferencesMocks.update
        .mockReturnValueOnce(response.promise)
        .mockRejectedValueOnce(new ApiError('Still unavailable', 503))
        .mockImplementation(async (payload: UserPreferences) => payload)
      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      const saving = sync.pushPreferences()
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new Event('online'))
      expect(preferencesMocks.update).toHaveBeenCalledTimes(1)

      response.reject(new ApiError('Connection interrupted', 503))
      await saving
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(2)
      expect(sync.isSavingPreferences.value).toBe(false)
      await vi.advanceTimersByTimeAsync(5000)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(2)

      window.dispatchEvent(new Event('online'))
      await flushPromises()
      expect(preferencesMocks.update).toHaveBeenCalledTimes(3)
      expect(settingsStore.settings.postsPerPage).toBe(40)
    })

    it('cancels a queued reconnect save when a forced load takes over', async () => {
      const { settingsStore, sync } = await loadPreferences()
      const saveResponse = Promise.withResolvers<UserPreferences>()
      const loadResponse = Promise.withResolvers<UserPreferences>()
      preferencesMocks.update
        .mockReturnValueOnce(saveResponse.promise)
        .mockImplementation(async (payload: UserPreferences) => payload)
      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      const saving = sync.pushPreferences()
      window.dispatchEvent(new Event('online'))
      saveResponse.reject(new ApiError('Connection interrupted', 503))
      await saving

      preferencesMocks.get.mockReturnValueOnce(loadResponse.promise)
      const loading = sync.loadPreferences({ force: true })
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
      expect(sync.isLoadingPreferences.value).toBe(true)

      loadResponse.resolve({ posts_per_page: 60 })
      await loading
      expect(settingsStore.settings.postsPerPage).toBe(60)
      expect(sync.isLoadingPreferences.value).toBe(false)
      await vi.advanceTimersByTimeAsync(1000)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
    })

    it('clears the reconnect retry when a newer automatic save is rejected permanently', async () => {
      const { settingsStore } = await failAutomaticSave()
      preferencesMocks.update.mockRejectedValueOnce(new ApiError('Invalid preferences', 422))
      settingsStore.updateSetting('postsPerPage', 60)
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(2)
      window.dispatchEvent(new Event('online'))
      await flushPromises()
      await vi.advanceTimersByTimeAsync(1000)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(2)
    })

    it('sends the latest local edits and consumes their pending debounce after reconnecting', async () => {
      const { settingsStore } = await failAutomaticSave()
      settingsStore.updateSetting('postsPerPage', 60)
      await nextTick()

      window.dispatchEvent(new Event('online'))
      await flushPromises()

      expect(preferencesMocks.update).toHaveBeenCalledTimes(2)
      expect(preferencesMocks.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ posts_per_page: 60 }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(2)
      expect(settingsStore.settings.postsPerPage).toBe(60)
    })

    it.each([400, 401, 403, 422])(
      'does not retry a rejected save with status %s on reconnect',
      async (status) => {
        await failAutomaticSave(status)
        window.dispatchEvent(new Event('online'))
        await flushPromises()
        await vi.advanceTimersByTimeAsync(1000)
        expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
      }
    )
  })

  it('retries a failed initial load when the browser reconnects and resumes automatic saves', async () => {
    preferencesMocks.get
      .mockRejectedValueOnce(new ApiError('Unavailable', 503))
      .mockResolvedValueOnce({ posts_per_page: 40 })
    preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)

    const authStore = runtime.useAuthStore()
    const settingsStore = runtime.useSettingsStore()
    runtime.transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = scope.run(runtime.usePreferencesSyncService)
    if (!sync) throw new Error('Expected a preferences sync instance')
    await flushPromises()

    expect(sync.hasLoadedPreferences.value).toBe(false)
    expect(sync.isLoadingPreferences.value).toBe(false)
    expect(preferencesMocks.get).toHaveBeenCalledTimes(1)

    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(preferencesMocks.get).toHaveBeenCalledTimes(2)
    expect(sync.hasLoadedPreferences.value).toBe(true)
    expect(settingsStore.settings.postsPerPage).toBe(40)

    settingsStore.updateSetting('postsPerPage', 30)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)

    expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ posts_per_page: 30 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
  })

  describe('initial load recovery after an early reconnect', () => {
    it('does not repeat a failed catch-up request without another reconnect', async () => {
      const { settingsStore, sync, response } = await startLoadWithConsent()
      preferencesMocks.get
        .mockRejectedValueOnce(new ApiError('Still unavailable', 503))
        .mockResolvedValueOnce({ posts_per_page: 40 })
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new Event('online'))
      response.reject(new ApiError('Connection interrupted', 503))
      await flushPromises()

      expect(preferencesMocks.get).toHaveBeenCalledTimes(2)
      expect(sync.isLoadingPreferences.value).toBe(false)
      expect(sync.hasLoadedPreferences.value).toBe(false)
      await vi.advanceTimersByTimeAsync(5000)
      expect(preferencesMocks.get).toHaveBeenCalledTimes(2)

      window.dispatchEvent(new Event('online'))
      await flushPromises()
      expect(preferencesMocks.get).toHaveBeenCalledTimes(3)
      expect(sync.hasLoadedPreferences.value).toBe(true)
      expect(settingsStore.settings.postsPerPage).toBe(40)
    })

    it('keeps a successful initial load when reconnecting before it settles', async () => {
      const { settingsStore, sync, response } = await startLoadWithConsent()
      window.dispatchEvent(new Event('online'))
      response.resolve({ posts_per_page: 40 })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(1000)

      expect(preferencesMocks.get).toHaveBeenCalledTimes(1)
      expect(sync.hasLoadedPreferences.value).toBe(true)
      expect(settingsStore.settings.postsPerPage).toBe(40)
    })
  })
})
