import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { effectScope, nextTick, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserPreferences } from '@/api/preferencesService'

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
      await saving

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
