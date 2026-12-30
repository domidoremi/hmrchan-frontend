import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'

const runtime = vi.hoisted(() => ({
  app: { config: {}, directive: vi.fn(), use: vi.fn(), mount: vi.fn() },
  store: {
    settings: {
      cookieConsent: true as boolean | null,
      analyticsEnabled: true,
      performanceCookiesEnabled: true,
    },
  },
  scopes: [] as Array<{ stop(): void }>,
  listeners: [] as Array<{
    type: string
    listener: EventListenerOrEventListenerObject
    options: boolean | AddEventListenerOptions | undefined
  }>,
  hostAllowed: true,
  initPerformance: vi.fn(),
  disposePerformance: vi.fn(),
  scheduleTask: vi.fn(),
  reportError: vi.fn(),
  reportEvent: vi.fn(),
}))

vi.mock('vue', async (importOriginal) => {
  const vue = await importOriginal<typeof import('vue')>()
  return {
    ...vue,
    createApp: () => runtime.app,
    watch: (...args: Parameters<typeof vue.watch>) => {
      const scope = vue.effectScope()
      runtime.scopes.push(scope)
      return scope.run(() => vue.watch(...args))
    },
  }
})
vi.mock('pinia', () => ({ createPinia: () => ({ use: vi.fn() }) }))
vi.mock('pinia-plugin-persistedstate', () => ({ createPersistedState: vi.fn() }))
vi.mock('../App.vue', () => ({ default: {} }))
vi.mock('../router', () => ({
  default: {
    onError: vi.fn(),
    isReady: async () => undefined,
    currentRoute: { value: { name: 'home' } },
  },
}))
vi.mock('../i18n', () => ({ default: {}, preloadActiveLocale: async () => undefined }))
vi.mock('../stores/settings', () => ({ useSettingsStore: () => runtime.store }))
vi.mock('../utils/optionalStorage', () => ({ optionalLocalStorage: {} }))
vi.mock('../utils/chunkReloadGuard', () => ({
  createChunkReloadGuard: () => ({ canReload: () => false, dispose: vi.fn() }),
  installChunkRecovery: () => ({ recover: vi.fn(), dispose: vi.fn() }),
}))
vi.mock('../utils/clientReporter', () => ({
  reportClientError: runtime.reportError,
  reportClientEvent: runtime.reportEvent,
}))
vi.mock('../directives/clickOutside', () => ({ default: {} }))
vi.mock('../services/authSessionScope', () => ({
  captureAuthSessionSnapshot: vi.fn(),
  isAuthSessionSnapshotCurrent: vi.fn(),
}))
vi.mock('../services/authSurface', () => ({
  useAuthSurface: () => ({ user: { value: null }, isAuthenticated: { value: false } }),
  ensureAuthStoreLoaded: vi.fn(),
}))
vi.mock('../utils/consoleGuard', () => ({ initConsoleGuard: () => vi.fn() }))
vi.mock('../utils/frameGuard', () => ({ initFrameGuard: vi.fn() }))
vi.mock('../security/runtimeIntegrityGuard', () => ({ initRuntimeIntegrityGuard: () => vi.fn() }))
vi.mock('../utils/consoleFilter', () => ({
  initConsoleFilter: vi.fn(),
  disposeConsoleFilter: vi.fn(),
}))
vi.mock('../utils/lastPointer', () => ({
  initLastPointerTracker: vi.fn(),
  disposeLastPointerTracker: vi.fn(),
}))
vi.mock('../utils/fingerprint', () => ({ initFingerprint: vi.fn() }))
vi.mock('../utils/performanceMonitor', () => ({
  initPerformanceMonitoring: runtime.initPerformance,
  disposePerformanceMonitoring: runtime.disposePerformance,
}))
vi.mock('../utils/modernAPIs', () => ({ scheduleTask: runtime.scheduleTask }))
vi.mock('../utils/runtimeHost', () => ({
  shouldEnableCloudflareAnalytics: () => runtime.hostAllowed,
}))
vi.mock('../utils/prefetch', () => ({
  disposePrefetch: vi.fn(),
  prefetchCriticalRoutes: vi.fn(),
  setupHoverPrefetch: vi.fn(),
}))

const beaconScripts = () => document.querySelectorAll('script[data-cf-beacon]')

async function boot(): Promise<void> {
  await import('../main')
  await nextTick()
  expect(runtime.app.mount).toHaveBeenCalledExactlyOnceWith('#app-root')
  expect(console.error).not.toHaveBeenCalled()
  expect(runtime.reportError).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubEnv('PROD', true)
  vi.stubEnv('DEV', false)
  vi.stubEnv('VITE_ENABLE_CF_BEACON', 'true')
  vi.stubEnv('VITE_CF_BEACON_TOKEN', ' synthetic-public-beacon-token ')
  runtime.store.settings = reactive({
    cookieConsent: true as boolean | null,
    analyticsEnabled: true,
    performanceCookiesEnabled: true,
  })
  runtime.hostAllowed = true
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const addEventListener = window.addEventListener.bind(window)
  vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
    runtime.listeners.push({ type, listener, options })
    addEventListener(type, listener, options)
  })
})

afterEach(() => {
  for (const scope of runtime.scopes.splice(0)) scope.stop()
  for (const { type, listener, options } of runtime.listeners.splice(0)) {
    window.removeEventListener(type, listener, options)
  }
  for (const script of beaconScripts()) script.remove()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('main analytics initialization', () => {
  it('initializes restored consent before deferred startup tasks run', async () => {
    await boot()

    expect(beaconScripts()).toHaveLength(1)
    expect(beaconScripts()[0]?.getAttribute('data-cf-beacon')).toBe(
      JSON.stringify({ token: 'synthetic-public-beacon-token' })
    )
    expect(runtime.reportEvent).toHaveBeenCalledExactlyOnceWith('analytics.cloudflare.injected')
    expect(runtime.initPerformance).toHaveBeenCalledOnce()
    expect(runtime.disposePerformance).not.toHaveBeenCalled()
  })

  it.each([
    ['disabled beacon', 'VITE_ENABLE_CF_BEACON', 'false'],
    ['missing token', 'VITE_CF_BEACON_TOKEN', '   '],
  ])('still initializes performance with restored consent and %s', async (_label, key, value) => {
    vi.stubEnv(key, value)
    await boot()

    expect(beaconScripts()).toHaveLength(0)
    expect(runtime.reportEvent).not.toHaveBeenCalled()
    expect(runtime.initPerformance).toHaveBeenCalledOnce()
  })

  it('does not inject a beacon on an excluded runtime host', async () => {
    runtime.hostAllowed = false
    await boot()

    expect(beaconScripts()).toHaveLength(0)
    expect(runtime.initPerformance).toHaveBeenCalledOnce()
  })

  it('does not inject a beacon outside production', async () => {
    vi.stubEnv('PROD', false)
    await boot()

    expect(beaconScripts()).toHaveLength(0)
    expect(runtime.initPerformance).toHaveBeenCalledOnce()
  })

  it.each([null, false])(
    'does not enable analytics or performance with consent %s',
    async (consent) => {
      runtime.store.settings.cookieConsent = consent
      await boot()

      expect(beaconScripts()).toHaveLength(0)
      expect(runtime.initPerformance).not.toHaveBeenCalled()
      expect(runtime.disposePerformance).toHaveBeenCalledOnce()
    }
  )

  it('can initialize performance without enabling analytics', async () => {
    runtime.store.settings.analyticsEnabled = false
    await boot()

    expect(beaconScripts()).toHaveLength(0)
    expect(runtime.initPerformance).toHaveBeenCalledOnce()
  })

  it('applies later consent changes without duplicate beacons or remounting', async () => {
    runtime.store.settings.cookieConsent = null
    await boot()

    runtime.store.settings.cookieConsent = true
    await nextTick()
    expect(beaconScripts()).toHaveLength(1)
    expect(runtime.initPerformance).toHaveBeenCalledOnce()

    runtime.store.settings.performanceCookiesEnabled = false
    await nextTick()
    expect(beaconScripts()).toHaveLength(1)
    expect(runtime.reportEvent).toHaveBeenCalledTimes(1)

    runtime.store.settings.cookieConsent = false
    await nextTick()
    expect(beaconScripts()).toHaveLength(0)

    runtime.store.settings.cookieConsent = true
    await nextTick()
    expect(beaconScripts()).toHaveLength(1)
    expect(runtime.reportEvent).toHaveBeenCalledTimes(2)
    expect(runtime.app.mount).toHaveBeenCalledTimes(1)
    expect(runtime.initPerformance).toHaveBeenCalledTimes(1)
    expect(console.error).not.toHaveBeenCalled()
    expect(runtime.reportError).not.toHaveBeenCalled()
  })
})
