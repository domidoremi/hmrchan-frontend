import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import type { useToastStore } from '@/stores/toast'
import { AppUpdateCoordinator } from '../app-update/coordinator'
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
  return { serviceWorker, reloadSpy, registration }
}

function announceWaitingWorker(registration: MockRegistration): MockWaitingWorker {
  const worker = { scriptURL: 'https://momichan.com/sw-v2.js', postMessage: vi.fn() }
  registration.waiting = worker
  window.dispatchEvent(new CustomEvent('sw-update-available'))
  return worker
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

  it.each([
    { mode: 'auto' as const, activationCalls: [[{ type: 'SKIP_WAITING' }]], promptCount: 0 },
    { mode: 'prompt' as const, activationCalls: [], promptCount: 1 },
  ])(
    'handles a worker installed after the initial check on a $mode route',
    async ({ mode, activationCalls, promptCount }) => {
      setRoute(mode === 'auto' ? '/explore' : '/contact', mode)
      const { registration } = await prepareNativeActivation('https://momichan.com/sw-v1.js')
      expect(registration.update).toHaveBeenCalledOnce()
      expect(mocks.toastStore.info).not.toHaveBeenCalled()

      const worker = announceWaitingWorker(registration)
      await flushMicrotasks()

      expect(worker.postMessage.mock.calls).toEqual(activationCalls)
      expect(mocks.toastStore.info).toHaveBeenCalledTimes(promptCount)
    }
  )

  it('handles an installed worker when another update request would fail offline', async () => {
    const { registration } = await prepareNativeActivation('https://momichan.com/sw-v1.js')
    registration.update.mockRejectedValue(new TypeError('offline'))

    const worker = announceWaitingWorker(registration)
    await flushMicrotasks()

    expect(registration.update).toHaveBeenCalledOnce()
    expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
  })

  it.each(['offline', 'invalid state'] as const)(
    'resumes an installed update after draft and focus blockers clear despite %s checks',
    async (failure) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      configureDocument({ activeElement: document.createElement('textarea') })
      setUpdateBlockerActive('comment-form:post-1:root', true)
      const { registration, serviceWorker, reloadSpy } = await prepareNativeActivation(
        'https://momichan.com/sw-v1.js'
      )
      const worker = announceWaitingWorker(registration)
      await flushMicrotasks()
      expect(worker.postMessage).not.toHaveBeenCalled()
      expect(mocks.toastStore.info).toHaveBeenCalledOnce()

      const error =
        failure === 'offline'
          ? new TypeError('offline')
          : new DOMException('Update already in progress', 'InvalidStateError')
      registration.update.mockRejectedValue(error)
      document.dispatchEvent(new Event('visibilitychange'))
      await flushMicrotasks()
      expect(worker.postMessage).not.toHaveBeenCalled()

      setUpdateBlockerActive('comment-form:post-1:root', false)
      await flushMicrotasks()
      expect(worker.postMessage).not.toHaveBeenCalled()

      activeElement = null
      document.dispatchEvent(new FocusEvent('focusout'))
      await flushMicrotasks()
      expect(registration.update).toHaveBeenCalledTimes(4)
      expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
      expect(mocks.reportClientError.mock.calls).toEqual(
        failure === 'offline' ? Array(3).fill(['sw.update.check_failed', error]) : []
      )
      expect(reloadSpy).not.toHaveBeenCalled()

      serviceWorker.controller = { scriptURL: worker.scriptURL }
      serviceWorker.dispatchEvent(new Event('controllerchange'))
      vi.advanceTimersByTime(14_999)
      expect(reloadSpy).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(reloadSpy).toHaveBeenCalledOnce()
    }
  )

  it('keeps an installed update on a protected route when a later check fails offline', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setRoute('/login', 'prompt')
    const { registration, reloadSpy } = await prepareNativeActivation(
      'https://momichan.com/sw-v1.js'
    )
    const worker = announceWaitingWorker(registration)
    await flushMicrotasks()
    const error = new TypeError('offline')
    registration.update.mockRejectedValue(error)

    document.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    vi.advanceTimersByTime(15_000)

    expect(registration.update).toHaveBeenCalledTimes(2)
    expect(worker.postMessage).not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(mocks.toastStore.info).toHaveBeenCalledOnce()
    expect(mocks.reportClientError).toHaveBeenCalledExactlyOnceWith('sw.update.check_failed', error)
  })

  it.each(['offline', 'invalid state'] as const)(
    'continues future checks after an %s failure without an installed update',
    async (failure) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { registration } = await prepareNativeActivation('https://momichan.com/sw-v1.js')
      const error =
        failure === 'offline'
          ? new TypeError('offline')
          : new DOMException('Update already in progress', 'InvalidStateError')
      registration.update.mockRejectedValueOnce(error)

      document.dispatchEvent(new Event('visibilitychange'))
      await flushMicrotasks()
      expect(registration.update).toHaveBeenCalledTimes(2)
      expect(mocks.reportClientError.mock.calls).toEqual(
        failure === 'offline' ? [['sw.update.check_failed', error]] : []
      )
      expect(mocks.toastStore.info).not.toHaveBeenCalled()

      document.dispatchEvent(new Event('visibilitychange'))
      await flushMicrotasks()
      expect(registration.update).toHaveBeenCalledTimes(3)
      expect(mocks.toastStore.info).not.toHaveBeenCalled()
    }
  )

  it('defers an installation notification until the service worker is ready', async () => {
    const ready = Promise.withResolvers<MockRegistration>()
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
    serviceWorker.ready = ready.promise
    vi.stubGlobal('navigator', { serviceWorker })
    swUpdateChecker.initSwUpdateChecker({ checkInterval: 60_000, showToast: true })

    const worker = announceWaitingWorker(registration)
    await flushMicrotasks()
    expect(serviceWorker.getRegistration).not.toHaveBeenCalled()
    expect(registration.update).not.toHaveBeenCalled()
    expect(worker.postMessage).not.toHaveBeenCalled()
    expect(mocks.toastStore.info).not.toHaveBeenCalled()

    ready.resolve(registration)
    await flushMicrotasks()
    await flushMicrotasks()

    expect(serviceWorker.getRegistration).toHaveBeenCalledOnce()
    expect(registration.update).not.toHaveBeenCalled()
    expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
  })

  it('retains an installation event while another update check is in progress', async () => {
    setRoute('/contact', 'prompt')
    const checking = Promise.withResolvers<void>()
    const registration: MockRegistration = {
      waiting: null,
      update: vi.fn().mockReturnValueOnce(checking.promise).mockResolvedValue(undefined),
      active: {} as ServiceWorker,
      installing: null,
    }
    const serviceWorker = new MockServiceWorkerContainer(
      registration,
      'https://momichan.com/sw-v1.js'
    )
    vi.stubGlobal('navigator', { serviceWorker })
    swUpdateChecker.initSwUpdateChecker({ checkInterval: 60_000, showToast: true })
    await flushMicrotasks()
    expect(registration.update).toHaveBeenCalledOnce()

    const worker = announceWaitingWorker(registration)
    await flushMicrotasks()
    expect(registration.update).toHaveBeenCalledOnce()
    expect(mocks.toastStore.info).not.toHaveBeenCalled()

    checking.reject(new DOMException('Update already in progress', 'InvalidStateError'))
    await flushMicrotasks()
    await flushMicrotasks()

    expect(registration.update).toHaveBeenCalledOnce()
    expect(serviceWorker.getRegistration).toHaveBeenCalledTimes(2)
    expect(mocks.toastStore.info).toHaveBeenCalledOnce()
    expect(worker.postMessage).not.toHaveBeenCalled()
  })

  it('subscribes once to installation notifications after restarting', async () => {
    const { registration, serviceWorker } = await prepareNativeActivation(
      'https://momichan.com/sw-v1.js'
    )
    const checksBeforeDispose = serviceWorker.getRegistration.mock.calls.length
    swUpdateChecker.disposeSwUpdateChecker()
    const disposedWorker = announceWaitingWorker(registration)
    await flushMicrotasks()
    expect(serviceWorker.getRegistration).toHaveBeenCalledTimes(checksBeforeDispose)
    expect(disposedWorker.postMessage).not.toHaveBeenCalled()
    expect(mocks.toastStore.info).not.toHaveBeenCalled()

    registration.waiting = null
    swUpdateChecker.initSwUpdateChecker({ checkInterval: 60_000, showToast: true })
    await flushMicrotasks()
    const checksBeforeEvent = serviceWorker.getRegistration.mock.calls.length
    const worker = announceWaitingWorker(registration)
    await flushMicrotasks()
    await flushMicrotasks()

    expect(serviceWorker.getRegistration).toHaveBeenCalledTimes(checksBeforeEvent + 1)
    expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
    expect(mocks.toastStore.info).not.toHaveBeenCalled()
  })

  it.each(['success', 'offline', 'invalid state'] as const)(
    'ignores a previous %s check after restarting without releasing the current check',
    async (result) => {
      const previousCheck = Promise.withResolvers<void>()
      const previous: MockRegistration = {
        waiting: null,
        update: vi.fn().mockReturnValue(previousCheck.promise),
        active: {} as ServiceWorker,
        installing: null,
      }
      vi.stubGlobal('navigator', {
        serviceWorker: new MockServiceWorkerContainer(previous, 'https://momichan.com/sw-v1.js'),
      })
      swUpdateChecker.initSwUpdateChecker({ checkInterval: 60_000, showToast: true })
      await flushMicrotasks()
      expect(previous.update).toHaveBeenCalledOnce()
      swUpdateChecker.disposeSwUpdateChecker()

      const currentCheck = Promise.withResolvers<void>()
      const current: MockRegistration = {
        waiting: null,
        update: vi.fn().mockReturnValueOnce(currentCheck.promise).mockResolvedValue(undefined),
        active: {} as ServiceWorker,
        installing: null,
      }
      const currentServiceWorker = new MockServiceWorkerContainer(
        current,
        'https://momichan.com/sw-v1.js'
      )
      vi.stubGlobal('navigator', { serviceWorker: currentServiceWorker })
      swUpdateChecker.initSwUpdateChecker({ checkInterval: 60_000, showToast: true })
      await flushMicrotasks()
      expect(current.update).toHaveBeenCalledOnce()

      const previousWorker = { scriptURL: 'https://momichan.com/sw-old.js', postMessage: vi.fn() }
      previous.waiting = previousWorker
      if (result === 'success') {
        previousCheck.resolve()
      } else {
        previousCheck.reject(
          result === 'offline'
            ? new TypeError('offline')
            : new DOMException('Update already in progress', 'InvalidStateError')
        )
      }
      await flushMicrotasks()
      expect(previousWorker.postMessage).not.toHaveBeenCalled()
      expect(mocks.toastStore.info).not.toHaveBeenCalled()
      expect(mocks.reportClientError).not.toHaveBeenCalled()

      const worker = announceWaitingWorker(current)
      await flushMicrotasks()
      expect(current.update).toHaveBeenCalledOnce()
      expect(worker.postMessage).not.toHaveBeenCalled()

      currentCheck.reject(new DOMException('Update already in progress', 'InvalidStateError'))
      await flushMicrotasks()
      await flushMicrotasks()
      expect(current.update).toHaveBeenCalledOnce()
      expect(currentServiceWorker.getRegistration).toHaveBeenCalledTimes(2)
      expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
    }
  )

  it.each(['auto', 'prompt'] as const)(
    'leaves an installed update to the other leader on a %s route',
    async (mode) => {
      setRoute(mode === 'auto' ? '/explore' : '/contact', mode)
      const leader = new AppUpdateCoordinator()
      leader.start()
      try {
        expect(leader.isLeader()).toBe(true)
        const { registration } = await prepareNativeActivation('https://momichan.com/sw-v1.js')
        const worker = announceWaitingWorker(registration)
        await flushMicrotasks()

        expect(worker.postMessage).not.toHaveBeenCalled()
        expect(mocks.toastStore.info).not.toHaveBeenCalled()
      } finally {
        swUpdateChecker.disposeSwUpdateChecker()
        leader.stop()
      }
    }
  )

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

  it('keeps the pending idle reload when activation start arrives again over storage', async () => {
    const channels: EventTarget[] = []
    const postMessage = vi.fn()
    vi.stubGlobal(
      'BroadcastChannel',
      class extends EventTarget {
        constructor() {
          super()
          channels.push(this)
        }

        postMessage = postMessage
        close = vi.fn()
      }
    )
    const scriptUrl = 'https://momichan.com/sw.js'
    let peerVisible = true
    const peer = new AppUpdateCoordinator({ isDocumentVisible: () => peerVisible })
    peer.start()
    const { serviceWorker, reloadSpy } = await prepareNativeActivation(scriptUrl)

    try {
      peer.publish({
        type: 'activation-start',
        senderTabId: peer.tabId,
        timestamp: Date.now(),
        scriptUrl,
        mode: 'auto',
      })
      const broadcastPayload: unknown = postMessage.mock.lastCall?.[0]
      const storagePayload = localStorage.getItem('__hmrchan_app_update_message__')
      for (const channel of channels) {
        channel.dispatchEvent(new MessageEvent('message', { data: broadcastPayload }))
      }

      peerVisible = false
      peer.releaseLeadership('hidden')
      window.dispatchEvent(
        new StorageEvent('storage', { key: '__hmrchan_app_update_leader__', newValue: null })
      )
      await flushMicrotasks()
      serviceWorker.controller = { scriptURL: scriptUrl }
      serviceWorker.dispatchEvent(new Event('controllerchange'))
      expect(reloadSpy).not.toHaveBeenCalled()
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: '__hmrchan_app_update_message__',
          newValue: storagePayload,
        })
      )

      vi.advanceTimersByTime(14_999)
      expect(reloadSpy).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(reloadSpy).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(20_000)
      expect(reloadSpy).toHaveBeenCalledTimes(1)
    } finally {
      peer.stop()
    }
  })

  it.each(['before', 'after'] as const)(
    'keeps the idle reload when a peer completes %s the local controller change',
    async (delivery) => {
      const scriptUrl = 'https://momichan.com/sw.js'
      const { serviceWorker, reloadSpy } = await prepareNativeActivation(scriptUrl)
      const completePeerActivation = () => {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: '__hmrchan_app_update_message__',
            newValue: JSON.stringify({
              id: 'peer:1',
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

      if (delivery === 'before') completePeerActivation()
      serviceWorker.controller = { scriptURL: scriptUrl }
      serviceWorker.dispatchEvent(new Event('controllerchange'))
      if (delivery === 'after') completePeerActivation()

      vi.advanceTimersByTime(14_999)
      expect(reloadSpy).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(reloadSpy).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(20_000)
      expect(reloadSpy).toHaveBeenCalledTimes(1)
    }
  )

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

  it('keeps the manual update action pending until the registration query completes', async () => {
    setRoute('/contact', 'prompt')
    const { serviceWorker, registration } = await prepareNativeActivation(
      'https://momichan.com/sw-v1.js'
    )
    const waitingWorker = announceWaitingWorker(registration)
    await flushMicrotasks()

    const query = Promise.withResolvers<MockRegistration>()
    serviceWorker.getRegistration.mockReturnValueOnce(query.promise)
    const result = mocks.toastStore.info.mock.calls[0]?.[2]?.action?.onClick()

    try {
      expect(result).toBeInstanceOf(Promise)
      const completed = vi.fn()
      const completion = Promise.resolve(result).then(completed)
      await flushMicrotasks()

      expect(completed).not.toHaveBeenCalled()
      expect(waitingWorker.postMessage).not.toHaveBeenCalled()
      expect(mocks.toastStore.removeToast).not.toHaveBeenCalled()

      query.resolve(registration)
      await completion

      expect(completed).toHaveBeenCalledOnce()
      expect(waitingWorker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
    } finally {
      query.resolve(registration)
      await flushMicrotasks()
    }
  })

  it.each(['restart', 'leadership change'])(
    'ignores a pending manual update after a %s replaces its prompt',
    async (reason) => {
      setRoute('/contact', 'prompt')
      const { serviceWorker, registration } = await prepareNativeActivation(
        'https://momichan.com/sw-v1.js'
      )
      mocks.toastStore.info.mockReturnValueOnce('old-prompt').mockReturnValueOnce('new-prompt')
      const worker = announceWaitingWorker(registration)
      await flushMicrotasks()

      const query = Promise.withResolvers<MockRegistration>()
      serviceWorker.getRegistration.mockReturnValueOnce(query.promise)
      const pending = mocks.toastStore.info.mock.calls[0]?.[2]?.action?.onClick()
      expect(pending).toBeInstanceOf(Promise)

      if (reason === 'restart') {
        swUpdateChecker.disposeSwUpdateChecker()
        swUpdateChecker.initSwUpdateChecker()
      } else {
        configureDocument({ visibilityState: 'hidden' })
        document.dispatchEvent(new Event('visibilitychange'))
        configureDocument()
        document.dispatchEvent(new Event('visibilitychange'))
      }
      await flushMicrotasks()
      await flushMicrotasks()
      query.resolve(registration)
      await pending

      expect(mocks.toastStore.info).toHaveBeenCalledTimes(2)
      expect(worker.postMessage).not.toHaveBeenCalled()
      expect(mocks.toastStore.removeToast).toHaveBeenCalledExactlyOnceWith('old-prompt')

      await mocks.toastStore.info.mock.calls[1]?.[2]?.action?.onClick()
      expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
      expect(mocks.toastStore.removeToast).toHaveBeenLastCalledWith('new-prompt')
    }
  )

  it('rejects the manual update action when the registration query fails and allows retry', async () => {
    setRoute('/contact', 'prompt')
    const { serviceWorker, registration } = await prepareNativeActivation(
      'https://momichan.com/sw-v1.js'
    )
    const waitingWorker = announceWaitingWorker(registration)
    await flushMicrotasks()

    const query = Promise.withResolvers<MockRegistration>()
    serviceWorker.getRegistration.mockReturnValueOnce(query.promise)
    const action = mocks.toastStore.info.mock.calls[0]?.[2]?.action?.onClick
    const result = action?.()

    try {
      expect(result).toBeInstanceOf(Promise)
      const error = new TypeError('Registration query failed')
      query.reject(error)
      await expect(result).rejects.toBe(error)

      expect(waitingWorker.postMessage).not.toHaveBeenCalled()
      expect(mocks.toastStore.removeToast).not.toHaveBeenCalled()

      await action?.()
      expect(waitingWorker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' })
    } finally {
      query.resolve(registration)
      await flushMicrotasks()
    }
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
