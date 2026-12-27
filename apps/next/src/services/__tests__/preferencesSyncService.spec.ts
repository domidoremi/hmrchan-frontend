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

  function deferReset(sync: ReturnType<typeof runtime.usePreferencesSyncService>) {
    const response = Promise.withResolvers<void>()
    preferencesMocks.reset.mockReturnValueOnce(response.promise)
    preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
    const resetting = sync.resetPreferences()
    return async () => {
      response.resolve()
      const completed = await resetting
      await nextTick()
      return completed
    }
  }

  async function consumeResetDebounce() {
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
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

  it('does not apply a deferred response after the authenticated principal changes', async () => {
    const {
      useAuthStore,
      useSettingsStore,
      transitionAuthSessionScope,
      usePreferencesSyncService,
    } = runtime
    const userAResponse = Promise.withResolvers<{ show_hero_section: boolean }>()
    const userBResponse = Promise.withResolvers<UserPreferences>()
    preferencesMocks.get
      .mockReturnValueOnce(userAResponse.promise)
      .mockReturnValueOnce(userBResponse.promise)

    const authStore = useAuthStore()
    const settingsStore = useSettingsStore()

    transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    scope.run(usePreferencesSyncService)
    await nextTick()

    settingsStore.updateSetting('postsPerPage', 60)
    transitionAuthSessionScope('user-b')
    authStore.$patch({ user: { id: 'user-b' } as never })
    await nextTick()

    userBResponse.resolve({ show_hero_section: true, posts_per_page: 40 })
    await Promise.resolve()
    await nextTick()
    expect(settingsStore.settings.postsPerPage).toBe(40)
    expect(settingsStore.exportPreferences().show_hero_section).toBe(true)

    userAResponse.resolve({ show_hero_section: false })
    await Promise.resolve()
    await nextTick()
    expect(settingsStore.exportPreferences().show_hero_section).toBe(true)
  })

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

  it.each([
    { server: 'stale', remote: { posts_per_page: 20 }, saves: 1 },
    { server: 'partial', remote: {}, saves: 1 },
    { server: 'matching', remote: { posts_per_page: 60 }, saves: 0 },
    { server: 'rounded', remote: { posts_per_page: 60.1 }, saves: 0 },
  ])(
    'keeps edits made during an initial load with a $server response',
    async ({ remote, saves }) => {
      const response = Promise.withResolvers<UserPreferences>()
      preferencesMocks.get.mockReturnValueOnce(response.promise)
      preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)

      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = scope.run(runtime.usePreferencesSyncService)
      if (!sync) throw new Error('Expected a preferences sync instance')
      await nextTick()

      settingsStore.updateSetting('postsPerPage', 60)
      response.resolve({ show_hero_section: false, ...remote })
      await flushPromises()

      expect(settingsStore.settings.postsPerPage).toBe(60)
      expect(settingsStore.settings.showHeroSection).toBe(false)
      expect(sync.hasLoadedPreferences.value).toBe(true)
      expect(preferencesMocks.update).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(500)
      const request = [
        expect.objectContaining({ posts_per_page: 60, show_hero_section: false }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ]
      expect(preferencesMocks.update.mock.calls).toEqual(saves ? [request] : [])
      await vi.advanceTimersByTimeAsync(1000)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(saves)
    }
  )

  it('does not save again after a load with no local edits', async () => {
    preferencesMocks.get.mockResolvedValueOnce({ posts_per_page: 40 })
    preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)

    const authStore = runtime.useAuthStore()
    const settingsStore = runtime.useSettingsStore()
    runtime.transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    const sync = scope.run(runtime.usePreferencesSyncService)
    if (!sync) throw new Error('Expected a preferences sync instance')
    await flushPromises()

    expect(settingsStore.settings.postsPerPage).toBe(40)
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
  })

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

    it.each(['untouched', 'reverted'] as const)(
      'accepts disabled remote animations when the local intensity is %s without saving again',
      async (edit) => {
        const { settingsStore, sync, response } = await startLoadWithConsent()
        if (edit === 'reverted') {
          settingsStore.setAnimationIntensity('reduced')
          await nextTick()
          settingsStore.setAnimationIntensity('full')
          await nextTick()
        }

        response.resolve({ enable_animations: false })
        await flushPromises()

        expect(sync.hasLoadedPreferences.value).toBe(true)
        expect(sync.isLoadingPreferences.value).toBe(false)
        expect(settingsStore.settings).toMatchObject({
          animationIntensity: 'full',
          enableAnimations: false,
        })
        expect(settingsStore.motionMode).toBe('none')
        await vi.advanceTimersByTimeAsync(500)
        expect(preferencesMocks.update).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(5000)
        expect(preferencesMocks.update).not.toHaveBeenCalled()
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

    it('does not save after local edits return to the synchronized values', async () => {
      const { settingsStore } = await failAutomaticSave()
      settingsStore.updateSetting('postsPerPage', 20)
      await nextTick()
      window.dispatchEvent(new Event('online'))
      await flushPromises()
      await vi.advanceTimersByTimeAsync(1000)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
      expect(settingsStore.settings.postsPerPage).toBe(20)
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

    it.each(['replacePreferences', 'resetPreferences'] as const)(
      'does not replay an explicit failed %s after an earlier automatic save failure',
      async (method) => {
        const { sync } = await failAutomaticSave()
        const request =
          method === 'replacePreferences' ? preferencesMocks.replace : preferencesMocks.reset
        request.mockRejectedValueOnce(new ApiError('Invalid preferences', 422))
        await expect(sync[method]()).rejects.toBeInstanceOf(ApiError)

        window.dispatchEvent(new Event('online'))
        await flushPromises()
        await vi.advanceTimersByTimeAsync(1000)
        expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
        expect(request).toHaveBeenCalledTimes(1)
      }
    )

    it('ignores a previous account save failure that settles after the account changes', async () => {
      const { settingsStore, sync } = await loadPreferences()
      const response = Promise.withResolvers<UserPreferences>()
      preferencesMocks.update.mockReturnValueOnce(response.promise)
      settingsStore.updateSetting('postsPerPage', 40)
      await nextTick()
      const saving = sync.pushPreferences()
      runtime.transitionAuthSessionScope('user-b')
      runtime.useAuthStore().$patch({ user: { id: 'user-b' } })
      await flushPromises()
      expect(settingsStore.settings.postsPerPage).toBe(20)

      response.reject(new ApiError('Old request unavailable', 503))
      await saving
      window.dispatchEvent(new Event('online'))
      await flushPromises()
      await vi.advanceTimersByTimeAsync(1000)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
      expect(settingsStore.settings.postsPerPage).toBe(20)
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

    it.each(['scope disposal', 'account change'] as const)(
      'discards a pending save retry after %s',
      async (change) => {
        const { settingsStore } = await failAutomaticSave()
        if (change === 'scope disposal') scope.stop()
        else {
          runtime.transitionAuthSessionScope('user-b')
          runtime.useAuthStore().$patch({ user: { id: 'user-b' } })
          await flushPromises()
        }

        expect(settingsStore.settings.postsPerPage).toBe(change === 'account change' ? 20 : 40)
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

    it.each([401, 403])(
      'does not repeat an initial load rejected with status %s',
      async (status) => {
        const { sync, response } = await startLoadWithConsent()
        window.dispatchEvent(new Event('online'))
        response.reject(new ApiError('Not authorized', status))
        await flushPromises()
        await vi.advanceTimersByTimeAsync(1000)

        expect(preferencesMocks.get).toHaveBeenCalledTimes(1)
        expect(sync.isLoadingPreferences.value).toBe(false)
        expect(sync.hasLoadedPreferences.value).toBe(false)
      }
    )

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

    it('does not repeat a forced refresh after preferences have already loaded', async () => {
      const { sync } = await loadPreferences()
      const response = Promise.withResolvers<UserPreferences>()
      preferencesMocks.get.mockReturnValueOnce(response.promise)
      const refreshing = sync.loadPreferences({ force: true, silent: true })
      window.dispatchEvent(new Event('online'))
      response.reject(new ApiError('Connection interrupted', 503))
      await refreshing
      await flushPromises()

      expect(preferencesMocks.get).toHaveBeenCalledTimes(2)
      expect(sync.isLoadingPreferences.value).toBe(false)
      expect(sync.hasLoadedPreferences.value).toBe(true)
    })

    it.each(['scope disposal', 'replacePreferences', 'resetPreferences'] as const)(
      'discards an early reconnect after %s supersedes the initial load',
      async (change) => {
        const { sync, response } = await startLoadWithConsent()
        window.dispatchEvent(new Event('online'))
        if (change === 'scope disposal') scope.stop()
        else {
          preferencesMocks.replace.mockResolvedValueOnce({ posts_per_page: 40 })
          preferencesMocks.reset.mockResolvedValueOnce(undefined)
          await sync[change]()
        }

        response.reject(new ApiError('Old request unavailable', 503))
        await flushPromises()
        await vi.advanceTimersByTimeAsync(1000)
        expect(preferencesMocks.get).toHaveBeenCalledTimes(1)
        expect(sync.isLoadingPreferences.value).toBe(false)
      }
    )

    it('does not repeat a previous account load after the account changes', async () => {
      const { settingsStore, sync, response } = await startLoadWithConsent()
      const nextAccount = Promise.withResolvers<UserPreferences>()
      preferencesMocks.get.mockReturnValueOnce(nextAccount.promise)
      window.dispatchEvent(new Event('online'))
      runtime.transitionAuthSessionScope('user-b')
      runtime.useAuthStore().$patch({ user: { id: 'user-b' } })
      await nextTick()
      response.reject(new ApiError('Old request unavailable', 503))
      await flushPromises()

      expect(preferencesMocks.get).toHaveBeenCalledTimes(2)
      expect(sync.isLoadingPreferences.value).toBe(true)
      nextAccount.resolve({ posts_per_page: 40 })
      await flushPromises()
      expect(sync.hasLoadedPreferences.value).toBe(true)
      expect(settingsStore.settings.postsPerPage).toBe(40)
    })
  })

  it('retries a new account’s failed initial load even if the previous account finished loading', async () => {
    const { settingsStore, sync } = await loadPreferences()
    preferencesMocks.get
      .mockRejectedValueOnce(new ApiError('Unavailable', 503))
      .mockResolvedValueOnce({ posts_per_page: 40 })
    runtime.transitionAuthSessionScope('user-b')
    runtime.useAuthStore().$patch({ user: { id: 'user-b' } })
    await flushPromises()

    expect(sync.hasLoadedPreferences.value).toBe(false)
    window.dispatchEvent(new Event('online'))
    await flushPromises()
    expect(preferencesMocks.get).toHaveBeenCalledTimes(3)
    expect(sync.hasLoadedPreferences.value).toBe(true)
    expect(settingsStore.settings.postsPerPage).toBe(40)
  })

  it('does not retry a failed preferences load after the service scope is disposed', async () => {
    preferencesMocks.get.mockRejectedValueOnce(new ApiError('Unavailable', 503))

    const authStore = runtime.useAuthStore()
    runtime.transitionAuthSessionScope('user-a')
    authStore.$patch({ user: { id: 'user-a' } as never })
    scope.run(runtime.usePreferencesSyncService)
    await flushPromises()
    expect(preferencesMocks.get).toHaveBeenCalledTimes(1)

    scope.stop()
    runtime.transitionAuthSessionScope('user-a')
    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(preferencesMocks.get).toHaveBeenCalledTimes(1)
  })

  it.each(['pending', 'failed'] as const)(
    'replaces preferences while the initial load is %s and resumes automatic saves',
    async (loadState) => {
      const initialLoad = Promise.withResolvers<UserPreferences>()
      const replacement = Promise.withResolvers<UserPreferences>()
      preferencesMocks.get.mockReturnValueOnce(initialLoad.promise)
      preferencesMocks.replace.mockReturnValueOnce(replacement.promise)
      preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
      const authStore = runtime.useAuthStore()
      const settingsStore = runtime.useSettingsStore()
      settingsStore.updateSetting('postsPerPage', 50)
      runtime.transitionAuthSessionScope('user-a')
      authStore.$patch({ user: { id: 'user-a' } as never })
      const sync = scope.run(runtime.usePreferencesSyncService)
      if (!sync) throw new Error('Expected a preferences sync instance')
      await nextTick()

      if (loadState === 'failed') {
        initialLoad.reject(new Error('Initial preferences load failed'))
        await flushPromises()
      }
      expect(sync.hasLoadedPreferences.value).toBe(false)

      const payload = settingsStore.exportPreferences()
      const replacing = sync.replacePreferences()
      expect(preferencesMocks.replace).toHaveBeenCalledExactlyOnceWith(
        payload,
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(sync.isLoadingPreferences.value).toBe(false)
      expect(sync.isSavingPreferences.value).toBe(true)

      replacement.resolve(payload)
      await expect(replacing).resolves.toBe(true)
      await nextTick()
      expect(sync.hasLoadedPreferences.value).toBe(true)
      expect(sync.isSavingPreferences.value).toBe(false)

      if (loadState === 'pending') {
        initialLoad.resolve({ posts_per_page: 10 })
        await flushPromises()
      }
      expect(settingsStore.settings.postsPerPage).toBe(50)
      expect(sync.hasLoadedPreferences.value).toBe(true)
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).not.toHaveBeenCalled()

      settingsStore.updateSetting('postsPerPage', 30)
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ posts_per_page: 30 }),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
    }
  )

  describe.each(['replacePreferences', 'resetPreferences'] as const)(
    'initial load recovery after %s fails',
    (method) => {
      function startSave(sync: ReturnType<typeof runtime.usePreferencesSyncService>) {
        const response = Promise.withResolvers<never>()
        const saveMock =
          method === 'replacePreferences' ? preferencesMocks.replace : preferencesMocks.reset
        saveMock.mockReturnValueOnce(response.promise)
        return { response, saving: sync[method](), saveMock }
      }

      it.each(['pending', 'failed'] as const)(
        'resumes a %s initial load and preserves edits across the failed save and recovery',
        async (loadState) => {
          const { settingsStore, sync, response: initial } = await startLoadWithConsent()
          if (loadState === 'failed') {
            initial.reject(new ApiError('Initial load unavailable', 503))
            await flushPromises()
          }
          settingsStore.updateSetting('postsPerPage', 60)
          await nextTick()
          const recovery = Promise.withResolvers<UserPreferences>()
          preferencesMocks.get.mockReturnValueOnce(recovery.promise)
          const { response, saving, saveMock } = startSave(sync)
          settingsStore.updateSetting('showHeroSection', false)
          await nextTick()

          const failure = new ApiError('Save unavailable', 503)
          response.reject(failure)
          await expect(saving).rejects.toBe(failure)
          expect(preferencesMocks.get).toHaveBeenCalledTimes(2)
          expect(sync.isSavingPreferences.value).toBe(false)
          expect(sync.isLoadingPreferences.value).toBe(true)
          expect(sync.hasLoadedPreferences.value).toBe(false)

          settingsStore.updateSetting('enableAnimations', false)
          await nextTick()
          recovery.resolve({
            posts_per_page: 40,
            show_hero_section: true,
            enable_animations: true,
          })
          await flushPromises()
          if (loadState === 'pending') {
            initial.resolve({
              posts_per_page: 10,
              show_hero_section: true,
              enable_animations: true,
            })
            await flushPromises()
          }
          expect(sync.hasLoadedPreferences.value).toBe(true)
          expect(sync.isLoadingPreferences.value).toBe(false)
          expect(settingsStore.exportPreferences()).toEqual(
            expect.objectContaining({
              posts_per_page: 60,
              show_hero_section: false,
              enable_animations: false,
            })
          )
          await vi.advanceTimersByTimeAsync(500)
          expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
              posts_per_page: 60,
              show_hero_section: false,
              enable_animations: false,
            }),
            expect.objectContaining({ signal: expect.any(AbortSignal) })
          )
          window.dispatchEvent(new Event('online'))
          await vi.advanceTimersByTimeAsync(1000)
          expect(preferencesMocks.get).toHaveBeenCalledTimes(2)
          expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
          expect(saveMock).toHaveBeenCalledTimes(1)
        }
      )

      it('waits for reconnect after a failed recovery read without replaying the explicit save', async () => {
        const { settingsStore, sync, response: initial } = await startLoadWithConsent()
        const recovery = Promise.withResolvers<UserPreferences>()
        preferencesMocks.get.mockReturnValueOnce(recovery.promise)
        settingsStore.updateSetting('postsPerPage', 60)
        await nextTick()
        const { response, saving, saveMock } = startSave(sync)
        const failure = new ApiError('Save unavailable', 503)
        response.reject(failure)
        await expect(saving).rejects.toBe(failure)
        expect(preferencesMocks.get).toHaveBeenCalledTimes(2)

        recovery.reject(new ApiError('Recovery unavailable', 503))
        initial.resolve({ posts_per_page: 10 })
        await flushPromises()
        await vi.advanceTimersByTimeAsync(5000)
        expect(preferencesMocks.get).toHaveBeenCalledTimes(2)
        expect(preferencesMocks.update).not.toHaveBeenCalled()
        expect(sync.hasLoadedPreferences.value).toBe(false)
        expect(sync.isLoadingPreferences.value).toBe(false)

        preferencesMocks.get.mockResolvedValueOnce({ posts_per_page: 40 })
        window.dispatchEvent(new Event('online'))
        await flushPromises()
        expect(preferencesMocks.get).toHaveBeenCalledTimes(3)
        expect(sync.hasLoadedPreferences.value).toBe(true)
        expect(settingsStore.settings.postsPerPage).toBe(60)
        await vi.advanceTimersByTimeAsync(500)
        expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ posts_per_page: 60 }),
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        )
        expect(saveMock).toHaveBeenCalledTimes(1)
      })

      it.each([401, 403])('does not restart the initial load after status %s', async (status) => {
        const { sync, response: initial } = await startLoadWithConsent()
        const { response, saving, saveMock } = startSave(sync)
        const failure = new ApiError('Save rejected', status)
        response.reject(failure)
        await expect(saving).rejects.toBe(failure)
        initial.resolve({ posts_per_page: 40 })
        window.dispatchEvent(new Event('online'))
        await flushPromises()
        expect(preferencesMocks.get).toHaveBeenCalledTimes(1)
        expect(sync.hasLoadedPreferences.value).toBe(false)
        expect(sync.isLoadingPreferences.value).toBe(false)
        expect(sync.isSavingPreferences.value).toBe(false)
        expect(saveMock).toHaveBeenCalledTimes(1)
      })

      it('keeps loaded preferences and automatic saving after the explicit save fails', async () => {
        const { settingsStore, sync } = await loadPreferences()
        preferencesMocks.update.mockImplementation(async (payload: UserPreferences) => payload)
        const { response, saving } = startSave(sync)
        const failure = new ApiError('Save unavailable', 503)
        response.reject(failure)
        await expect(saving).rejects.toBe(failure)
        expect(preferencesMocks.get).toHaveBeenCalledTimes(1)
        expect(sync.hasLoadedPreferences.value).toBe(true)
        expect(sync.isLoadingPreferences.value).toBe(false)
        expect(sync.isSavingPreferences.value).toBe(false)

        settingsStore.updateSetting('postsPerPage', 60)
        await nextTick()
        await vi.advanceTimersByTimeAsync(500)
        expect(preferencesMocks.update).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ posts_per_page: 60 }),
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        )
      })

      it.each(['same-user sign-in', 'account change', 'forced reload', 'scope disposal'] as const)(
        'does not start another recovery after %s takes over',
        async (reason) => {
          const { sync, response: initial } = await startLoadWithConsent()
          const latest = Promise.withResolvers<UserPreferences>()
          preferencesMocks.get.mockReturnValueOnce(latest.promise)
          const { response, saving, saveMock } = startSave(sync)
          let reloading: Promise<void> | undefined
          if (reason === 'same-user sign-in') {
            runtime.transitionAuthSessionScope('user-a')
          } else if (reason === 'account change') {
            runtime.transitionAuthSessionScope('user-b')
            runtime.useAuthStore().$patch({ user: { id: 'user-b' } })
          } else if (reason === 'forced reload') {
            reloading = sync.loadPreferences({ force: true, silent: true })
          } else {
            scope.stop()
          }
          await nextTick()

          response.reject(new ApiError('Previous save unavailable', 503))
          await saving
          initial.resolve({ posts_per_page: 10 })
          await flushPromises()
          expect(preferencesMocks.get).toHaveBeenCalledTimes(reason === 'scope disposal' ? 1 : 2)
          expect(sync.hasLoadedPreferences.value).toBe(false)
          expect(sync.isLoadingPreferences.value).toBe(reason !== 'scope disposal')
          latest.resolve({ posts_per_page: 40 })
          await reloading
          await flushPromises()
          expect(sync.hasLoadedPreferences.value).toBe(reason !== 'scope disposal')
          expect(sync.isLoadingPreferences.value).toBe(false)
          expect(saveMock).toHaveBeenCalledTimes(1)
        }
      )
    }
  )

  it('returns false when replacement has no authenticated user', async () => {
    const sync = scope.run(runtime.usePreferencesSyncService)
    if (!sync) throw new Error('Expected a preferences sync instance')

    await expect(sync.replacePreferences()).resolves.toBe(false)
    expect(preferencesMocks.replace).not.toHaveBeenCalled()
  })

  it('returns false when a replacement fails after its session changes', async () => {
    const { settingsStore, sync } = await loadPreferences()
    const replacement = Promise.withResolvers<UserPreferences>()
    preferencesMocks.replace.mockReturnValueOnce(replacement.promise)
    settingsStore.updateSetting('postsPerPage', 50)
    await nextTick()
    const replacing = sync.replacePreferences()

    runtime.transitionAuthSessionScope('user-a')
    replacement.reject(new Error('Previous session replacement failed'))

    await expect(replacing).resolves.toBe(false)
    expect(settingsStore.settings.postsPerPage).toBe(50)
    expect(sync.isSavingPreferences.value).toBe(false)
  })

  it('returns true after resetting local preferences without an authenticated user', async () => {
    const settingsStore = runtime.useSettingsStore()
    const defaults = { ...settingsStore.settings }
    settingsStore.updateSetting('postsPerPage', 60)
    const sync = scope.run(runtime.usePreferencesSyncService)
    if (!sync) throw new Error('Expected a preferences sync instance')

    await expect(sync.resetPreferences()).resolves.toBe(true)

    expect(settingsStore.settings).toEqual(defaults)
    expect(preferencesMocks.reset).not.toHaveBeenCalled()
  })

  it('returns false when the reset session is already invalid', async () => {
    const { settingsStore, sync } = await loadPreferences()
    settingsStore.updateSetting('postsPerPage', 60)
    await nextTick()
    runtime.transitionAuthSessionScope(null)

    await expect(sync.resetPreferences()).resolves.toBe(false)

    expect(settingsStore.settings.postsPerPage).toBe(60)
    expect(preferencesMocks.reset).not.toHaveBeenCalled()
  })

  it.each(['success', 'failure'] as const)(
    'returns false after a reset settles with %s in a previous session',
    async (outcome) => {
      const { settingsStore, sync } = await loadPreferences()
      const response = Promise.withResolvers<void>()
      preferencesMocks.reset.mockReturnValueOnce(response.promise)
      settingsStore.updateSetting('postsPerPage', 60)
      await nextTick()
      const resetting = sync.resetPreferences()

      runtime.transitionAuthSessionScope('user-a')
      if (outcome === 'success') response.resolve()
      else response.reject(new Error('Previous session reset failed'))

      await expect(resetting).resolves.toBe(false)

      expect(settingsStore.settings.postsPerPage).toBe(60)
      expect(sync.isSavingPreferences.value).toBe(false)
    }
  )

  it.each([
    { setting: 'analyticsEnabled', remoteConsent: false },
    { setting: 'analyticsEnabled', remoteConsent: null },
    { setting: 'performanceCookiesEnabled', remoteConsent: false },
    { setting: 'performanceCookiesEnabled', remoteConsent: null },
  ] as const)(
    'preserves newly enabled $setting while loading remote consent $remoteConsent',
    async ({ setting, remoteConsent }) => {
      const { settingsStore, sync, response, defaultPreferences } = await startLoadWithConsent()
      if (setting === 'analyticsEnabled') settingsStore.setAnalyticsEnabled(true)
      else settingsStore.setPerformanceCookiesEnabled(true)
      response.resolve({
        posts_per_page: 40,
        show_hero_section: false,
        cookie_consent: remoteConsent,
        analytics_enabled: setting !== 'analyticsEnabled',
        performance_cookies_enabled: setting !== 'performanceCookiesEnabled',
      })
      await flushPromises()

      const expected = {
        ...defaultPreferences,
        posts_per_page: 40,
        show_hero_section: false,
        cookie_consent: true,
        analytics_enabled: setting === 'analyticsEnabled',
        performance_cookies_enabled: setting === 'performanceCookiesEnabled',
      }
      expect(settingsStore.exportPreferences()).toEqual(expected)
      expect(sync.hasLoadedPreferences.value).toBe(true)
      expect(sync.isLoadingPreferences.value).toBe(false)
      expect(preferencesMocks.update).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
      expect(preferencesMocks.update).toHaveBeenCalledWith(
        expected,
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      await vi.advanceTimersByTimeAsync(1000)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
    }
  )

  it.each([false, null] as const)(
    'accepts remote consent %s without later edits and does not save it again',
    async (remoteConsent) => {
      const { settingsStore, sync, response, defaultPreferences } = await startLoadWithConsent()
      response.resolve({
        posts_per_page: 40,
        show_hero_section: false,
        cookie_consent: remoteConsent,
        analytics_enabled: false,
        performance_cookies_enabled: false,
      })
      await flushPromises()

      expect(settingsStore.exportPreferences()).toEqual({
        ...defaultPreferences,
        posts_per_page: 40,
        show_hero_section: false,
        cookie_consent: remoteConsent,
      })
      expect(sync.hasLoadedPreferences.value).toBe(true)
      await vi.advanceTimersByTimeAsync(1000)
      expect(preferencesMocks.update).not.toHaveBeenCalled()
    }
  )

  it.each([
    { reply: 'included', consent: { cookie_consent: true } },
    { reply: 'omitted', consent: {} },
  ])('preserves consent revoked during loading when consent is $reply', async ({ consent }) => {
    const { settingsStore, response, defaultPreferences } = await startLoadWithConsent()
    settingsStore.setAnalyticsEnabled(true)
    settingsStore.setPerformanceCookiesEnabled(true)
    settingsStore.setCookieConsent(false)
    response.resolve({
      posts_per_page: 40,
      show_hero_section: false,
      analytics_enabled: true,
      performance_cookies_enabled: true,
      ...consent,
    })
    await flushPromises()

    const expected = {
      ...defaultPreferences,
      posts_per_page: 40,
      show_hero_section: false,
      cookie_consent: false,
    }
    expect(settingsStore.exportPreferences()).toEqual(expected)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
    expect(preferencesMocks.update).toHaveBeenCalledWith(
      expected,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(settingsStore.exportPreferences()).toEqual(expected)
    await vi.advanceTimersByTimeAsync(1000)
    expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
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
      const saved = await saving

      expect(saved).toBe(method === 'replacePreferences' ? false : undefined)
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

  it('preserves mixed edits through a successful reset and saves the final remote preferences once', async () => {
    const { settingsStore, sync } = await loadPreferences()
    const defaults = { ...settingsStore.settings }
    const defaultPreferences = settingsStore.exportPreferences()
    settingsStore.updateSetting('showHeroSection', false)
    settingsStore.updateSetting('postsPerPage', 40)
    settingsStore.setAppearancePreset('fluent-workspace')
    await nextTick()

    const completeReset = deferReset(sync)
    settingsStore.updateSetting('postsPerPage', 60)
    settingsStore.toggleSetting('enableSwipeNavigation')
    settingsStore.setAnimationIntensity('reduced')
    await consumeResetDebounce()
    await completeReset()

    const expected = {
      ...defaults,
      postsPerPage: 60,
      enableSwipeNavigation: false,
      animationIntensity: 'reduced',
    }
    expect(settingsStore.settings).toEqual(expected)
    expect(sync.isSavingPreferences.value).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
    expect(preferencesMocks.update).toHaveBeenCalledWith(
      { ...defaultPreferences, posts_per_page: 60 },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(settingsStore.settings).toEqual(expected)
    await vi.advanceTimersByTimeAsync(1000)
    expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
  })

  it('restores every default after a successful reset without later edits and does not save again', async () => {
    const { settingsStore, sync } = await loadPreferences()
    const defaults = { ...settingsStore.settings }
    settingsStore.$patch({
      settings: {
        showHeroSection: false,
        enableAnimations: false,
        enableSwipeNavigation: false,
        postsPerPage: 40,
        cookieConsent: true,
        analyticsEnabled: true,
        functionalCookiesEnabled: false,
        performanceCookiesEnabled: true,
        dataCollection: true,
        personalizedContent: true,
        defaultSort: 'popular',
        animationIntensity: 'reduced',
        postDetailViewMode: 'data',
        appearancePreset: 'fluent-workspace',
        appUpdateStrategy: 'prompt-only',
        homeQuickNavSide: 'left',
      },
    })
    await nextTick()

    const completeReset = deferReset(sync)
    await consumeResetDebounce()
    expect(await completeReset()).toBe(true)

    expect(settingsStore.settings).toEqual(defaults)
    expect(sync.isSavingPreferences.value).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
  })

  it('treats edits reverted to the reset baseline as no net change', async () => {
    const { settingsStore, sync } = await loadPreferences()
    const defaults = { ...settingsStore.settings }
    settingsStore.updateSetting('postsPerPage', 40)
    settingsStore.toggleSetting('enableSwipeNavigation')
    settingsStore.setAnimationIntensity('reduced')
    await nextTick()

    const completeReset = deferReset(sync)
    settingsStore.updateSetting('postsPerPage', 60)
    settingsStore.toggleSetting('enableSwipeNavigation')
    settingsStore.setAnimationIntensity('none')
    await nextTick()
    settingsStore.updateSetting('postsPerPage', 40)
    settingsStore.toggleSetting('enableSwipeNavigation')
    settingsStore.setAnimationIntensity('reduced')
    await consumeResetDebounce()
    await completeReset()

    expect(settingsStore.settings).toEqual(defaults)
    await vi.advanceTimersByTimeAsync(1000)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
  })

  it('preserves only local edits during a successful reset without an unnecessary remote save', async () => {
    const { settingsStore, sync } = await loadPreferences()
    const defaults = { ...settingsStore.settings }
    const completeReset = deferReset(sync)
    settingsStore.toggleSetting('enableSwipeNavigation')
    settingsStore.setAnimationIntensity('reduced')
    settingsStore.setHomeQuickNavSide('left')
    await consumeResetDebounce()
    await completeReset()

    expect(settingsStore.settings).toEqual({
      ...defaults,
      enableSwipeNavigation: false,
      animationIntensity: 'reduced',
      homeQuickNavSide: 'left',
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(preferencesMocks.update).not.toHaveBeenCalled()
  })

  it.each(['analyticsEnabled', 'performanceCookiesEnabled'] as const)(
    'preserves a newly enabled %s and its existing consent after a successful reset',
    async (setting) => {
      const { settingsStore, sync } = await loadPreferences()
      const defaults = { ...settingsStore.settings }
      const defaultPreferences = settingsStore.exportPreferences()
      settingsStore.setCookieConsent(true)
      await nextTick()

      const completeReset = deferReset(sync)
      if (setting === 'analyticsEnabled') settingsStore.setAnalyticsEnabled(true)
      else settingsStore.setPerformanceCookiesEnabled(true)
      await consumeResetDebounce()
      await completeReset()

      expect(settingsStore.settings).toEqual({ ...defaults, cookieConsent: true, [setting]: true })
      await vi.advanceTimersByTimeAsync(500)
      expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
      expect(preferencesMocks.update).toHaveBeenCalledWith(
        {
          ...defaultPreferences,
          cookie_consent: true,
          analytics_enabled: setting === 'analyticsEnabled',
          performance_cookies_enabled: setting === 'performanceCookiesEnabled',
        },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
    }
  )

  it('preserves revoked consent and disabled telemetry after a successful reset', async () => {
    const { settingsStore, sync } = await loadPreferences()
    const defaults = { ...settingsStore.settings }
    const defaultPreferences = settingsStore.exportPreferences()
    settingsStore.setAnalyticsEnabled(true)
    settingsStore.setPerformanceCookiesEnabled(true)
    await nextTick()

    const completeReset = deferReset(sync)
    settingsStore.setCookieConsent(false)
    await consumeResetDebounce()
    await completeReset()

    expect(settingsStore.settings).toEqual({ ...defaults, cookieConsent: false })
    await vi.advanceTimersByTimeAsync(500)
    expect(preferencesMocks.update).toHaveBeenCalledTimes(1)
    expect(preferencesMocks.update).toHaveBeenCalledWith(
      { ...defaultPreferences, cookie_consent: false },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
  })

  it.each([
    { intensity: 'none', toggleAfter: false, enabled: false },
    { intensity: 'normal', toggleAfter: true, enabled: false },
    { intensity: 'none', toggleAfter: true, enabled: true },
  ] as const)(
    'preserves the final animation pair $intensity/$enabled after a successful reset',
    async ({ intensity, toggleAfter, enabled }) => {
      const { settingsStore, sync } = await loadPreferences()
      const defaults = { ...settingsStore.settings }
      const defaultPreferences = settingsStore.exportPreferences()
      settingsStore.toggleSetting('enableAnimations')
      await nextTick()
      const baseline = settingsStore.exportPreferences()

      const completeReset = deferReset(sync)
      settingsStore.toggleSetting('enableAnimations')
      settingsStore.setAnimationIntensity(intensity)
      if (toggleAfter) settingsStore.toggleSetting('enableAnimations')
      await consumeResetDebounce()
      await completeReset()

      expect(settingsStore.settings).toEqual({
        ...defaults,
        animationIntensity: intensity,
        enableAnimations: enabled,
      })
      expect(settingsStore.exportPreferences()).toEqual(enabled ? defaultPreferences : baseline)
      await vi.advanceTimersByTimeAsync(500)
      const requestOptions = expect.objectContaining({ signal: expect.any(AbortSignal) })
      expect(preferencesMocks.update.mock.calls).toEqual(
        enabled ? [] : [[baseline, requestOptions]]
      )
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
      await resetting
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
})
