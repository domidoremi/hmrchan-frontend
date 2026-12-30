import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  SW_PATH,
  clearSWCache,
  onSWUpdate,
  registerServiceWorker,
  skipWaiting,
  unregisterServiceWorker,
} from '../swRegister'

type MockRegistration = ServiceWorkerRegistration & {
  update: ReturnType<typeof vi.fn>
  unregister: ReturnType<typeof vi.fn>
  active: { postMessage: ReturnType<typeof vi.fn> } | null
  installing: { state: string; addEventListener: (event: string, cb: () => void) => void } | null
}

describe('swRegister', () => {
  let registerMock: ReturnType<typeof vi.fn>
  let getRegistrationMock: ReturnType<typeof vi.fn>
  let controllerPostMessage: ReturnType<typeof vi.fn>
  let activePostMessage: ReturnType<typeof vi.fn>
  let container: EventTarget & {
    controller: { postMessage: ReturnType<typeof vi.fn> } | null
    ready: Promise<ServiceWorkerRegistration>
  }
  let registration: MockRegistration
  let registrationListeners: Record<string, () => void>
  let installingListeners: Record<string, () => void>

  beforeEach(() => {
    vi.restoreAllMocks()
    registrationListeners = {}
    installingListeners = {}
    controllerPostMessage = vi.fn()
    activePostMessage = vi.fn()

    const installing = {
      state: 'installing',
      addEventListener(event: string, cb: () => void) {
        installingListeners[event] = cb
      },
    }

    registration = {
      active: { postMessage: activePostMessage },
      installing,
      update: vi.fn().mockResolvedValue(undefined),
      unregister: vi.fn().mockResolvedValue(true),
      addEventListener(event: string, cb: () => void) {
        registrationListeners[event] = cb
      },
    } as unknown as MockRegistration

    registerMock = vi.fn().mockResolvedValue(registration)
    getRegistrationMock = vi.fn().mockResolvedValue(registration)

    class MockServiceWorkerRegistration {}
    Object.defineProperty(MockServiceWorkerRegistration.prototype, 'sync', {
      value: { register: vi.fn() },
      configurable: true,
    })
    vi.stubGlobal('ServiceWorkerRegistration', MockServiceWorkerRegistration)

    container = Object.assign(new EventTarget(), {
      controller: { postMessage: controllerPostMessage },
      ready: Promise.resolve(registration),
      register: registerMock,
      getRegistration: getRegistrationMock,
    })
    vi.stubGlobal('navigator', { serviceWorker: container })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('registers /sw.js and posts runtime config to the active worker', async () => {
    const result = await registerServiceWorker()
    await Promise.resolve()

    expect(result.success).toBe(true)
    expect(registerMock).toHaveBeenCalledWith(SW_PATH, {
      scope: '/',
      updateViaCache: 'none',
    })
    expect(activePostMessage).toHaveBeenCalledExactlyOnceWith({
      type: 'CONFIG',
      payload: {
        apiBase: '/api/v1',
        apiHostnames: [window.location.hostname],
      },
    })
    expect(registration.update).toHaveBeenCalled()
  })

  it('configures the replacement controller once without reloading the page', async () => {
    vi.stubEnv('VITE_API_ENDPOINT', 'https://api.example.test/api/v1')
    const lifetime = new AbortController()
    await registerServiceWorker(lifetime.signal)
    const postMessage = vi.fn()
    container.controller = { postMessage }
    container.dispatchEvent(new Event('controllerchange'))
    container.dispatchEvent(new Event('controllerchange'))
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({
      type: 'CONFIG',
      payload: { apiBase: 'https://api.example.test/api/v1', apiHostnames: ['api.example.test'] },
    })

    lifetime.abort()
    container.controller = { postMessage }
    container.dispatchEvent(new Event('controllerchange'))
    expect(postMessage).toHaveBeenCalledOnce()
  })

  it.each([true, false])(
    'handles first activation after registration (disposed: %s)',
    async (disposed) => {
      const lifetime = new AbortController()
      const ready = Promise.withResolvers<ServiceWorkerRegistration>()
      container.ready = ready.promise
      container.controller = null
      const active = registration.active
      registration.active = null
      await registerServiceWorker(lifetime.signal)
      expect(activePostMessage).not.toHaveBeenCalled()
      if (disposed) lifetime.abort()
      registration.active = active
      ready.resolve(registration)
      await Promise.resolve()
      expect(activePostMessage).toHaveBeenCalledTimes(disposed ? 0 : 1)
      container.controller = active
      container.dispatchEvent(new Event('controllerchange'))
      expect(activePostMessage).toHaveBeenCalledTimes(disposed ? 0 : 1)
    }
  )

  it('does not attach listeners or configure a worker after disposal during registration', async () => {
    const lifetime = new AbortController()
    const result = registerServiceWorker(lifetime.signal)
    lifetime.abort()
    await result
    container.dispatchEvent(new Event('controllerchange'))
    expect(registration.update).not.toHaveBeenCalled()
    expect(registrationListeners['updatefound']).toBeUndefined()
    expect(activePostMessage).not.toHaveBeenCalled()
    expect(controllerPostMessage).not.toHaveBeenCalled()
  })

  it('keeps a successful registration when posting config to a retiring worker fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = new DOMException('Worker retired', 'InvalidStateError')
    activePostMessage.mockImplementation(() => {
      throw error
    })
    const result = await registerServiceWorker()
    expect(result.success).toBe(true)
    expect(registration.update).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('config'), error)
    container.dispatchEvent(new Event('controllerchange'))
    expect(controllerPostMessage).toHaveBeenCalledOnce()
  })

  it('dispatches an update event when a new worker finishes installing', async () => {
    const callback = vi.fn()
    const stop = onSWUpdate(callback)

    await registerServiceWorker()

    registrationListeners['updatefound']?.()
    expect(installingListeners['statechange']).toBeTypeOf('function')

    if (registration.installing) {
      registration.installing.state = 'installed'
    }
    installingListeners['statechange']?.()

    expect(callback).toHaveBeenCalledTimes(1)
    stop()
  })

  it('routes skip waiting and cache clear messages through the active controller', () => {
    skipWaiting()
    clearSWCache()

    expect(controllerPostMessage).toHaveBeenNthCalledWith(1, { type: 'SKIP_WAITING' })
    expect(controllerPostMessage).toHaveBeenNthCalledWith(2, { type: 'CLEAR_CACHE' })
  })

  it('unregisters the current service worker registration', async () => {
    await expect(unregisterServiceWorker()).resolves.toBe(true)
    expect(getRegistrationMock).toHaveBeenCalledTimes(1)
    expect(registration.unregister).toHaveBeenCalledTimes(1)
  })
})
