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

  getRegistration = vi.fn(async () => this.registration as ServiceWorkerRegistration)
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
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

async function prepareNativeActivation(
  controllerScriptUrl: string | null,
  waitingWorker: MockWaitingWorker | null = null
) {
  const registration: MockRegistration = {
    waiting: waitingWorker,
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
  return { serviceWorker, registration, reloadSpy }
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

  it('initializes and disposes update checking when localStorage access is denied', async () => {
    const failure = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage access denied', 'SecurityError')
    })
    try {
      setRoute('/login', 'prompt')
      const waitingWorker: MockWaitingWorker = {
        scriptURL: 'https://momichan.com/sw-v2.js',
        postMessage: vi.fn(),
      }
      const { serviceWorker } = await prepareNativeActivation(
        'https://momichan.com/sw-v1.js',
        waitingWorker
      )
      expect(serviceWorker.getRegistration).toHaveBeenCalled()
      expect(mocks.toastStore.info).toHaveBeenCalledTimes(1)
      expect(waitingWorker.postMessage).not.toHaveBeenCalled()
      expect(() => swUpdateChecker.disposeSwUpdateChecker()).not.toThrow()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      failure.mockRestore()
    }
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

  it('keeps a failed update available for retry and only announces a successful dispatch', async () => {
    setRoute('/contact', 'prompt')
    const worker = { scriptURL: '/sw.js', postMessage: vi.fn() }
    const { serviceWorker } = await prepareNativeActivation('/sw.js', worker)
    const activate = mocks.toastStore.info.mock.calls[0]![2]!.action!.onClick
    let failLookup!: (error: Error) => void
    serviceWorker.getRegistration.mockReturnValueOnce(
      new Promise((_, reject) => {
        failLookup = reject
      })
    )
    const firstAttempt = activate()
    expect(firstAttempt).toBeInstanceOf(Promise)
    failLookup(new Error('Registration unavailable'))
    await expect(firstAttempt).rejects.toThrow('Registration unavailable')
    expect(worker.postMessage).not.toHaveBeenCalled()

    worker.postMessage.mockImplementationOnce(() => {
      throw new DOMException('Worker unavailable', 'InvalidStateError')
    })
    await expect(activate()).rejects.toThrow('Worker unavailable')
    expect(mocks.toastStore.removeToast).not.toHaveBeenCalled()
    expect(mocks.reportClientEvent).not.toHaveBeenCalledWith(
      'sw.update.waiting_manual_activated',
      expect.anything()
    )

    await activate()
    await activate()
    expect(worker.postMessage).toHaveBeenCalledTimes(2)
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'SKIP_WAITING' })
    expect(mocks.toastStore.removeToast).not.toHaveBeenCalled()
    expect(mocks.reportClientEvent).toHaveBeenCalledWith(
      'sw.update.waiting_manual_activated',
      expect.objectContaining({ scriptUrl: '/sw.js' })
    )
  })

  it('requires a new confirmation when a different worker waits at the same URL', async () => {
    setRoute('/contact', 'prompt')
    const original = { scriptURL: '/sw.js', postMessage: vi.fn() }
    const replacement = { scriptURL: '/sw.js', postMessage: vi.fn() }
    const { registration } = await prepareNativeActivation('/sw.js', original)
    const stale = mocks.toastStore.info.mock.calls[0]![2]!.action!.onClick
    const attempt = stale()
    registration.waiting = replacement
    await attempt
    await flushMicrotasks()
    expect(original.postMessage).not.toHaveBeenCalled()
    expect(replacement.postMessage).not.toHaveBeenCalled()
    expect(mocks.toastStore.info).toHaveBeenCalledTimes(2)
    await stale()
    expect(replacement.postMessage).not.toHaveBeenCalled()
    await mocks.toastStore.info.mock.calls[1]![2]!.action!.onClick()
    expect(replacement.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
  })

  it('discards a pending click when its tab gives up and regains the prompt', async () => {
    setRoute('/contact', 'prompt')
    const worker = { scriptURL: '/sw.js', postMessage: vi.fn() }
    await prepareNativeActivation('/sw.js', worker)
    const attempt = mocks.toastStore.info.mock.calls[0]![2]!.action!.onClick()
    configureDocument({ visibilityState: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    configureDocument()
    document.dispatchEvent(new Event('visibilitychange'))
    await attempt
    await flushMicrotasks()
    expect(worker.postMessage).not.toHaveBeenCalled()
    expect(mocks.toastStore.info).toHaveBeenCalledTimes(2)
    await mocks.toastStore.info.mock.calls[1]![2]!.action!.onClick()
    expect(worker.postMessage).toHaveBeenCalledTimes(1)
  })

  it('ignores an old check without releasing the new check after reinitialization', async () => {
    const old = await prepareNativeActivation('/sw.js')
    const stale = { scriptURL: '/sw.js', postMessage: vi.fn() }
    old.registration.waiting = stale
    let finishOld!: () => void
    old.registration.update.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishOld = resolve
      })
    )
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    swUpdateChecker.disposeSwUpdateChecker()

    const current = await prepareNativeActivation('/sw.js')
    let finishNew!: () => void
    current.registration.update.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishNew = resolve
      })
    )
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    finishOld()
    await flushMicrotasks()
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(stale.postMessage).not.toHaveBeenCalled()
    expect(current.registration.update).toHaveBeenCalledTimes(2)
    finishNew()
    await flushMicrotasks()
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(current.registration.update).toHaveBeenCalledTimes(3)
  })

  it('waits for a fresh click before dispatching a later update at the same script path', async () => {
    setRoute('/contact', 'prompt')
    const first = { scriptURL: '/sw.js', postMessage: vi.fn() }
    const next = { scriptURL: '/sw.js', postMessage: vi.fn() }
    const { registration } = await prepareNativeActivation('/sw.js', first)
    await mocks.toastStore.info.mock.calls[0]![2]!.action!.onClick()
    await flushMicrotasks()
    expect(first.postMessage).toHaveBeenCalledTimes(1)
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(mocks.toastStore.info).toHaveBeenCalledTimes(1)
    registration.waiting = next
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(mocks.toastStore.info).toHaveBeenCalledTimes(2)
    expect(next.postMessage).not.toHaveBeenCalled()
    await mocks.toastStore.info.mock.calls[1]![2]!.action!.onClick()
    expect(next.postMessage).toHaveBeenCalledTimes(1)
  })

  it('removes a withdrawn update and lets a later update offer a new action', async () => {
    setRoute('/contact', 'prompt')
    const worker = { scriptURL: '/sw.js', postMessage: vi.fn() }
    const { registration } = await prepareNativeActivation('/sw.js', worker)
    registration.waiting = null
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(mocks.toastStore.removeToast).toHaveBeenCalledTimes(1)
    registration.waiting = { scriptURL: '/sw.js', postMessage: vi.fn() }
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(mocks.toastStore.info).toHaveBeenCalledTimes(2)
    expect(worker.postMessage).not.toHaveBeenCalled()
  })

  it('does not confirm an activation on loss of control or consume a newer prompt', async () => {
    setRoute('/contact', 'prompt')
    const first = { scriptURL: '/sw.js', postMessage: vi.fn() }
    const next = { scriptURL: '/sw.js', postMessage: vi.fn() }
    const { serviceWorker, registration } = await prepareNativeActivation('/sw.js', first)
    await mocks.toastStore.info.mock.calls[0]![2]!.action!.onClick()
    serviceWorker.controller = null
    serviceWorker.dispatchEvent(new Event('controllerchange'))
    expect(mocks.toastStore.success).not.toHaveBeenCalled()

    registration.waiting = next
    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    const laterAction = mocks.toastStore.info.mock.calls[1]![2]!.action!.onClick
    serviceWorker.controller = first
    serviceWorker.dispatchEvent(new Event('controllerchange'))
    expect(mocks.toastStore.success).toHaveBeenCalledTimes(1)
    await laterAction()
    expect(next.postMessage).toHaveBeenCalledTimes(1)
  })

  it('does not report a replacement controller as the manually confirmed update', async () => {
    setRoute('/contact', 'prompt')
    const worker = { scriptURL: '/sw.js', postMessage: vi.fn() }
    const { serviceWorker, registration, reloadSpy } = await prepareNativeActivation(
      '/sw.js',
      worker
    )
    await mocks.toastStore.info.mock.calls[0]![2]!.action!.onClick()
    registration.waiting = null
    serviceWorker.controller = { scriptURL: '/sw.js' }
    serviceWorker.dispatchEvent(new Event('controllerchange'))
    expect(mocks.toastStore.success).not.toHaveBeenCalled()
    expect(mocks.reportClientEvent).toHaveBeenCalledWith('sw.update.activated', {
      scriptUrl: '/sw.js',
      mode: 'auto',
    })
    expect(reloadSpy).not.toHaveBeenCalled()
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

    serviceWorker.controller = waitingWorker
    serviceWorker.dispatchEvent(new Event('controllerchange'))

    expect(reloadSpy).not.toHaveBeenCalled()
    expect(mocks.toastStore.success).toHaveBeenCalledTimes(1)
  })
})
