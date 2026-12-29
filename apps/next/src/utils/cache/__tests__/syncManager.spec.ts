import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  claimNext,
  completeClaim,
  failClaim,
  releaseClaim,
  cleanupFailed,
  favoriteCreate,
  favoriteRemove,
  createComment,
  likePost,
  unlikePost,
  syncRegister,
} = vi.hoisted(() => ({
  claimNext: vi.fn(),
  completeClaim: vi.fn(),
  failClaim: vi.fn(),
  releaseClaim: vi.fn(),
  cleanupFailed: vi.fn(),
  favoriteCreate: vi.fn(),
  favoriteRemove: vi.fn(),
  createComment: vi.fn(),
  likePost: vi.fn(),
  unlikePost: vi.fn(),
  syncRegister: vi.fn(),
}))

vi.mock('../offlineQueue', () => ({
  claimNextOfflineAction: claimNext,
  completeClaimedAction: completeClaim,
  failClaimedAction: failClaim,
  releaseClaimedAction: releaseClaim,
  cleanupFailedActions: cleanupFailed,
}))

vi.mock('@/api/favoriteService', () => ({
  favoriteService: {
    create: favoriteCreate,
    removeByPostId: favoriteRemove,
  },
}))

vi.mock('@/api/commentService', () => ({
  commentService: {
    createComment,
  },
}))

vi.mock('@/api/postService', () => ({
  postService: {
    likePost,
    unlikePost,
  },
}))

import {
  disposeAutoSync,
  disposeSwSyncListener,
  setupAutoSync,
  setupSwSyncListener,
  syncOfflineActions,
  triggerSync,
} from '../syncManager'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

describe('syncManager', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    cleanupFailed.mockResolvedValue(undefined)
    completeClaim.mockResolvedValue(true)
    failClaim.mockResolvedValue(true)
    releaseClaim.mockResolvedValue(true)
    transitionAuthSessionScope('user-a')

    class MockServiceWorkerRegistration {}
    Object.defineProperty(MockServiceWorkerRegistration.prototype, 'sync', {
      value: { register: syncRegister },
      configurable: true,
    })
    vi.stubGlobal('ServiceWorkerRegistration', MockServiceWorkerRegistration)

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        serviceWorker: {
          controller: {},
          ready: Promise.resolve({
            sync: { register: syncRegister },
          }),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        },
      },
    })
  })

  afterEach(() => {
    disposeAutoSync()
    disposeSwSyncListener()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('syncs favorite and comment actions and removes them on success', async () => {
    claimNext
      .mockResolvedValueOnce({
        id: 'favorite-1',
        ownerId: 'user-a',
        type: 'favorite',
        resourceId: '01900000-0000-7000-8000-000000000001',
        idempotencyKey: 'favorite-1',
        leaseId: 'lease-1',
      })
      .mockResolvedValueOnce({
        id: 'comment-1',
        ownerId: 'user-a',
        type: 'comment',
        resourceId: 'post-2',
        data: { content: 'Looks great' },
        idempotencyKey: 'comment-1',
        leaseId: 'lease-2',
      })
      .mockResolvedValueOnce(undefined)

    const result = await syncOfflineActions('user-a')

    expect(favoriteCreate).toHaveBeenCalledWith(
      '01900000-0000-7000-8000-000000000001',
      {},
      expect.objectContaining({ idempotencyKey: 'favorite-1', signal: expect.any(AbortSignal) })
    )
    expect(createComment).toHaveBeenCalledWith(
      'post-2',
      { content: 'Looks great' },
      expect.objectContaining({ idempotencyKey: 'comment-1', signal: expect.any(AbortSignal) })
    )
    expect(completeClaim).toHaveBeenCalledTimes(2)
    expect(result).toEqual({
      success: 2,
      failed: 0,
      errors: [],
    })
  })

  it('syncs post like and unlike actions and completes their claims', async () => {
    claimNext
      .mockResolvedValueOnce({
        id: 'like-1',
        ownerId: 'user-a',
        type: 'like',
        resourceId: '01900000-0000-7000-8000-000000000001',
        leaseId: 'lease-like',
      })
      .mockResolvedValueOnce({
        id: 'unlike-1',
        ownerId: 'user-a',
        type: 'unlike',
        resourceId: 'post-2',
        leaseId: 'lease-unlike',
      })
      .mockResolvedValueOnce(undefined)

    const result = await syncOfflineActions('user-a')

    expect(likePost).toHaveBeenCalledWith(
      '01900000-0000-7000-8000-000000000001',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(unlikePost).toHaveBeenCalledWith(
      'post-2',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(completeClaim).toHaveBeenNthCalledWith(1, 'like-1', 'lease-like')
    expect(completeClaim).toHaveBeenNthCalledWith(2, 'unlike-1', 'lease-unlike')
    expect(result).toEqual({ success: 2, failed: 0, errors: [] })
  })

  it('retries a transient post like failure on a later sync', async () => {
    const queuedLike = {
      id: 'like-retry',
      ownerId: 'user-a',
      type: 'like',
      resourceId: 'post-retry',
    }
    claimNext
      .mockResolvedValueOnce({ ...queuedLike, leaseId: 'lease-retry-1' })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ ...queuedLike, leaseId: 'lease-retry-2' })
      .mockResolvedValueOnce(undefined)
    likePost
      .mockRejectedValueOnce(new Error('Temporary network failure'))
      .mockResolvedValueOnce(undefined)

    const firstResult = await syncOfflineActions('user-a')
    const retryResult = await syncOfflineActions('user-a')

    expect(failClaim).toHaveBeenCalledWith('like-retry', 'lease-retry-1')
    expect(completeClaim).toHaveBeenCalledWith('like-retry', 'lease-retry-2')
    expect(likePost).toHaveBeenCalledTimes(2)
    expect(firstResult).toEqual({
      success: 0,
      failed: 1,
      errors: [{ id: 'like-retry', error: 'Temporary network failure' }],
    })
    expect(retryResult).toEqual({ success: 1, failed: 0, errors: [] })
  })

  it('does not execute the same queued mutation twice when clients sync concurrently', async () => {
    claimNext
      .mockResolvedValueOnce({
        id: 'favorite-shared',
        ownerId: 'user-a',
        type: 'favorite',
        resourceId: '01900000-0000-7000-8000-000000000002',
        leaseId: 'lease-shared',
      })
      .mockResolvedValue(undefined)

    await Promise.all([syncOfflineActions('user-a'), syncOfflineActions('user-a')])

    expect(favoriteCreate).toHaveBeenCalledTimes(1)
  })

  it('releases an in-flight claim without completing it after the authenticated principal changes', async () => {
    let resolveFavorite: (() => void) | undefined
    favoriteCreate.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveFavorite = resolve
      })
    )
    claimNext.mockResolvedValueOnce({
      id: 'favorite-a',
      ownerId: 'user-a',
      type: 'favorite',
      resourceId: '01900000-0000-7000-8000-000000000003',
      leaseId: 'lease-a',
    })

    const syncPromise = syncOfflineActions('user-a')
    await vi.waitFor(() => expect(favoriteCreate).toHaveBeenCalledTimes(1))
    transitionAuthSessionScope('user-b')
    resolveFavorite?.()

    const result = await syncPromise

    expect(releaseClaim).toHaveBeenCalledWith('favorite-a', 'lease-a')
    expect(completeClaim).not.toHaveBeenCalled()
    expect(result.failed).toBe(1)
    expect(result.errors[0]?.error).toContain('Authentication session changed')
  })

  it('releases an in-flight post unlike claim when the authenticated principal changes', async () => {
    let resolveUnlike: (() => void) | undefined
    unlikePost.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveUnlike = resolve
      })
    )
    claimNext.mockResolvedValueOnce({
      id: 'unlike-a',
      ownerId: 'user-a',
      type: 'unlike',
      resourceId: '01900000-0000-7000-8000-000000000003',
      leaseId: 'lease-unlike-a',
    })

    const syncPromise = syncOfflineActions('user-a')
    await vi.waitFor(() => expect(unlikePost).toHaveBeenCalledTimes(1))
    transitionAuthSessionScope('user-b')
    resolveUnlike?.()

    const result = await syncPromise

    expect(releaseClaim).toHaveBeenCalledWith('unlike-a', 'lease-unlike-a')
    expect(completeClaim).not.toHaveBeenCalled()
    expect(failClaim).not.toHaveBeenCalled()
    expect(result.failed).toBe(1)
    expect(result.errors[0]?.error).toContain('Authentication session changed')
  })

  it('falls back to direct sync when background sync registration fails', async () => {
    syncRegister.mockRejectedValueOnce(new Error('sync unavailable'))
    claimNext.mockResolvedValue(undefined)

    await triggerSync('user-a')

    expect(syncRegister).toHaveBeenCalledWith('sync-offline-actions')
    expect(claimNext).toHaveBeenCalledTimes(1)
  })

  it('syncs directly if a partial service worker API has no registration constructor', async () => {
    vi.stubGlobal('ServiceWorkerRegistration', undefined)
    claimNext.mockResolvedValue(undefined)

    await triggerSync('user-a')

    expect(claimNext).toHaveBeenCalledExactlyOnceWith('user-a', expect.any(Object))
    expect(syncRegister).not.toHaveBeenCalled()
  })

  it.each(['ready', 'register'])('recovers once if %s stalls on reconnect', async (stage) => {
    vi.useFakeTimers()
    claimNext.mockResolvedValue(undefined)
    const ready = Promise.withResolvers<ServiceWorkerRegistration>()
    const registered = Promise.withResolvers<void>()
    const registration = await navigator.serviceWorker.ready
    if (stage === 'ready') {
      Object.defineProperty(navigator.serviceWorker, 'ready', { value: ready.promise })
    } else {
      syncRegister.mockReturnValueOnce(registered.promise)
    }

    const sync = triggerSync('user-a')
    await vi.advanceTimersByTimeAsync(0)
    expect(claimNext).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5000)
    expect(claimNext).toHaveBeenCalledExactlyOnceWith('user-a', expect.any(Object))
    await sync

    ready.resolve(registration)
    registered.resolve()
    await vi.advanceTimersByTimeAsync(5000)
    expect(syncRegister).toHaveBeenCalledTimes(stage === 'ready' ? 0 : 1)
    expect(claimNext).toHaveBeenCalledOnce()
  })

  it('does not retry in a new session for the same account after a delayed error', async () => {
    const registered = Promise.withResolvers<void>()
    syncRegister.mockReturnValueOnce(registered.promise)
    claimNext.mockResolvedValue(undefined)
    const sync = triggerSync('user-a')
    await vi.waitFor(() => expect(syncRegister).toHaveBeenCalledOnce())

    transitionAuthSessionScope(null)
    transitionAuthSessionScope('user-a')
    registered.reject(new Error('registration failed'))
    await sync

    expect(claimNext).not.toHaveBeenCalled()
  })

  it('does not hand off a stale sync when another account takes over during readiness', async () => {
    const ready = Promise.withResolvers<ServiceWorkerRegistration>()
    const registration = await navigator.serviceWorker.ready
    Object.defineProperty(navigator.serviceWorker, 'ready', { value: ready.promise })
    const sync = triggerSync('user-a')

    transitionAuthSessionScope('user-b')
    ready.resolve(registration)
    await sync

    expect(syncRegister).not.toHaveBeenCalled()
    expect(claimNext).not.toHaveBeenCalled()
  })

  it('does not spend a retry if connectivity is lost during registration', async () => {
    const registered = Promise.withResolvers<void>()
    syncRegister.mockReturnValueOnce(registered.promise)
    claimNext.mockResolvedValue(undefined)
    const sync = triggerSync('user-a')
    await vi.waitFor(() => expect(syncRegister).toHaveBeenCalledOnce())

    Object.defineProperty(navigator, 'onLine', { value: false })
    registered.reject(new Error('offline'))
    await sync

    expect(claimNext).not.toHaveBeenCalled()
  })

  it('can attach the listener again after service worker access was blocked', () => {
    const worker = navigator.serviceWorker
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      get() {
        throw new DOMException('Service worker unavailable', 'SecurityError')
      },
    })
    try {
      setupSwSyncListener(() => 'user-a')
    } finally {
      Object.defineProperty(navigator, 'serviceWorker', { value: worker })
    }
    setupSwSyncListener(() => 'user-a')
    setupSwSyncListener(() => 'user-a')
    expect(worker.addEventListener).toHaveBeenCalledExactlyOnceWith('message', expect.any(Function))
    disposeSwSyncListener()
    expect(worker.removeEventListener).toHaveBeenCalledExactlyOnceWith(
      'message',
      expect.any(Function)
    )
  })

  it('leaves a successful registration to the worker without a later fallback', async () => {
    vi.useFakeTimers()
    await triggerSync('user-a')
    await vi.advanceTimersByTimeAsync(5000)
    expect(syncRegister).toHaveBeenCalledExactlyOnceWith('sync-offline-actions')
    expect(claimNext).not.toHaveBeenCalled()
  })

  it('wires online and service worker message listeners', async () => {
    const addEventListenerSpy = vi.spyOn(window, 'addEventListener')
    const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener')
    const swAddListenerSpy = vi.spyOn(navigator.serviceWorker, 'addEventListener')
    const swRemoveListenerSpy = vi.spyOn(navigator.serviceWorker, 'removeEventListener')

    setupAutoSync(() => 'user-a')
    setupSwSyncListener(() => 'user-a')

    expect(addEventListenerSpy).toHaveBeenCalledWith('online', expect.any(Function))
    expect(swAddListenerSpy).toHaveBeenCalledWith('message', expect.any(Function))
    await vi.waitFor(() => expect(syncRegister).toHaveBeenCalledWith('sync-offline-actions'))

    const onlineHandler = addEventListenerSpy.mock.calls.find(([event]) => event === 'online')?.[1]
    expect(onlineHandler).toBeTypeOf('function')
    await (onlineHandler as EventListener)(new Event('online'))
    await Promise.resolve()
    expect(syncRegister).toHaveBeenCalledWith('sync-offline-actions')

    disposeAutoSync()
    disposeSwSyncListener()

    expect(removeEventListenerSpy).toHaveBeenCalledWith('online', expect.any(Function))
    expect(swRemoveListenerSpy).toHaveBeenCalledWith('message', expect.any(Function))
  })
})
