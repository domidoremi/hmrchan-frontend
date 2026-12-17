import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import type { useToastStore } from '@/stores/toast'
import {
  resetUpdateBlockersForTest,
  setUpdateBlockerActive,
  useUpdateBlocker,
} from '../app-update/updateBlockers'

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

interface MockRegistration extends Pick<ServiceWorkerRegistration, 'active' | 'installing'> {
  waiting: MockWaitingWorker | null
  update: ReturnType<typeof vi.fn>
}

class MockServiceWorkerContainer extends EventTarget {
  controller: { scriptURL: string } | null
  ready: Promise<MockRegistration>
  private readonly registration: MockRegistration

  constructor(registration: MockRegistration, controllerScriptUrl: string | null) {
    super()
    this.registration = registration
    this.controller = controllerScriptUrl ? { scriptURL: controllerScriptUrl } : null
    this.ready = Promise.resolve(registration)
  }

  getRegistration = vi.fn(async () => this.registration)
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

  it('keeps checking and can restart when optional storage cannot write', async () => {
    const registration: MockRegistration = {
      waiting: null,
      update: vi.fn().mockResolvedValue(undefined),
      active: {} as ServiceWorker,
      installing: null,
    }
    const serviceWorker = new MockServiceWorkerContainer(
      registration,
      'https://momichan.com/sw-v1.js'
    )
    vi.stubGlobal('navigator', { serviceWorker })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })

    swUpdateChecker.initSwUpdateChecker({ checkInterval: 60_000 })
    await flushMicrotasks()
    expect(registration.update).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(60_000)
    await flushMicrotasks()
    expect(registration.update).toHaveBeenCalledTimes(2)

    swUpdateChecker.disposeSwUpdateChecker()
    expect(vi.getTimerCount()).toBe(0)

    swUpdateChecker.initSwUpdateChecker({ checkInterval: 60_000 })
    await flushMicrotasks()
    expect(registration.update).toHaveBeenCalledTimes(3)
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

  it('preserves a draft when an empty reply to the same thread closes', async () => {
    setRoute('/post/42')
    const scriptUrl = 'https://momichan.com/sw.js'
    const { serviceWorker, reloadSpy } = await prepareNativeActivation(scriptUrl)
    const draft = effectScope()
    const reply = effectScope()
    const threadId = 'comment-form:42:7'
    draft.run(() => useUpdateBlocker(threadId, true))
    reply.run(() => useUpdateBlocker(threadId, false))
    reply.stop()

    vi.advanceTimersByTime(15_000)
    serviceWorker.controller = { scriptURL: scriptUrl }
    serviceWorker.dispatchEvent(new Event('controllerchange'))
    draft.stop()

    expect(reloadSpy).not.toHaveBeenCalled()
    expect(mocks.toastStore.info).toHaveBeenCalledTimes(1)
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

    await mocks.toastStore.info.mock.calls[0]?.[2]?.action?.onClick()
    await flushMicrotasks()

    expect(waitingWorker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })

    serviceWorker.controller = { scriptURL: waitingWorker.scriptURL }
    serviceWorker.dispatchEvent(new Event('controllerchange'))

    expect(reloadSpy).not.toHaveBeenCalled()
    expect(mocks.toastStore.success).toHaveBeenCalledTimes(1)
  })
})
