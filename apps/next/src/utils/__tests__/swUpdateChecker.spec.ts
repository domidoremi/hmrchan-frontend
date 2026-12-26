import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { useToastStore } from '@/stores/toast'

import { resetUpdateBlockersForTest, setUpdateBlockerActive } from '../app-update/updateBlockers'

const mocks = vi.hoisted(() => {
  return {
    route: {
      value: {
        fullPath: '/explore',
        meta: {} as Record<string, unknown>,
      },
    },
    settingsStore: {
      settings: {
        appUpdateStrategy: 'public-idle-refresh' as
          'prompt-only' | 'public-idle-refresh' | 'aggressive-idle-refresh',
      },
    },
    toastStore: {
      info: vi.fn<ReturnType<typeof useToastStore>['info']>(() => 'toast-id'),
      success: vi.fn(),
      removeToast: vi.fn(),
    },
    reportClientEvent: vi.fn(),
    reportClientError: vi.fn(),
  }
})

vi.mock('@/router', () => ({
  default: {
    currentRoute: mocks.route,
  },
}))

vi.mock('@/stores', () => ({
  useSettingsStore: () => mocks.settingsStore,
  useToastStore: () => mocks.toastStore,
}))

vi.mock('@/utils/clientReporter', () => ({
  reportClientEvent: mocks.reportClientEvent,
  reportClientError: mocks.reportClientError,
}))

import * as swUpdateChecker from '../sw-update-checker'

interface MockWaitingWorker {
  scriptURL: string
  postMessage: ReturnType<typeof vi.fn>
}

interface MockRegistration extends Partial<Omit<ServiceWorkerRegistration, 'waiting' | 'update'>> {
  waiting: MockWaitingWorker | null
  update: ReturnType<typeof vi.fn>
}

class MockServiceWorkerContainer extends EventTarget {
  controller: { scriptURL: string } | null
  ready: Promise<ServiceWorkerRegistration>
  private readonly registration: MockRegistration

  constructor(registration: MockRegistration, controllerScriptUrl: string | null) {
    super()
    this.registration = registration
    this.controller = controllerScriptUrl ? { scriptURL: controllerScriptUrl } : null
    this.ready = Promise.resolve(registration as ServiceWorkerRegistration)
  }

  getRegistration = vi.fn(
    async (): Promise<ServiceWorkerRegistration | undefined> =>
      this.registration as ServiceWorkerRegistration
  )
}

let documentFocused = true
let activeElement: Element | null = null

function setRoute(fullPath: string, appUpdateMode?: 'auto' | 'prompt') {
  mocks.route.value = {
    fullPath,
    meta: appUpdateMode ? { appUpdateMode } : {},
  }
}

function configureDocument(options?: {
  visibilityState?: 'visible' | 'hidden'
  focused?: boolean
  activeElement?: Element | null
}) {
  documentFocused = options?.focused ?? true
  activeElement = options?.activeElement ?? null

  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: options?.visibilityState ?? 'visible',
  })
  Object.defineProperty(document, 'hasFocus', {
    configurable: true,
    value: () => documentFocused,
  })
  Object.defineProperty(document, 'activeElement', {
    configurable: true,
    get: () => activeElement,
  })
}

async function flushMicrotasks(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
}

async function prepareNativeActivation(controllerScriptUrl: string | null) {
  const registration: MockRegistration = {
    waiting: null,
    update: vi.fn().mockResolvedValue(undefined),
    active: {} as ServiceWorker,
    installing: null,
  }
  const serviceWorker = new MockServiceWorkerContainer(registration, controllerScriptUrl)
  const reloadSpy = vi.fn()
  vi.stubGlobal('navigator', { serviceWorker })
  swUpdateChecker.setReloadPageForSwActivationForTest(reloadSpy)
  swUpdateChecker.initSwUpdateChecker({ checkInterval: 60_000, showToast: true })
  await flushMicrotasks()
  return { serviceWorker, reloadSpy }
}

function notifyPeerActivationComplete() {
  window.dispatchEvent(
    new StorageEvent('storage', {
      key: '__hmrchan_app_update_message__',
      newValue: JSON.stringify({
        id: 'peer:activation-complete',
        payload: {
          type: 'activation-complete',
          senderTabId: 'peer-tab',
          timestamp: Date.now(),
          mode: 'auto',
        },
      }),
    })
  )
}

describe('sw-update-checker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetUpdateBlockersForTest()
    localStorage.clear()
    sessionStorage.clear()
    mocks.toastStore.info.mockReset()
    mocks.toastStore.info.mockReturnValue('toast-id')
    mocks.toastStore.success.mockReset()
    mocks.toastStore.removeToast.mockReset()
    mocks.reportClientEvent.mockReset()
    mocks.reportClientError.mockReset()
    mocks.settingsStore.settings.appUpdateStrategy = 'public-idle-refresh'
    configureDocument()
    setRoute('/explore', 'auto')
  })

  afterEach(() => {
    swUpdateChecker.disposeSwUpdateChecker()
    swUpdateChecker.setReloadPageForSwActivationForTest(null)
    resetUpdateBlockersForTest()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each(['container', 'ready'])(
    'allows a fresh initialization after blocked worker %s access',
    async (source) => {
      const denied = new DOMException('Worker storage unavailable', 'SecurityError')
      vi.stubGlobal('navigator', {
        get serviceWorker() {
          if (source === 'container') throw denied
          return {
            get ready() {
              throw denied
            },
          }
        },
      })
      expect(() => swUpdateChecker.initSwUpdateChecker()).not.toThrow()
      await flushMicrotasks()
      expect(mocks.reportClientError).toHaveBeenCalledWith(
        'sw.update.ready_failed',
        denied,
        undefined,
        { severity: 'warn' }
      )
      expect(localStorage.getItem('__hmrchan_app_update_leader__')).toBeNull()
      expect(vi.getTimerCount()).toBe(0)

      const { serviceWorker } = await prepareNativeActivation(null)
      expect(serviceWorker.getRegistration).toHaveBeenCalledOnce()
    }
  )

  it('does not claim leadership while waiting for the worker and retries after rejection', async () => {
    const pending = Promise.withResolvers<ServiceWorkerRegistration>()
    vi.stubGlobal('navigator', {
      serviceWorker: { ready: pending.promise, getRegistration: vi.fn() },
    })
    swUpdateChecker.initSwUpdateChecker()
    vi.advanceTimersByTime(16_000)
    expect.soft(localStorage.getItem('__hmrchan_app_update_leader__')).toBeNull()
    expect.soft(vi.getTimerCount()).toBe(0)
    pending.reject(new Error('Registration unavailable'))
    await flushMicrotasks()
    expect(mocks.reportClientError).toHaveBeenCalledOnce()

    const { serviceWorker } = await prepareNativeActivation(null)
    expect(serviceWorker.getRegistration).toHaveBeenCalledOnce()
  })

  it('ignores readiness failures from a disposed checker after restart', async () => {
    const pending = Promise.withResolvers<ServiceWorkerRegistration>()
    vi.stubGlobal('navigator', {
      serviceWorker: { ready: pending.promise, getRegistration: vi.fn() },
    })
    swUpdateChecker.initSwUpdateChecker()
    swUpdateChecker.disposeSwUpdateChecker()
    const { serviceWorker } = await prepareNativeActivation(null)
    pending.reject(new Error('Stale worker'))
    await flushMicrotasks()
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(serviceWorker.getRegistration).toHaveBeenCalledTimes(2)
    expect(mocks.reportClientError).not.toHaveBeenCalled()
  })

  it('detaches the original worker and cancels pending reload if container access is lost', async () => {
    const scriptURL = 'https://momichan.com/sw.js'
    const { serviceWorker, reloadSpy } = await prepareNativeActivation(scriptURL)
    const remove = vi.spyOn(serviceWorker, 'removeEventListener')
    serviceWorker.controller = { scriptURL }
    serviceWorker.dispatchEvent(new Event('controllerchange'))
    vi.stubGlobal('navigator', {
      get serviceWorker() {
        throw new DOMException('Worker storage unavailable', 'SecurityError')
      },
    })
    try {
      expect(() => swUpdateChecker.disposeSwUpdateChecker()).not.toThrow()
    } finally {
      vi.stubGlobal('navigator', { serviceWorker })
    }
    expect(remove).toHaveBeenCalledWith('controllerchange', expect.any(Function))
    expect(localStorage.getItem('__hmrchan_app_update_leader__')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(20_000)
    expect(reloadSpy).not.toHaveBeenCalled()
  })

  it('shows a prompt toast on protected routes instead of auto activating', async () => {
    setRoute('/login', 'prompt')

    const waitingWorker: MockWaitingWorker = {
      scriptURL: 'https://momichan.com/sw-v2.js',
      postMessage: vi.fn(),
    }
    const registration: MockRegistration = {
      waiting: waitingWorker,
      update: vi.fn().mockResolvedValue(undefined),
      active: {} as ServiceWorker,
      installing: null,
    }
    const serviceWorker = new MockServiceWorkerContainer(
      registration,
      'https://momichan.com/sw-v1.js'
    )

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        serviceWorker,
      },
    })

    swUpdateChecker.initSwUpdateChecker({
      checkInterval: 60_000,
      showToast: true,
    })
    await flushMicrotasks()

    expect(registration.update).toHaveBeenCalledTimes(1)
    expect(waitingWorker.postMessage).not.toHaveBeenCalled()
    expect(mocks.toastStore.info).toHaveBeenCalledTimes(1)
  })

  it('reloads an idle page when an existing controller changes without a waiting request', async () => {
    const scriptUrl = 'https://momichan.com/sw.js'
    const { serviceWorker, reloadSpy } = await prepareNativeActivation(scriptUrl)
    vi.advanceTimersByTime(15_000)

    serviceWorker.controller = { scriptURL: scriptUrl }
    serviceWorker.dispatchEvent(new Event('controllerchange'))
    expect(reloadSpy).toHaveBeenCalledTimes(1)

    serviceWorker.dispatchEvent(new Event('controllerchange'))
    expect(reloadSpy).toHaveBeenCalledTimes(1)
  })

  it.each(['before', 'after'] as const)(
    'keeps the idle reload when peer activation completes %s the local controller change',
    async (order) => {
      const scriptUrl = 'https://momichan.com/sw.js'
      const { serviceWorker, reloadSpy } = await prepareNativeActivation(scriptUrl)
      if (order === 'before') notifyPeerActivationComplete()

      serviceWorker.controller = { scriptURL: scriptUrl }
      serviceWorker.dispatchEvent(new Event('controllerchange'))
      vi.advanceTimersByTime(5_000)
      if (order === 'after') notifyPeerActivationComplete()

      vi.advanceTimersByTime(9_999)
      expect(reloadSpy).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(reloadSpy).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(20_000)
      expect(reloadSpy).toHaveBeenCalledTimes(1)
    }
  )

  it('does not reload on the first native controller claim', async () => {
    const { serviceWorker, reloadSpy } = await prepareNativeActivation(null)
    vi.advanceTimersByTime(15_000)

    serviceWorker.controller = { scriptURL: 'https://momichan.com/sw.js' }
    serviceWorker.dispatchEvent(new Event('controllerchange'))
    vi.advanceTimersByTime(20_000)

    expect(reloadSpy).not.toHaveBeenCalled()
    expect(mocks.reportClientEvent).not.toHaveBeenCalledWith(
      'sw.update.activated',
      expect.anything()
    )
  })

  it('does not let an outdated update check release a newer check lock', async () => {
    const updateResolvers: Array<() => void> = []
    const registration: MockRegistration = {
      waiting: null,
      update: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            updateResolvers.push(resolve)
          })
      ),
      active: {} as ServiceWorker,
      installing: null,
    }
    const serviceWorker = new MockServiceWorkerContainer(registration, 'https://momichan.com/sw.js')
    vi.stubGlobal('navigator', { serviceWorker })

    swUpdateChecker.initSwUpdateChecker({ checkInterval: 60_000, showToast: true })
    await flushMicrotasks()
    expect(registration.update).toHaveBeenCalledTimes(1)

    swUpdateChecker.disposeSwUpdateChecker()
    swUpdateChecker.initSwUpdateChecker({ checkInterval: 60_000, showToast: true })
    await flushMicrotasks()
    expect(registration.update).toHaveBeenCalledTimes(2)

    updateResolvers[0]?.()
    await flushMicrotasks()
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(registration.update).toHaveBeenCalledTimes(2)

    updateResolvers[1]?.()
    await flushMicrotasks()
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(registration.update).toHaveBeenCalledTimes(3)
    updateResolvers[2]?.()
    await flushMicrotasks()
  })

  it.each([
    { name: 'a draft blocker', routeMode: 'auto', strategy: 'public-idle-refresh', blocker: true },
    {
      name: 'a protected page',
      routeMode: 'prompt',
      strategy: 'public-idle-refresh',
      blocker: false,
    },
    {
      name: 'the prompt-only preference',
      routeMode: 'auto',
      strategy: 'prompt-only',
      blocker: false,
    },
  ] as const)('keeps $name protected after a native controller change', async (scenario) => {
    setRoute('/explore', scenario.routeMode)
    mocks.settingsStore.settings.appUpdateStrategy = scenario.strategy
    if (scenario.blocker) setUpdateBlockerActive('discussion-composer:create', true)
    const scriptUrl = 'https://momichan.com/sw.js'
    const { serviceWorker, reloadSpy } = await prepareNativeActivation(scriptUrl)
    vi.advanceTimersByTime(15_000)

    serviceWorker.controller = { scriptURL: scriptUrl }
    serviceWorker.dispatchEvent(new Event('controllerchange'))
    notifyPeerActivationComplete()
    vi.advanceTimersByTime(20_000)

    expect(reloadSpy).not.toHaveBeenCalled()
    expect(mocks.toastStore.info).toHaveBeenCalledWith(
      expect.any(String),
      6000,
      expect.objectContaining({ title: expect.any(String) })
    )
  })

  it('auto activates on auto routes and reloads after the idle window', async () => {
    const waitingWorker: MockWaitingWorker = {
      scriptURL: 'https://momichan.com/sw-v2.js',
      postMessage: vi.fn(),
    }
    const registration: MockRegistration = {
      waiting: waitingWorker,
      update: vi.fn().mockResolvedValue(undefined),
      active: {} as ServiceWorker,
      installing: null,
    }
    const serviceWorker = new MockServiceWorkerContainer(
      registration,
      'https://momichan.com/sw-v1.js'
    )
    const reloadSpy = vi.fn()

    swUpdateChecker.setReloadPageForSwActivationForTest(reloadSpy)
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        serviceWorker,
      },
    })

    swUpdateChecker.initSwUpdateChecker({
      checkInterval: 60_000,
      showToast: true,
    })
    await flushMicrotasks()

    expect(waitingWorker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    expect(mocks.toastStore.info).not.toHaveBeenCalled()

    serviceWorker.controller = { scriptURL: waitingWorker.scriptURL }
    serviceWorker.dispatchEvent(new Event('controllerchange'))

    vi.advanceTimersByTime(14_999)
    expect(reloadSpy).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(reloadSpy).toHaveBeenCalledTimes(1)
  })

  it('cancels auto reload and degrades to a toast when a blocker appears', async () => {
    const waitingWorker: MockWaitingWorker = {
      scriptURL: 'https://momichan.com/sw-v3.js',
      postMessage: vi.fn(),
    }
    const registration: MockRegistration = {
      waiting: waitingWorker,
      update: vi.fn().mockResolvedValue(undefined),
      active: {} as ServiceWorker,
      installing: null,
    }
    const serviceWorker = new MockServiceWorkerContainer(
      registration,
      'https://momichan.com/sw-v2.js'
    )
    const reloadSpy = vi.fn()

    swUpdateChecker.setReloadPageForSwActivationForTest(reloadSpy)
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        serviceWorker,
      },
    })

    swUpdateChecker.initSwUpdateChecker({
      checkInterval: 60_000,
      showToast: true,
    })
    await flushMicrotasks()

    serviceWorker.controller = { scriptURL: waitingWorker.scriptURL }
    serviceWorker.dispatchEvent(new Event('controllerchange'))
    setUpdateBlockerActive('discussion-composer:create', true)
    await flushMicrotasks()

    vi.advanceTimersByTime(20_000)

    expect(reloadSpy).not.toHaveBeenCalled()
    expect(mocks.toastStore.info).toHaveBeenCalledWith(
      expect.stringContaining('active'),
      6000,
      expect.objectContaining({
        title: expect.any(String),
      })
    )
  })

  it('manual update on protected pages activates without forcing a reload', async () => {
    setRoute('/contact', 'prompt')

    const waitingWorker: MockWaitingWorker = {
      scriptURL: 'https://momichan.com/sw-v4.js',
      postMessage: vi.fn(),
    }
    const registration: MockRegistration = {
      waiting: waitingWorker,
      update: vi.fn().mockResolvedValue(undefined),
      active: {} as ServiceWorker,
      installing: null,
    }
    const serviceWorker = new MockServiceWorkerContainer(
      registration,
      'https://momichan.com/sw-v3.js'
    )
    const reloadSpy = vi.fn()

    swUpdateChecker.setReloadPageForSwActivationForTest(reloadSpy)
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        serviceWorker,
      },
    })

    swUpdateChecker.initSwUpdateChecker({
      checkInterval: 60_000,
      showToast: true,
    })
    await flushMicrotasks()

    const toastOptions = mocks.toastStore.info.mock.calls[0]?.[2]
    toastOptions?.action?.onClick()
    await flushMicrotasks()

    expect(waitingWorker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })

    serviceWorker.controller = { scriptURL: waitingWorker.scriptURL }
    serviceWorker.dispatchEvent(new Event('controllerchange'))

    expect(reloadSpy).not.toHaveBeenCalled()
    expect(mocks.toastStore.success).toHaveBeenCalledTimes(1)
  })

  async function prepareManualUpdate() {
    setRoute('/contact', 'prompt')
    const waitingWorker: MockWaitingWorker = {
      scriptURL: 'https://momichan.com/sw-v5.js',
      postMessage: vi.fn(),
    }
    const registration: MockRegistration = {
      waiting: waitingWorker,
      update: vi.fn().mockResolvedValue(undefined),
      active: {} as ServiceWorker,
      installing: null,
    }
    const serviceWorker = new MockServiceWorkerContainer(
      registration,
      'https://momichan.com/sw-v4.js'
    )
    vi.stubGlobal('navigator', { serviceWorker })
    swUpdateChecker.initSwUpdateChecker({ checkInterval: 60_000, showToast: true })
    await flushMicrotasks()
    const action = mocks.toastStore.info.mock.calls[0]?.[2]?.action
    if (!action) throw new Error('Expected a manual update action')
    return { serviceWorker, registration, waitingWorker, action }
  }

  it.each([
    { step: 'lookup', timeout: 5_000 },
    { step: 'update', timeout: 30_000 },
  ])('releases a stalled background $step and ignores late results', async ({ step, timeout }) => {
    const { serviceWorker, registration, waitingWorker } = await prepareManualUpdate()
    const stalled = Promise.withResolvers<ServiceWorkerRegistration>()
    if (step === 'lookup') serviceWorker.getRegistration.mockReturnValueOnce(stalled.promise)
    else registration.update.mockReturnValueOnce(stalled.promise)
    const visibilityCheck = async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await flushMicrotasks()
    }
    await visibilityCheck()
    await vi.advanceTimersByTimeAsync(timeout - 1)
    await visibilityCheck()
    expect(serviceWorker.getRegistration).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    const replacement = Promise.withResolvers<ServiceWorkerRegistration>()
    serviceWorker.getRegistration.mockReturnValueOnce(replacement.promise)
    await visibilityCheck()
    expect(serviceWorker.getRegistration).toHaveBeenCalledTimes(3)
    expect(mocks.reportClientError).toHaveBeenCalledWith(
      'sw.update.check_failed',
      expect.objectContaining({ name: 'TimeoutError' })
    )

    const next = { scriptURL: waitingWorker.scriptURL, postMessage: vi.fn() }
    registration.waiting = next
    const calls = registration.update.mock.calls.length
    stalled.resolve(await serviceWorker.ready)
    await flushMicrotasks()
    await visibilityCheck()
    expect(serviceWorker.getRegistration).toHaveBeenCalledTimes(3)
    expect(registration.update).toHaveBeenCalledTimes(calls)
    expect(mocks.toastStore.info).toHaveBeenCalledOnce()
    replacement.resolve(await serviceWorker.ready)
    await flushMicrotasks()
    expect(mocks.toastStore.info).toHaveBeenCalledTimes(2)
  })

  it('allows retry after a manual lookup timeout without activating a late result', async () => {
    const { serviceWorker, waitingWorker, action } = await prepareManualUpdate()
    const lookup = Promise.withResolvers<ServiceWorkerRegistration>()
    serviceWorker.getRegistration.mockReturnValueOnce(lookup.promise)
    const failed = vi.fn()
    const request = Promise.resolve(action.onClick()).catch(failed)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ name: 'TimeoutError' }))
    lookup.resolve(await serviceWorker.ready)
    await request
    expect(waitingWorker.postMessage).not.toHaveBeenCalled()
    expect(mocks.toastStore.removeToast).not.toHaveBeenCalled()
    await action.onClick()
    expect(waitingWorker.postMessage).toHaveBeenCalledOnce()
  })

  it('settles pending lookups and removes deadlines when disposed', async () => {
    const { serviceWorker, action } = await prepareManualUpdate()
    const lookup = Promise.withResolvers<ServiceWorkerRegistration>()
    serviceWorker.getRegistration.mockReturnValue(lookup.promise)
    document.dispatchEvent(new Event('visibilitychange'))
    const done = vi.fn()
    void Promise.resolve(action.onClick()).then(done)
    swUpdateChecker.disposeSwUpdateChecker()
    await flushMicrotasks()
    expect(vi.getTimerCount()).toBe(0)
    expect(done).toHaveBeenCalledOnce()
    expect(mocks.reportClientError).not.toHaveBeenCalled()
  })

  it('ignores an in-flight manual update after restarting the checker', async () => {
    const { serviceWorker, waitingWorker, action } = await prepareManualUpdate()
    const pending = Promise.withResolvers<ServiceWorkerRegistration>()
    serviceWorker.getRegistration.mockReturnValueOnce(pending.promise)
    const request = action.onClick()
    expect(serviceWorker.getRegistration).toHaveBeenCalledTimes(2)
    swUpdateChecker.disposeSwUpdateChecker()
    swUpdateChecker.initSwUpdateChecker()
    await flushMicrotasks()
    expect(mocks.toastStore.info).toHaveBeenCalledTimes(2)
    pending.resolve(await serviceWorker.ready)
    await request
    expect(waitingWorker.postMessage).not.toHaveBeenCalled()
    await mocks.toastStore.info.mock.calls[1]?.[2]?.action?.onClick()
    expect(waitingWorker.postMessage).toHaveBeenCalledOnce()
  })

  it.each(['missing', 'replacement'])(
    'ignores an old manual lookup returning %s after a new prompt appears',
    async (result) => {
      const { registration, serviceWorker, waitingWorker, action } = await prepareManualUpdate()
      const lookup = Promise.withResolvers<ServiceWorkerRegistration | undefined>()
      serviceWorker.getRegistration.mockReturnValueOnce(lookup.promise)
      const firstClick = action.onClick()
      registration.waiting = null
      document.dispatchEvent(new Event('visibilitychange'))
      await flushMicrotasks()
      const next = { scriptURL: waitingWorker.scriptURL, postMessage: vi.fn() }
      registration.waiting = next
      mocks.toastStore.info.mockReturnValueOnce('next-toast')
      document.dispatchEvent(new Event('visibilitychange'))
      await flushMicrotasks()
      expect(mocks.toastStore.info).toHaveBeenCalledTimes(2)

      lookup.resolve(result === 'missing' ? undefined : await serviceWorker.ready)
      await firstClick
      expect(next.postMessage).not.toHaveBeenCalled()
      expect(mocks.toastStore.removeToast).toHaveBeenCalledExactlyOnceWith('toast-id')
      await mocks.toastStore.info.mock.calls[1]?.[2]?.action?.onClick()
      expect(next.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
    }
  )

  it.each(['background', 'click'])(
    'replaces a prompt when a different worker reuses the same script URL (%s)',
    async (source) => {
      const { registration, waitingWorker, action } = await prepareManualUpdate()
      const next = { scriptURL: waitingWorker.scriptURL, postMessage: vi.fn() }
      registration.waiting = next
      if (source === 'background') document.dispatchEvent(new Event('visibilitychange'))
      else await action.onClick()
      await flushMicrotasks()
      expect(next.postMessage).not.toHaveBeenCalled()
      expect(mocks.toastStore.removeToast).toHaveBeenCalledOnce()
      expect(mocks.toastStore.info).toHaveBeenCalledTimes(2)
      await action.onClick()
      expect(next.postMessage).not.toHaveBeenCalled()
      await mocks.toastStore.info.mock.calls[1]?.[2]?.action?.onClick()
      expect(next.postMessage).toHaveBeenCalledOnce()
    }
  )

  it('does not prompt again while the confirmed worker is still waiting', async () => {
    const { waitingWorker, action } = await prepareManualUpdate()
    await action.onClick()
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(waitingWorker.postMessage).toHaveBeenCalledOnce()
    expect(mocks.toastStore.info).toHaveBeenCalledOnce()
  })

  it.each(['prompt', 'auto'] as const)(
    'allows a replacement worker at the same URL while activation is pending (%s)',
    async (mode) => {
      const { registration, waitingWorker, action } = await prepareManualUpdate()
      await action.onClick()
      const next = { scriptURL: waitingWorker.scriptURL, postMessage: vi.fn() }
      registration.waiting = next
      if (mode === 'auto') setRoute('/explore', 'auto')
      document.dispatchEvent(new Event('visibilitychange'))
      await flushMicrotasks()
      expect(next.postMessage).toHaveBeenCalledTimes(mode === 'prompt' ? 0 : 1)
      expect(mocks.toastStore.info).toHaveBeenCalledTimes(mode === 'prompt' ? 2 : 1)
      if (mode === 'prompt') {
        await mocks.toastStore.info.mock.calls[1]?.[2]?.action?.onClick()
      }
      expect(waitingWorker.postMessage).toHaveBeenCalledOnce()
      expect(next.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
    }
  )

  it('does not activate an old ready worker after unregistration', async () => {
    const { serviceWorker, waitingWorker, action } = await prepareManualUpdate()
    serviceWorker.getRegistration.mockResolvedValueOnce(undefined)
    await action.onClick()
    expect(waitingWorker.postMessage).not.toHaveBeenCalled()
    expect(mocks.toastStore.removeToast).toHaveBeenCalledExactlyOnceWith('toast-id')
  })

  it.each(['unregistered', 'inactive', 'no waiting worker'])(
    'withdraws a stale prompt on a background check (%s) and can prompt again',
    async (state) => {
      const { serviceWorker, registration, waitingWorker } = await prepareManualUpdate()
      if (state === 'unregistered') serviceWorker.getRegistration.mockResolvedValueOnce(undefined)
      else registration.waiting = null
      if (state === 'inactive') Object.assign(registration, { active: null })
      document.dispatchEvent(new Event('visibilitychange'))
      await flushMicrotasks()
      expect(registration.update).toHaveBeenCalledTimes(state === 'no waiting worker' ? 2 : 1)
      expect(mocks.toastStore.removeToast).toHaveBeenCalledExactlyOnceWith('toast-id')
      expect(waitingWorker.postMessage).not.toHaveBeenCalled()

      registration.waiting = waitingWorker
      document.dispatchEvent(new Event('visibilitychange'))
      await flushMicrotasks()
      expect(mocks.toastStore.info).toHaveBeenCalledTimes(2)
    }
  )

  it('allows a new prompt when the waiting worker disappeared before the click', async () => {
    const { registration, waitingWorker, action } = await prepareManualUpdate()
    registration.waiting = null
    await action.onClick()
    expect(mocks.toastStore.removeToast).toHaveBeenCalledWith('toast-id')
    expect(waitingWorker.postMessage).not.toHaveBeenCalled()

    registration.waiting = waitingWorker
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(mocks.toastStore.info).toHaveBeenCalledTimes(2)
  })

  it('keeps the update prompt retryable when the activation message fails', async () => {
    const { waitingWorker, action } = await prepareManualUpdate()
    waitingWorker.postMessage.mockImplementationOnce(() => {
      throw new DOMException('Worker unavailable', 'InvalidStateError')
    })

    await expect(action.onClick()).rejects.toThrow('Worker unavailable')
    expect(mocks.toastStore.removeToast).not.toHaveBeenCalled()
    expect(mocks.reportClientEvent).not.toHaveBeenCalledWith(
      'sw.update.waiting_manual_activated',
      expect.anything()
    )

    await action.onClick()
    expect(waitingWorker.postMessage).toHaveBeenCalledTimes(2)
    expect(waitingWorker.postMessage).toHaveBeenLastCalledWith({ type: 'SKIP_WAITING' })
    expect(mocks.toastStore.removeToast).toHaveBeenCalledWith('toast-id')
  })

  it('lets the toast handle a failed registration lookup and retry the update', async () => {
    const { serviceWorker, waitingWorker, action } = await prepareManualUpdate()
    serviceWorker.getRegistration.mockRejectedValueOnce(new Error('Registration unavailable'))
    await expect(action.onClick()).rejects.toThrow('Registration unavailable')
    expect(waitingWorker.postMessage).not.toHaveBeenCalled()
    expect(mocks.toastStore.removeToast).not.toHaveBeenCalled()
    await action.onClick()
    expect(waitingWorker.postMessage).toHaveBeenCalledOnce()
  })
})
