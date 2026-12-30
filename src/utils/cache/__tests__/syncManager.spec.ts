import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { FavoriteResponse } from '@/api/favoriteService'
import { assertUuidV7String } from '@/types/publicId'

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
  queueStats,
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
  queueStats: vi.fn(),
}))

vi.mock('../offlineQueue', () => ({
  claimNextOfflineAction: claimNext,
  completeClaimedAction: completeClaim,
  failClaimedAction: failClaim,
  releaseClaimedAction: releaseClaim,
  cleanupFailedActions: cleanupFailed,
  getQueueStats: queueStats,
  setOfflineSyncFallback: vi.fn(),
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
import { useFavoritesStore } from '@/stores/favorites'

const favoriteReceipt = (id: string): FavoriteResponse => ({
  id: assertUuidV7String('01900000-0000-7000-8000-000000000100'),
  post_id: assertUuidV7String(id),
  created_at: '2026-12-17T00:00:00Z',
})

describe('syncManager', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    cleanupFailed.mockResolvedValue(undefined)
    completeClaim.mockResolvedValue(true)
    failClaim.mockResolvedValue(true)
    releaseClaim.mockResolvedValue(true)
    queueStats.mockResolvedValue({ total: 0, pending: 0, failed: 0 })
    favoriteCreate.mockImplementation(async (id: string) => favoriteReceipt(id))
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
          getRegistration: vi.fn().mockResolvedValue({
            active: {},
            sync: { register: syncRegister },
          }),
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

  it('publishes confirmed queued favorite changes to the store and Journal views', async () => {
    const postId = '01900000-0000-7000-8000-000000000004'
    const favorites = useFavoritesStore()
    favorites.setKnownFavoriteStatus(postId, false)
    const changes: Array<{ id: string; saved: boolean }> = []
    const cachedStatuses: Array<Promise<boolean | undefined>> = []
    const onFavoriteChange = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; saved: boolean }>).detail
      changes.push(detail)
      cachedStatuses.push(favorites.getFavoriteStatus(detail.id))
    }
    document.addEventListener('journalfavoritechange', onFavoriteChange)
    claimNext
      .mockResolvedValueOnce({
        id: 'favorite-queued',
        ownerId: 'user-a',
        type: 'favorite',
        resourceId: postId,
        idempotencyKey: 'favorite-queued',
        leaseId: 'lease-favorite-queued',
      })
      .mockResolvedValueOnce(undefined)

    try {
      favoriteCreate.mockResolvedValueOnce(favoriteReceipt(postId))
      const result = await syncOfflineActions('user-a')

      expect(result).toEqual({ success: 1, failed: 0, errors: [] })
      expect(changes).toEqual([{ id: postId, saved: true }])
      await expect(Promise.all(cachedStatuses)).resolves.toEqual([true])
      await expect(favorites.getFavoriteStatus(postId)).resolves.toBe(true)
    } finally {
      document.removeEventListener('journalfavoritechange', onFavoriteChange)
    }
  })

  it('does not apply queued favorite results after the session changes during completion', async () => {
    const postId = '01900000-0000-7000-8000-000000000005'
    const favorites = useFavoritesStore()
    favorites.setKnownFavoriteStatus(postId, false)
    const setStatus = vi.spyOn(favorites, 'setKnownFavoriteStatus')
    const onFavoriteChange = vi.fn()
    document.addEventListener('journalfavoritechange', onFavoriteChange)
    claimNext.mockResolvedValueOnce({
      id: 'favorite-session-change',
      ownerId: 'user-a',
      type: 'favorite',
      resourceId: postId,
      idempotencyKey: 'favorite-session-change',
      leaseId: 'lease-favorite-session-change',
    })
    favoriteCreate.mockResolvedValueOnce(favoriteReceipt(postId))
    completeClaim.mockImplementationOnce(async () => {
      transitionAuthSessionScope('user-b')
      return true
    })

    try {
      const result = await syncOfflineActions('user-a')

      expect(result).toMatchObject({ success: 1, failed: 1 })
      expect(setStatus).not.toHaveBeenCalled()
      expect(onFavoriteChange).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('journalfavoritechange', onFavoriteChange)
    }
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

  it('does not claim work or acknowledge an empty queue to the worker while offline', async () => {
    Object.assign(navigator, { onLine: false })
    const reply = { postMessage: vi.fn() }
    setupSwSyncListener(() => 'user-a')
    const handler = vi.mocked(navigator.serviceWorker.addEventListener).mock.calls[0]?.[1]
    if (typeof handler !== 'function') throw new Error('Worker message handler not registered')

    await handler.call(navigator.serviceWorker, {
      data: { type: 'SYNC_OFFLINE_ACTIONS' },
      ports: [reply],
    } as unknown as MessageEvent)

    expect(claimNext).not.toHaveBeenCalled()
    expect(cleanupFailed).not.toHaveBeenCalled()
    expect(reply.postMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ ok: false })
    )
  })

  it('releases a claim returned after going offline without sending it', async () => {
    claimNext.mockResolvedValueOnce({
      id: 'like-offline',
      type: 'like',
      resourceId: 'post',
      leaseId: 'lease-offline',
    })
    const sync = syncOfflineActions('user-a')
    Object.assign(navigator, { onLine: false })

    await expect(sync).resolves.toMatchObject({ success: 0, errors: [{ id: 'network' }] })
    expect(releaseClaim).toHaveBeenCalledExactlyOnceWith('like-offline', 'lease-offline')
    expect(likePost).not.toHaveBeenCalled()
    expect(failClaim).not.toHaveBeenCalled()
    expect(cleanupFailed).not.toHaveBeenCalled()
  })

  it('preserves the last retry and the original key if a request fails while offline', async () => {
    const action = {
      id: 'favorite-offline',
      type: 'favorite',
      resourceId: '01900000-0000-7000-8000-000000000003',
      idempotencyKey: 'original-key',
      retryCount: 2,
    }
    claimNext.mockResolvedValueOnce({ ...action, leaseId: 'before' })
    favoriteCreate.mockImplementationOnce(async () => {
      Object.assign(navigator, { onLine: false })
      throw new Error('Connection lost')
    })

    const interrupted = await syncOfflineActions('user-a')

    expect(releaseClaim).toHaveBeenCalledExactlyOnceWith(action.id, 'before')
    expect(failClaim).not.toHaveBeenCalled()
    expect(cleanupFailed).not.toHaveBeenCalled()
    expect(interrupted).toMatchObject({ success: 0, failed: 1, errors: [{ id: 'network' }] })

    Object.assign(navigator, { onLine: true })
    claimNext.mockResolvedValueOnce({ ...action, leaseId: 'after' })
    await expect(syncOfflineActions('user-a')).resolves.toEqual({
      success: 1,
      failed: 0,
      errors: [],
    })
    expect(favoriteCreate).toHaveBeenCalledTimes(2)
    for (const call of favoriteCreate.mock.calls) {
      expect(call[2]).toMatchObject({ idempotencyKey: 'original-key' })
    }
    expect(completeClaim).toHaveBeenCalledExactlyOnceWith(action.id, 'after')
  })

  it('commits a confirmed write after going offline but does not claim the next action', async () => {
    const postId = '01900000-0000-7000-8000-000000000004'
    claimNext.mockResolvedValueOnce({
      id: 'favorite-confirmed',
      type: 'favorite',
      resourceId: postId,
      leaseId: 'lease-confirmed',
    })
    favoriteCreate.mockImplementationOnce(async () => {
      Object.assign(navigator, { onLine: false })
      return favoriteReceipt(postId)
    })
    const onFavoriteChange = vi.fn()
    document.addEventListener('journalfavoritechange', onFavoriteChange)
    try {
      const result = await syncOfflineActions('user-a')

      expect(claimNext).toHaveBeenCalledOnce()
      expect(completeClaim).toHaveBeenCalledExactlyOnceWith('favorite-confirmed', 'lease-confirmed')
      expect(releaseClaim).not.toHaveBeenCalled()
      expect(result).toMatchObject({ success: 1, errors: [{ id: 'network' }] })
      expect(onFavoriteChange).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ detail: { id: postId, saved: true } })
      )
    } finally {
      document.removeEventListener('journalfavoritechange', onFavoriteChange)
    }
  })

  it('does not turn a lost completion receipt into a new attempt after a confirmed write', async () => {
    claimNext.mockResolvedValueOnce({
      id: 'like-confirmed',
      type: 'like',
      resourceId: 'post',
      leaseId: 'lease-confirmed',
    })
    completeClaim.mockResolvedValueOnce(false)

    const result = await syncOfflineActions('user-a')

    expect(likePost).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ success: 0, failed: 1, errors: [{ id: 'like-confirmed' }] })
    expect(failClaim).not.toHaveBeenCalled()
    expect(releaseClaim).not.toHaveBeenCalled()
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

  it('rejects an empty claim from the previous session without cleaning up its queue', async () => {
    const pending = Promise.withResolvers<undefined>()
    claimNext.mockReturnValueOnce(pending.promise)
    const sync = syncOfflineActions('user-a')
    expect(claimNext).toHaveBeenCalledOnce()
    transitionAuthSessionScope('user-b')
    pending.resolve(undefined)

    await expect(sync).resolves.toEqual({
      success: 0,
      failed: 1,
      errors: [{ id: 'session', error: 'Authentication session changed during sync' }],
    })
    expect(cleanupFailed).not.toHaveBeenCalled()
    expect(releaseClaim).not.toHaveBeenCalled()
  })

  it('releases a claim returned to an expired session without sending it', async () => {
    claimNext.mockResolvedValueOnce({
      id: 'like-a',
      type: 'like',
      ownerId: 'user-a',
      resourceId: 'post',
      leaseId: 'lease-a',
    })
    const sync = syncOfflineActions('user-a')
    transitionAuthSessionScope('user-b')

    await expect(sync).resolves.toMatchObject({
      success: 0,
      failed: 1,
      errors: [{ id: 'session' }],
    })
    expect(releaseClaim).toHaveBeenCalledExactlyOnceWith('like-a', 'lease-a')
    expect(likePost).not.toHaveBeenCalled()
    expect(completeClaim).not.toHaveBeenCalled()
    expect(failClaim).not.toHaveBeenCalled()
  })

  it('stops claiming actions if the session ends while a completed action is being removed', async () => {
    claimNext.mockResolvedValueOnce({
      id: 'like-a',
      type: 'like',
      ownerId: 'user-a',
      resourceId: 'post',
      leaseId: 'lease-a',
    })
    completeClaim.mockImplementationOnce(async () => {
      transitionAuthSessionScope(null)
      return true
    })

    const result = await syncOfflineActions('user-a')

    expect(claimNext).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ success: 1, failed: 1, errors: [{ id: 'session' }] })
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

  it('syncs directly when an old controller remains after unregistration', async () => {
    vi.mocked(navigator.serviceWorker.getRegistration).mockResolvedValueOnce(undefined)
    claimNext.mockResolvedValue(undefined)

    await triggerSync('user-a')

    expect(syncRegister).not.toHaveBeenCalled()
    expect(claimNext).toHaveBeenCalledExactlyOnceWith('user-a', expect.anything())
  })

  it('syncs directly when the background sync constructor is unavailable', async () => {
    vi.stubGlobal('ServiceWorkerRegistration', undefined)
    claimNext.mockResolvedValue(undefined)

    await triggerSync('user-a')

    expect(syncRegister).not.toHaveBeenCalled()
    expect(claimNext).toHaveBeenCalledOnce()
  })

  it('falls back to direct sync if registration lookup fails', async () => {
    vi.mocked(navigator.serviceWorker.getRegistration).mockRejectedValueOnce(
      new Error('unavailable')
    )
    claimNext.mockResolvedValue(undefined)

    await triggerSync('user-a')

    expect(syncRegister).not.toHaveBeenCalled()
    expect(claimNext).toHaveBeenCalledOnce()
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

  it('does not acknowledge completion while another client holds an action claim', async () => {
    const request = Promise.withResolvers<void>()
    favoriteCreate.mockReturnValueOnce(request.promise)
    claimNext
      .mockResolvedValueOnce({
        id: 'favorite-shared',
        ownerId: 'user-a',
        type: 'favorite',
        resourceId: '01900000-0000-7000-8000-000000000002',
        idempotencyKey: 'favorite-shared',
        leaseId: 'lease-shared',
      })
      .mockResolvedValue(undefined)
    queueStats.mockResolvedValue({ total: 1, pending: 0, failed: 0 })
    const activeReply = { postMessage: vi.fn() }
    const idleReply = { postMessage: vi.fn() }
    setupSwSyncListener(() => 'user-a')
    const handler = vi.mocked(navigator.serviceWorker.addEventListener).mock.calls[0]?.[1]
    if (typeof handler !== 'function') throw new Error('Worker message handler not registered')
    expect(handler).toBeTypeOf('function')
    const send = (reply: typeof activeReply) =>
      handler.call(navigator.serviceWorker, {
        data: { type: 'SYNC_OFFLINE_ACTIONS' },
        ports: [reply],
      } as unknown as MessageEvent)
    const activeSync = send(activeReply)
    await vi.waitFor(() => expect(favoriteCreate).toHaveBeenCalledOnce())

    await send(idleReply)

    expect(idleReply.postMessage).toHaveBeenCalledWith({
      ok: false,
      result: { success: 0, failed: 0, errors: [] },
    })
    request.reject(new Error('Temporary network failure'))
    await activeSync
    expect(activeReply.postMessage).toHaveBeenCalledWith({
      ok: false,
      result: {
        success: 0,
        failed: 1,
        errors: [{ id: 'favorite-shared', error: 'Temporary network failure' }],
      },
    })
    expect(queueStats).toHaveBeenCalledWith('user-a')
  })

  it.each([
    ['cleanup', cleanupFailed],
    ['final queue check', queueStats],
  ] as const)('does not acknowledge a replaced session during %s', async (_, step) => {
    claimNext.mockResolvedValue(undefined)
    step.mockImplementationOnce(async () => {
      transitionAuthSessionScope('user-a')
      return { total: 0, pending: 0, failed: 0 }
    })
    const reply = { postMessage: vi.fn() }
    setupSwSyncListener(() => 'user-a')
    const handler = vi.mocked(navigator.serviceWorker.addEventListener).mock.calls[0]?.[1]
    if (typeof handler !== 'function') throw new Error('Worker message handler not registered')

    await handler.call(navigator.serviceWorker, {
      data: { type: 'SYNC_OFFLINE_ACTIONS' },
      ports: [reply],
    } as unknown as MessageEvent)

    expect(step).toHaveBeenCalledWith('user-a')
    expect(reply.postMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ ok: false })
    )
  })

  it('acknowledges an empty owner queue after synchronization', async () => {
    claimNext.mockResolvedValue(undefined)
    const reply = { postMessage: vi.fn() }
    setupSwSyncListener(() => 'user-a')
    const handler = vi.mocked(navigator.serviceWorker.addEventListener).mock.calls[0]?.[1]
    if (typeof handler !== 'function') throw new Error('Worker message handler not registered')

    await handler.call(navigator.serviceWorker, {
      data: { type: 'SYNC_OFFLINE_ACTIONS' },
      ports: [reply],
    } as unknown as MessageEvent)

    expect(reply.postMessage).toHaveBeenCalledWith({
      ok: true,
      result: { success: 0, failed: 0, errors: [] },
    })
  })

  it('keeps background synchronization retryable when the queue cannot be read', async () => {
    claimNext.mockResolvedValue(undefined)
    queueStats.mockRejectedValueOnce(new Error('Storage unavailable'))
    const reply = { postMessage: vi.fn() }
    setupSwSyncListener(() => 'user-a')
    const handler = vi.mocked(navigator.serviceWorker.addEventListener).mock.calls[0]?.[1]
    if (typeof handler !== 'function') throw new Error('Worker message handler not registered')

    await handler.call(navigator.serviceWorker, {
      data: { type: 'SYNC_OFFLINE_ACTIONS' },
      ports: [reply],
    } as unknown as MessageEvent)

    expect(reply.postMessage).toHaveBeenCalledWith({ ok: false, error: 'Storage unavailable' })
  })
})
