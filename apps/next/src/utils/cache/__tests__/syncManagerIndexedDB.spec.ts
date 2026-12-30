import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { favoriteService } from '@/api/favoriteService'
import { assertUuidV7String } from '@/types/publicId'
import { CACHE_DB_VERSION, upgradeCacheDatabase } from '../idbSchema'

const mocks = vi.hoisted(() => ({
  openDatabase: vi.fn<() => Promise<IDBDatabase>>(),
  favoriteCreate: vi.fn<typeof favoriteService.create>(),
  favoriteRemove: vi.fn<typeof favoriteService.removeByPostId>(),
}))

vi.mock('../idbConnection', () => ({ openCacheDatabase: mocks.openDatabase }))
vi.mock('@/api/favoriteService', () => ({
  favoriteService: {
    create: mocks.favoriteCreate,
    removeByPostId: mocks.favoriteRemove,
  },
}))
vi.mock('@/api/commentService', () => ({
  commentService: { createComment: vi.fn() },
}))
vi.mock('@/api/postService', () => ({
  postService: { likePost: vi.fn(), unlikePost: vi.fn() },
}))

const postId = assertUuidV7String('01900000-0000-7000-8000-000000000001')
const independentPostId = assertUuidV7String('01900000-0000-7000-8000-000000000002')
const favoriteReceipt = (resourceId: typeof postId = postId) => ({
  id: resourceId,
  post_id: resourceId,
  created_at: '2026-12-17T00:00:00Z',
})

describe('offline sync with IndexedDB claims', () => {
  let database: IDBDatabase
  let queue: typeof import('../offlineQueue')
  let sync: typeof import('../syncManager')

  beforeEach(async () => {
    vi.resetModules()
    vi.resetAllMocks()
    vi.stubGlobal('navigator', {})
    const factory = new IDBFactory()
    database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open('offline-sync-test', CACHE_DB_VERSION)
      request.onupgradeneeded = () => {
        upgradeCacheDatabase(request.result, request.transaction, 0)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    mocks.openDatabase.mockResolvedValue(database)
    queue = await import('../offlineQueue')
    sync = await import('../syncManager')
    const { transitionAuthSessionScope } = await import('@/services/authSessionScope')
    transitionAuthSessionScope('user-a')
  })

  afterEach(() => {
    sync.disposeAutoSync()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    database.close()
  })

  it('replays an enqueue that commits after the online scan found an empty queue', async () => {
    const network = { onLine: false }
    vi.stubGlobal('navigator', network)
    const cleanup = vi.spyOn(queue, 'cleanupFailedActions')
    mocks.favoriteRemove.mockResolvedValue(favoriteReceipt())
    sync.setupAutoSync(() => 'user-a')
    network.onLine = true
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledOnce())

    // The offline click can still be waiting for a lazy import during the online event.
    await queue.addOfflineAction('unfavorite', postId, 'user-a')
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledTimes(2))
    expect(mocks.favoriteRemove).toHaveBeenCalledExactlyOnceWith(postId, expect.any(Object))
    expect(await queue.getQueueStats()).toEqual({ total: 0, pending: 0, failed: 0 })
  })

  it('confirms enqueue before the worker answers and replays once if it declines', async () => {
    const network = { onLine: false }
    vi.stubGlobal('navigator', network)
    sync.setupAutoSync(() => 'user-a')
    network.onLine = true
    const scheduled = Promise.withResolvers<boolean>()
    const schedule = vi
      .spyOn(await import('../swRegister'), 'requestOfflineSync')
      .mockReturnValue(scheduled.promise)
    mocks.favoriteRemove.mockResolvedValue(favoriteReceipt())

    const id = await queue.addOfflineAction('unfavorite', postId, 'user-a')
    expect(await queue.getPendingActions('user-a')).toMatchObject([{ id }])
    expect(mocks.favoriteRemove).not.toHaveBeenCalled()
    scheduled.resolve(false)
    await vi.waitFor(async () => expect((await queue.getQueueStats()).total).toBe(0))
    expect(mocks.favoriteRemove).toHaveBeenCalledOnce()
    expect(schedule).toHaveBeenCalledOnce()
  })

  it.each(['offline', 'switched owner', 'disposed', 'scheduled'])(
    'leaves the committed action pending without direct replay when %s',
    async (state) => {
      const network = { onLine: false }
      vi.stubGlobal('navigator', network)
      let owner = 'user-a'
      sync.setupAutoSync(() => owner)
      network.onLine = true
      const scheduled = Promise.withResolvers<boolean>()
      vi.spyOn(await import('../swRegister'), 'requestOfflineSync').mockReturnValue(
        scheduled.promise
      )
      const claim = vi.spyOn(queue, 'claimNextOfflineAction')
      const id = await queue.addOfflineAction('unfavorite', postId, owner)
      if (state === 'offline') network.onLine = false
      if (state === 'switched owner') owner = 'user-b'
      if (state === 'disposed') sync.disposeAutoSync()
      scheduled.resolve(state === 'scheduled')

      expect(await queue.getPendingActions('user-a')).toMatchObject([{ id, retryCount: 0 }])
      expect(claim).not.toHaveBeenCalled()
      expect(mocks.favoriteRemove).not.toHaveBeenCalled()
    }
  )

  it('preserves the last retry and untouched actions when the network drops during replay', async () => {
    const network = { onLine: true }
    vi.stubGlobal('navigator', network)
    const first = await queue.addOfflineAction('unfavorite', postId, 'user-a')
    await queue.updateActionStatus(first, 'failed', true)
    await queue.updateActionStatus(first, 'failed', true)
    const second = await queue.addOfflineAction('unfavorite', independentPostId, 'user-a')
    mocks.favoriteRemove.mockImplementation(async () => {
      network.onLine = false
      throw new TypeError('Offline')
    })

    const result = await sync.syncOfflineActions('user-a')
    expect(await queue.getPendingActions('user-a')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: first, retryCount: 2, status: 'pending' }),
        expect.objectContaining({ id: second, retryCount: 0, status: 'pending' }),
      ])
    )
    expect(result).toMatchObject({ success: 0, failed: 1, errors: [{ id: 'network' }] })
    expect(await sync.syncOfflineActions('user-a')).toMatchObject({ success: 0, failed: 1 })
    expect(mocks.favoriteRemove).toHaveBeenCalledOnce()

    network.onLine = true
    mocks.favoriteRemove.mockResolvedValue(favoriteReceipt())
    expect(await sync.syncOfflineActions('user-a')).toEqual({ success: 2, failed: 0, errors: [] })
    expect(await queue.getQueueStats()).toEqual({ total: 0, pending: 0, failed: 0 })
  })

  it('reports a storage failure to the worker instead of acknowledging an empty queue', async () => {
    const worker = new EventTarget()
    vi.stubGlobal('navigator', { serviceWorker: worker })
    const reply = vi.fn()
    const request = () =>
      worker.dispatchEvent(
        Object.assign(new Event('message'), {
          data: { type: 'SYNC_OFFLINE_ACTIONS' },
          ports: [{ postMessage: reply }],
        })
      )
    mocks.openDatabase.mockRejectedValueOnce(new DOMException('Queue unavailable', 'TimeoutError'))
    sync.setupSwSyncListener(() => 'user-a')
    try {
      request()
      await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce())
      expect(reply).toHaveBeenCalledWith({ ok: false, error: 'Queue unavailable' })
      expect(mocks.favoriteCreate).not.toHaveBeenCalled()
      request()
      await vi.waitFor(() => expect(reply).toHaveBeenCalledTimes(2))
      expect(reply).toHaveBeenLastCalledWith({
        ok: true,
        result: { success: 0, failed: 0, errors: [] },
      })
    } finally {
      sync.disposeSwSyncListener()
    }
  })

  it('retries an earlier favorite before removal even when UUID casing differs', async () => {
    const original = assertUuidV7String('01900000-0000-7000-8000-00000000ABCD')
    const later = original.toLowerCase()
    mocks.favoriteCreate.mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({
      id: original,
      post_id: original,
      created_at: '2026-12-17T00:00:00Z',
    })
    mocks.favoriteRemove.mockResolvedValue(favoriteReceipt())
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const favoriteId = await queue.addOfflineAction('favorite', original, 'user-a')
    clock.mockReturnValue(2_000)
    await queue.addOfflineAction('unfavorite', later, 'user-a')

    expect(await sync.syncOfflineActions('user-a')).toEqual({
      success: 0,
      failed: 1,
      errors: [{ id: favoriteId, error: 'Offline' }],
    })
    expect(mocks.favoriteRemove).not.toHaveBeenCalled()

    expect(await sync.syncOfflineActions('user-a')).toEqual({ success: 2, failed: 0, errors: [] })
    expect(mocks.favoriteCreate).toHaveBeenCalledTimes(2)
    expect(mocks.favoriteCreate).toHaveBeenLastCalledWith(
      original,
      {},
      expect.objectContaining({ idempotencyKey: favoriteId })
    )
    expect(mocks.favoriteRemove).toHaveBeenCalledExactlyOnceWith(later, expect.any(Object))
    expect(await queue.getQueueStats()).toEqual({ total: 0, pending: 0, failed: 0 })
  })

  it('preserves the last favorite intent when the clock moves backwards', async () => {
    const calls: string[] = []
    mocks.favoriteRemove.mockImplementation(async () => {
      calls.push('unfavorite')
      return favoriteReceipt()
    })
    mocks.favoriteCreate.mockImplementation(async (resourceId) => {
      calls.push('favorite')
      return { id: resourceId, post_id: resourceId, created_at: '2026-12-17T00:00:00Z' }
    })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(2_000)
    await queue.addOfflineAction('unfavorite', postId, 'user-a')
    clock.mockReturnValue(1_000)
    await queue.addOfflineAction('favorite', postId, 'user-a')

    expect(await sync.syncOfflineActions('user-a')).toEqual({ success: 2, failed: 0, errors: [] })
    expect(calls).toEqual(['unfavorite', 'favorite'])
    expect(await queue.getQueueStats()).toEqual({ total: 0, pending: 0, failed: 0 })
  })

  it('preserves the last favorite intent across retries without blocking other posts', async () => {
    const serverFavorites = new Set([postId])
    mocks.favoriteCreate.mockImplementation(async (resourceId) => {
      serverFavorites.add(resourceId)
      return { id: resourceId, post_id: resourceId, created_at: '2026-12-17T00:00:00Z' }
    })
    mocks.favoriteRemove.mockImplementation(async (resourceId) =>
      serverFavorites.delete(resourceId) ? favoriteReceipt(resourceId) : undefined
    )
    mocks.favoriteRemove.mockImplementationOnce(async (resourceId) => {
      serverFavorites.delete(resourceId)
      throw new Error('Response lost after deletion')
    })

    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const unfavoriteId = await queue.addOfflineAction('unfavorite', postId, 'user-a')
    clock.mockReturnValue(2_000)
    const favoriteId = await queue.addOfflineAction('favorite', postId, 'user-a')
    clock.mockReturnValue(3_000)
    const independentFavoriteId = await queue.addOfflineAction(
      'favorite',
      independentPostId,
      'user-a'
    )
    clock.mockReturnValue(10_000)

    const firstResult = await sync.syncOfflineActions('user-a')

    expect.soft(firstResult).toEqual({
      success: 1,
      failed: 1,
      errors: [{ id: unfavoriteId, error: 'Response lost after deletion' }],
    })
    expect.soft(serverFavorites.has(postId)).toBe(false)
    expect.soft(serverFavorites.has(independentPostId)).toBe(true)
    expect.soft(await queue.getQueueStats()).toEqual({ total: 2, pending: 1, failed: 1 })
    expect
      .soft(await queue.getPendingActions('user-a'))
      .toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: unfavoriteId, status: 'failed', retryCount: 1 }),
          expect.objectContaining({ id: favoriteId, status: 'pending', retryCount: 0 }),
        ])
      )
    expect.soft(mocks.favoriteCreate).toHaveBeenCalledExactlyOnceWith(
      independentPostId,
      {},
      expect.objectContaining({
        idempotencyKey: independentFavoriteId,
        signal: expect.any(AbortSignal),
      })
    )

    const retryResult = await sync.syncOfflineActions('user-a')

    expect.soft(retryResult).toEqual({ success: 2, failed: 0, errors: [] })
    expect.soft(serverFavorites.has(postId)).toBe(true)
    expect.soft(serverFavorites.has(independentPostId)).toBe(true)
    expect.soft(await queue.getQueueStats()).toEqual({ total: 0, pending: 0, failed: 0 })
    expect.soft(mocks.favoriteRemove).toHaveBeenCalledTimes(2)
    expect
      .soft(mocks.favoriteCreate)
      .toHaveBeenLastCalledWith(
        postId,
        {},
        expect.objectContaining({ idempotencyKey: favoriteId, signal: expect.any(AbortSignal) })
      )
  })
})
