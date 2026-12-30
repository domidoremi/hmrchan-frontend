import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDBCursor as FakeCursor, IDBFactory, IDBIndex } from 'fake-indexeddb'
import type { FavoriteResponse } from '@/api/favoriteService'
import { assertUuidV7String } from '@/types/publicId'

vi.mock('@/api/favoriteService', () => ({
  favoriteService: { create: vi.fn(), removeByPostId: vi.fn() },
}))
vi.mock('@/api/commentService', () => ({ commentService: { createComment: vi.fn() } }))
vi.mock('@/api/postService', () => ({ postService: {} }))

const POST_ID = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
const OTHER_POST_ID = '01890f47-6a35-7cc4-8a2d-7f5b56c9e002'

describe('offline replay in IndexedDB', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('indexedDB', new IDBFactory())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each([
    ['unfavorite', 'favorite'],
    ['unlike', 'like'],
  ] as const)('replays %s before a later %s even after reopening', async (first, last) => {
    const { addOfflineAction } = await import('../offlineQueue')
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
    const earlier = await addOfflineAction(first, POST_ID, 'user-a')
    clock.mockReturnValue(2000)
    const later = await addOfflineAction(last, POST_ID, 'user-a')
    vi.resetModules()
    const { claimNextOfflineAction, completeClaimedAction } = await import('../offlineQueue')
    const claim = await claimNextOfflineAction('user-a')
    expect(claim).toMatchObject({ id: earlier, idempotencyKey: earlier })
    await expect(completeClaimedAction(earlier, claim!.leaseId!)).resolves.toBe(true)
    await expect(claimNextOfflineAction('user-a')).resolves.toMatchObject({ id: later })
  })

  it('leaves storage alone if the current owner is blank', async () => {
    const { clearOfflineActions } = await import('../offlineQueue')
    const open = vi.spyOn(indexedDB, 'open')
    await clearOfflineActions('   ')
    expect(open).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'removes only the departing account’s actions, including leases (owner index: %s)',
    async (hasOwnerIndex) => {
      if (!hasOwnerIndex) {
        const { CACHE_DB_NAME, CACHE_DB_VERSION, STORES, upgradeCacheDatabase } =
          await import('../idbSchema')
        await new Promise<void>((resolve, reject) => {
          const request = indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION)
          request.onupgradeneeded = () => {
            upgradeCacheDatabase(request.result, request.transaction, 0)
            request.transaction!.objectStore(STORES.OFFLINE_QUEUE).deleteIndex('ownerId')
          }
          request.onsuccess = () => {
            request.result.close()
            resolve()
          }
          request.onerror = () => reject(request.error)
        })
      }

      const { addOfflineAction, claimNextOfflineAction, clearOfflineActions, failClaimedAction } =
        await import('../offlineQueue')
      const failed = await addOfflineAction('favorite', POST_ID, 'user-a')
      const leased = await addOfflineAction('comment', POST_ID, 'user-a')
      const other = await addOfflineAction('like', POST_ID, 'user-b')
      const claim = await claimNextOfflineAction('user-a')
      await failClaimedAction(failed, claim!.leaseId!)
      await expect(
        claimNextOfflineAction('user-a', { excludeIds: new Set([failed]) })
      ).resolves.toMatchObject({ id: leased })
      await addOfflineAction('like', POST_ID, 'user-a')
      const otherClaim = await claimNextOfflineAction('user-b')
      const pending = await addOfflineAction('unlike', POST_ID, 'user-b')

      await clearOfflineActions('user-a')
      vi.resetModules()
      const { getQueueStats, completeClaimedAction, getPendingActions } =
        await import('../offlineQueue')
      await expect(getQueueStats()).resolves.toEqual({ total: 2, pending: 1, failed: 0 })
      await expect(completeClaimedAction(other, otherClaim!.leaseId!)).resolves.toBe(true)
      await expect(getPendingActions('user-b')).resolves.toMatchObject([
        { id: pending, idempotencyKey: pending, retryCount: 0 },
      ])
    }
  )

  it('rolls back a partial logout cleanup and reports a transaction abort', async () => {
    const { addOfflineAction, clearOfflineActions, getPendingActions } =
      await import('../offlineQueue')
    const first = await addOfflineAction('favorite', POST_ID, 'user-a')
    const second = await addOfflineAction('comment', POST_ID, 'user-a')
    const originalDelete = FakeCursor.prototype.delete
    vi.spyOn(FakeCursor.prototype, 'delete').mockImplementationOnce(function (this: IDBCursor) {
      const request = originalDelete.call(this)
      request.onsuccess = () => request.transaction!.abort()
      return request
    })

    await expect(clearOfflineActions('user-a')).rejects.toMatchObject({ name: 'AbortError' })
    expect((await getPendingActions('user-a')).map(({ id }) => id)).toEqual([first, second])
  })

  it('keeps both changes in insertion order when time stands still or moves backwards', async () => {
    const { addOfflineAction, getPendingActions, claimNextOfflineAction } =
      await import('../offlineQueue')
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
    const first = await addOfflineAction('unfavorite', POST_ID, 'user-a')
    const second = await addOfflineAction('favorite', POST_ID, 'user-a')
    clock.mockReturnValue(900)
    const third = await addOfflineAction('unfavorite', POST_ID, 'user-a')
    expect((await getPendingActions('user-a')).map((action) => action.id)).toEqual([
      first,
      second,
      third,
    ])
    await expect(claimNextOfflineAction('user-a')).resolves.toMatchObject({ id: first })
  })

  it('preserves legacy actions when an existing queue has no timestamp index', async () => {
    const { CACHE_DB_NAME, CACHE_DB_VERSION, STORES, upgradeCacheDatabase } =
      await import('../idbSchema')
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION)
      request.onupgradeneeded = () => {
        upgradeCacheDatabase(request.result, request.transaction, 0)
        const store = request.transaction!.objectStore(STORES.OFFLINE_QUEUE)
        store.deleteIndex('timestamp')
        store.add({
          id: 'unfavorite-legacy',
          idempotencyKey: 'old-key',
          resourceId: POST_ID,
          ownerId: 'user-a',
          type: 'unfavorite',
          timestamp: 2000,
          retryCount: 1,
          status: 'failed',
        })
      }
      request.onsuccess = () => {
        request.result.close()
        resolve()
      }
      request.onerror = () => reject(request.error)
    })
    const { addOfflineAction } = await import('../offlineQueue')
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    const later = await addOfflineAction('favorite', POST_ID, 'user-a')
    vi.resetModules()
    const { claimNextOfflineAction, getPendingActions } = await import('../offlineQueue')
    expect((await getPendingActions('user-a')).map((action) => action.id)).toEqual([
      'unfavorite-legacy',
      later,
    ])
    await expect(claimNextOfflineAction('user-a')).resolves.toMatchObject({
      id: 'unfavorite-legacy',
      idempotencyKey: 'old-key',
      retryCount: 1,
    })
  })

  it('serializes simultaneous writes from separate connections at the same time', async () => {
    const tabA = await import('../offlineQueue')
    vi.resetModules()
    const tabB = await import('../offlineQueue')
    await tabA.getPendingActions('user-a')
    await tabB.getPendingActions('user-a')
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    const ids = await Promise.all([
      tabA.addOfflineAction('unlike', POST_ID, 'user-a'),
      tabB.addOfflineAction('like', POST_ID, 'user-a'),
    ])
    expect((await tabB.getPendingActions('user-a')).map((action) => action.id)).toEqual(ids)
    await expect(tabA.claimNextOfflineAction('user-a')).resolves.toMatchObject({ id: ids[0] })
    await expect(tabB.claimNextOfflineAction('user-a')).resolves.toBeUndefined()
  })

  it('does not let another tab overtake a live lease, but leaves other posts available', async () => {
    const { addOfflineAction, claimNextOfflineAction, completeClaimedAction } =
      await import('../offlineQueue')
    const first = await addOfflineAction('favorite', POST_ID, 'user-a')
    const later = await addOfflineAction('unfavorite', POST_ID.toUpperCase(), 'user-a')
    const [claim, otherClaim] = await Promise.all([
      claimNextOfflineAction('user-a'),
      claimNextOfflineAction('user-a'),
    ])
    expect([claim?.id, otherClaim?.id].filter(Boolean)).toEqual([first])
    const independent = await addOfflineAction('favorite', OTHER_POST_ID, 'user-a')
    await expect(claimNextOfflineAction('user-a')).resolves.toMatchObject({ id: independent })
    await expect(completeClaimedAction(first, (claim ?? otherClaim)!.leaseId!)).resolves.toBe(true)
    await expect(claimNextOfflineAction('user-a')).resolves.toMatchObject({ id: later })
  })

  it('retries an expired lease before its successor and ignores stale completion', async () => {
    const {
      addOfflineAction,
      claimNextOfflineAction,
      completeClaimedAction,
      OFFLINE_ACTION_LEASE_MS,
    } = await import('../offlineQueue')
    const first = await addOfflineAction('unlike', POST_ID, 'user-a')
    const later = await addOfflineAction('like', POST_ID, 'user-a')
    const original = await claimNextOfflineAction('user-a', { now: 1000 })
    const next = await claimNextOfflineAction('user-a', { now: 1000 + OFFLINE_ACTION_LEASE_MS })
    expect(next).toMatchObject({ id: first })
    await expect(completeClaimedAction(first, original!.leaseId!)).resolves.toBe(false)
    await expect(completeClaimedAction(first, next!.leaseId!)).resolves.toBe(true)
    await expect(claimNextOfflineAction('user-a')).resolves.toMatchObject({ id: later })
  })

  it('reports the newest outstanding favorite intent, including leases, across a reopen', async () => {
    const { addOfflineAction, claimNextOfflineAction } = await import('../offlineQueue')
    const first = await addOfflineAction('favorite', POST_ID.toUpperCase(), 'user-a')
    const claim = await claimNextOfflineAction('user-a')
    await addOfflineAction('unfavorite', POST_ID, 'user-b')
    await addOfflineAction('like', POST_ID, 'user-a')
    await addOfflineAction('unfavorite', OTHER_POST_ID, 'user-a')
    vi.resetModules()
    const { getQueuedFavoriteChange, completeClaimedAction, removeAction } =
      await import('../offlineQueue')
    await expect(getQueuedFavoriteChange('user-a', POST_ID)).resolves.toBe('favorite')
    await expect(getQueuedFavoriteChange('user-b', POST_ID)).resolves.toBe('unfavorite')
    const last = await addOfflineAction('unfavorite', POST_ID, 'user-a')
    await expect(getQueuedFavoriteChange('user-a', POST_ID)).resolves.toBe('unfavorite')
    await completeClaimedAction(first, claim!.leaseId!)
    await expect(getQueuedFavoriteChange('user-a', POST_ID)).resolves.toBe('unfavorite')
    await removeAction(last)
    await expect(getQueuedFavoriteChange('user-a', POST_ID)).resolves.toBeUndefined()
  })

  it('keeps retryable failures visible but not exhausted changes or failed reads', async () => {
    const { addOfflineAction, claimNextOfflineAction, failClaimedAction, getQueuedFavoriteChange } =
      await import('../offlineQueue')
    const id = await addOfflineAction('favorite', POST_ID, 'user-a')
    const error = new DOMException('Queue unavailable', 'InvalidStateError')
    vi.spyOn(IDBIndex.prototype, 'openCursor').mockImplementationOnce(() => {
      throw error
    })
    await expect(getQueuedFavoriteChange('user-a', POST_ID)).rejects.toBe(error)
    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(getQueuedFavoriteChange('user-a', POST_ID)).resolves.toBe('favorite')
      const claim = await claimNextOfflineAction('user-a')
      await failClaimedAction(id, claim!.leaseId!)
    }
    await expect(getQueuedFavoriteChange('user-a', POST_ID)).resolves.toBeUndefined()
  })

  it('allows the successor after the earlier change runs out of retries', async () => {
    const { addOfflineAction, claimNextOfflineAction, failClaimedAction } =
      await import('../offlineQueue')
    const first = await addOfflineAction('like', POST_ID, 'user-a')
    const later = await addOfflineAction('unlike', POST_ID, 'user-a')
    for (let attempt = 0; attempt < 3; attempt++) {
      const claim = await claimNextOfflineAction('user-a')
      expect(claim).toMatchObject({ id: first, retryCount: attempt })
      await expect(failClaimedAction(first, claim!.leaseId!)).resolves.toBe(true)
    }
    await expect(
      claimNextOfflineAction('user-a', { excludeIds: new Set([first]) })
    ).resolves.toMatchObject({ id: later })
  })

  it('rejects a failed insertion and never treats a failed claim as an empty queue', async () => {
    const { addOfflineAction, claimNextOfflineAction } = await import('../offlineQueue')
    await expect(
      addOfflineAction('comment', POST_ID, 'user-a', { bad: () => {} })
    ).rejects.toMatchObject({ name: 'DataCloneError' })
    const id = await addOfflineAction('like', POST_ID, 'user-a')
    const failure = new DOMException('Queue unavailable', 'InvalidStateError')
    vi.spyOn(IDBIndex.prototype, 'openCursor').mockImplementationOnce(() => {
      throw failure
    })
    await expect(claimNextOfflineAction('user-a')).rejects.toBe(failure)
    await expect(claimNextOfflineAction('user-a')).resolves.toMatchObject({ id })
  })

  it('syncs an independent comment while another window is still removing a favorite', async () => {
    const { addOfflineAction, getQueueStats } = await import('../offlineQueue')
    const { syncOfflineActions } = await import('../syncManager')
    const { transitionAuthSessionScope } = await import('@/services/authSessionScope')
    const { favoriteService } = await import('@/api/favoriteService')
    const { commentService } = await import('@/api/commentService')
    transitionAuthSessionScope('user-a')
    let finishRemove = () => {}
    vi.mocked(favoriteService.removeByPostId).mockImplementationOnce(
      () =>
        new Promise<FavoriteResponse>((resolve) => {
          finishRemove = () =>
            resolve({
              id: assertUuidV7String(OTHER_POST_ID),
              post_id: assertUuidV7String(POST_ID),
              created_at: '2026-11-11',
            })
        })
    )
    await addOfflineAction('unfavorite', POST_ID, 'user-a')
    const favorite = await addOfflineAction('favorite', POST_ID, 'user-a')
    await addOfflineAction('comment', POST_ID, 'user-a', { content: 'hello' })

    const firstSync = syncOfflineActions('user-a')
    await vi.waitFor(() => expect(favoriteService.removeByPostId).toHaveBeenCalledOnce())
    await expect(syncOfflineActions('user-a')).resolves.toMatchObject({ success: 1, failed: 0 })
    expect(commentService.createComment).toHaveBeenCalledOnce()
    expect(favoriteService.create).not.toHaveBeenCalled()
    finishRemove()
    await expect(firstSync).resolves.toMatchObject({ success: 2, failed: 0 })
    expect(favoriteService.create).toHaveBeenCalledExactlyOnceWith(
      POST_ID,
      {},
      expect.objectContaining({ idempotencyKey: favorite })
    )
    await expect(getQueueStats()).resolves.toMatchObject({ total: 0 })
  })

  it('reuses the original submission key after reopening and a failed sync', async () => {
    const { addOfflineAction } = await import('../offlineQueue')
    const key = 'original-favorite-submission'
    const id = await addOfflineAction('favorite', POST_ID, 'user-a', undefined, key)
    expect(id).not.toBe(key)
    vi.resetModules()
    const { getQueueStats } = await import('../offlineQueue')
    const { syncOfflineActions } = await import('../syncManager')
    const { transitionAuthSessionScope } = await import('@/services/authSessionScope')
    const { favoriteService } = await import('@/api/favoriteService')
    transitionAuthSessionScope('user-a')
    const create = vi.mocked(favoriteService.create).mockClear()
    create.mockRejectedValueOnce(new TypeError('Network interrupted'))
    await expect(syncOfflineActions('user-a')).resolves.toMatchObject({ success: 0, failed: 1 })
    await expect(syncOfflineActions('user-a')).resolves.toMatchObject({ success: 1, failed: 0 })
    expect(create.mock.calls.map(([, , config]) => config?.idempotencyKey)).toEqual([key, key])
    await expect(getQueueStats()).resolves.toMatchObject({ total: 0 })
  })

  it('defers the opposite change after a failure without blocking another account or action', async () => {
    const { addOfflineAction, claimNextOfflineAction, failClaimedAction, completeClaimedAction } =
      await import('../offlineQueue')
    const first = await addOfflineAction('favorite', POST_ID, 'user-a')
    const later = await addOfflineAction('unfavorite', POST_ID, 'user-a')
    const claim = await claimNextOfflineAction('user-a')
    await expect(failClaimedAction(first, claim!.leaseId!)).resolves.toBe(true)
    const sameBatch = { excludeIds: new Set([first]) }
    await expect(claimNextOfflineAction('user-a', sameBatch)).resolves.toBeUndefined()
    const other = await addOfflineAction('favorite', POST_ID, 'user-b')
    const like = await addOfflineAction('like', POST_ID, 'user-a')
    await expect(claimNextOfflineAction('user-b')).resolves.toMatchObject({ id: other })
    await expect(claimNextOfflineAction('user-a', sameBatch)).resolves.toMatchObject({ id: like })
    const retry = await claimNextOfflineAction('user-a')
    expect(retry).toMatchObject({ id: first, retryCount: 1, idempotencyKey: first })
    await expect(completeClaimedAction(first, retry!.leaseId!)).resolves.toBe(true)
    await expect(claimNextOfflineAction('user-a')).resolves.toMatchObject({ id: later })
  })
})
