import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const queueStore = new Map<string, Record<string, unknown>>()
const syncRegister = vi.fn()

vi.mock('../idb', () => ({
  STORES: {
    OFFLINE_QUEUE: 'offline_queue',
  },
  idbSet: vi.fn(async (_store: string, value: Record<string, unknown>) => {
    queueStore.set(String(value['id']), structuredClone(value))
  }),
  idbAddDurable: vi.fn(async (_store: string, value: Record<string, unknown>) => {
    queueStore.set(String(value['id']), structuredClone(value))
  }),
  idbDelete: vi.fn(async (_store: string, id: string) => {
    queueStore.delete(id)
  }),
  idbGetAll: vi.fn(async () =>
    Array.from(queueStore.values()).map((item) => structuredClone(item))
  ),
  idbDeleteByField: vi.fn(),
  idbUpdateFirst: vi.fn(
    async (
      _store: string,
      predicate: (value: Record<string, unknown>) => boolean,
      update: (value: Record<string, unknown>) => Record<string, unknown>,
      indexName?: string
    ) => {
      const entries = [...queueStore].sort(([leftId, left], [rightId, right]) => {
        if (indexName === 'timestamp') {
          const difference = Number(left['timestamp']) - Number(right['timestamp'])
          if (difference !== 0) return difference
        }
        return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
      })
      for (const [id, value] of entries) {
        const current = structuredClone(value)
        if (!predicate(current)) continue

        const updated = structuredClone(update(current))
        queueStore.set(id, updated)
        return structuredClone(updated)
      }
      return undefined
    }
  ),
  idbMutate: vi.fn(
    async (
      _store: string,
      id: string,
      mutate: (
        value: Record<string, unknown> | undefined
      ) => Record<string, unknown> | null | undefined
    ) => {
      const current = queueStore.get(id)
      const next = mutate(current ? structuredClone(current) : undefined)
      if (next === undefined) return false
      if (next === null) queueStore.delete(id)
      else queueStore.set(id, structuredClone(next))
      return true
    }
  ),
}))

import {
  addOfflineAction,
  claimNextOfflineAction,
  cleanupFailedActions,
  completeClaimedAction,
  failClaimedAction,
  getPendingActions,
  getQueueStats,
  hasPendingActions,
  OFFLINE_ACTION_LEASE_MS,
  releaseClaimedAction,
  removeAction,
  updateActionStatus,
} from '../offlineQueue'
import { idbAddDurable, idbGetAll } from '../idb'

describe('offlineQueue', () => {
  beforeEach(() => {
    queueStore.clear()
    syncRegister.mockReset()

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
          getRegistration: vi.fn(async () => ({ active: {} })),
          ready: Promise.resolve({
            sync: { register: syncRegister },
          }),
        },
      },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('propagates enqueue failure without scheduling replay or reporting success', async () => {
    const failure = new DOMException('Storage full', 'QuotaExceededError')
    vi.mocked(idbAddDurable).mockRejectedValueOnce(failure)
    await expect(addOfflineAction('favorite', 'post-1', 'user-a')).rejects.toBe(failure)
    expect(syncRegister).not.toHaveBeenCalled()
    expect(queueStore.size).toBe(0)
  })

  it('does not return an action ID or schedule replay before commit', async () => {
    let commit = () => {}
    vi.mocked(idbAddDurable).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          commit = resolve
        })
    )
    const success = vi.fn()
    const enqueue = addOfflineAction('favorite', 'post-1', 'user-a').then(success)
    await Promise.resolve()
    expect(success).not.toHaveBeenCalled()
    expect(syncRegister).not.toHaveBeenCalled()
    commit()
    await enqueue
    expect(success).toHaveBeenCalledWith(expect.stringContaining('favorite-post-1-'))
    await vi.waitFor(() => expect(syncRegister).toHaveBeenCalledWith('sync-offline-actions'))
  })

  it('stores offline actions and requests background sync when supported', async () => {
    const id = await addOfflineAction('favorite', 'post-1', 'user-a', { source: 'test' })

    expect(id).toContain('favorite-post-1-')
    const pending = await getPendingActions('user-a')
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({
      id,
      idempotencyKey: id,
      type: 'favorite',
      resourceId: 'post-1',
      retryCount: 0,
      status: 'pending',
    })
    await vi.waitFor(() => expect(syncRegister).toHaveBeenCalledWith('sync-offline-actions'))
  })

  it('confirms committed enqueue even if a service worker never becomes ready', async () => {
    Object.defineProperty(navigator.serviceWorker, 'ready', {
      value: new Promise<ServiceWorkerRegistration>(() => {}),
      configurable: true,
    })
    const id = await addOfflineAction('favorite', 'post-1', 'user-a')

    expect(queueStore.has(id)).toBe(true)
    expect(syncRegister).not.toHaveBeenCalled()
  })

  it('reports a committed action even if reading the service worker fails synchronously', async () => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      get() {
        throw new DOMException('Service worker unavailable', 'SecurityError')
      },
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const id = await addOfflineAction('favorite', 'post-1', 'user-a')

    expect(queueStore.has(id)).toBe(true)
    expect(syncRegister).not.toHaveBeenCalled()
  })

  it('retains committed actions when background sync registration fails', async () => {
    syncRegister.mockRejectedValueOnce(new Error('Background sync unavailable'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const id = await addOfflineAction('favorite', 'post-1', 'user-a')
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled())

    expect(queueStore.has(id)).toBe(true)
  })

  it('never exposes one account queued actions to another account', async () => {
    await addOfflineAction('favorite', 'post-account-bound', 'user-a')

    await expect(getPendingActions('user-a')).resolves.toHaveLength(1)
    await expect(getPendingActions('user-b')).resolves.toEqual([])
  })

  it('keeps duplicate same-resource actions when they are queued in the same millisecond', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1717214400000)

    const firstId = await addOfflineAction('favorite', 'post-duplicate', 'user-a')
    const secondId = await addOfflineAction('favorite', 'post-duplicate', 'user-a')

    expect(firstId).not.toBe(secondId)
    await expect(getPendingActions('user-a')).resolves.toMatchObject([
      {
        id: firstId,
        type: 'favorite',
        resourceId: 'post-duplicate',
        status: 'pending',
      },
      {
        id: secondId,
        type: 'favorite',
        resourceId: 'post-duplicate',
        status: 'pending',
      },
    ])
  })

  it('updates queue status, tracks retries, and cleans up exhausted items', async () => {
    const id = await addOfflineAction('comment', 'post-2', 'user-a', { content: 'hello' })

    await updateActionStatus(id, 'failed', true)
    await updateActionStatus(id, 'failed', true)
    await updateActionStatus(id, 'failed', true)

    expect(await hasPendingActions()).toBe(true)
    expect(await cleanupFailedActions()).toBe(1)
    expect(await getPendingActions('user-a')).toHaveLength(0)
  })

  it('does not recreate a removed action when a status update is in flight', async () => {
    const id = await addOfflineAction('favorite', 'post-removed', 'user-a')

    await Promise.all([updateActionStatus(id, 'failed', true), removeAction(id)])

    await expect(getQueueStats('user-a')).resolves.toMatchObject({ total: 0 })
    await expect(claimNextOfflineAction('user-a')).resolves.toBeUndefined()
  })

  it('counts both concurrent retry increments for the same action', async () => {
    const id = await addOfflineAction('favorite', 'post-retried', 'user-a')

    await Promise.all([
      updateActionStatus(id, 'failed', true),
      updateActionStatus(id, 'failed', true),
    ])

    await expect(getPendingActions('user-a')).resolves.toMatchObject([
      { id, status: 'failed', retryCount: 2 },
    ])
  })

  it('counts an exhausted action only once across concurrent cleanups for its owner', async () => {
    for (const ownerId of ['user-a', 'user-b']) {
      const id = await addOfflineAction('like', 'post-exhausted', ownerId)
      for (let attempt = 0; attempt < 3; attempt++) await updateActionStatus(id, 'failed', true)
    }

    const counts = await Promise.all([
      cleanupFailedActions('user-a'),
      cleanupFailedActions('user-a'),
    ])

    expect(counts.sort()).toEqual([0, 1])
    await expect(getQueueStats('user-a')).resolves.toMatchObject({ total: 0 })
    await expect(getQueueStats('user-b')).resolves.toMatchObject({ total: 1 })
  })

  it('reports queue statistics and removes completed actions', async () => {
    const favoriteId = await addOfflineAction('favorite', 'post-3', 'user-a')
    const commentId = await addOfflineAction('comment', 'post-4', 'user-a', {
      content: 'saved',
    })

    await updateActionStatus(commentId, 'failed', true)
    await removeAction(favoriteId)

    await expect(getQueueStats()).resolves.toEqual({
      total: 1,
      pending: 0,
      failed: 1,
    })
  })

  it('atomically gives a queued action to only one concurrent claimant', async () => {
    await addOfflineAction('favorite', 'post-claim', 'user-a')

    const [first, second] = await Promise.all([
      claimNextOfflineAction('user-a', { now: 1_000 }),
      claimNextOfflineAction('user-a', { now: 1_000 }),
    ])

    expect([first, second].filter(Boolean)).toHaveLength(1)
  })

  it('counts active claims only in their owner queue', async () => {
    await addOfflineAction('favorite', 'post-claim', 'user-a')
    await claimNextOfflineAction('user-a')
    await addOfflineAction('favorite', 'post-other', 'user-b')

    await expect(getQueueStats('user-a')).resolves.toEqual({ total: 1, pending: 0, failed: 0 })
    await expect(getQueueStats('user-b')).resolves.toEqual({ total: 1, pending: 1, failed: 0 })
    await expect(getQueueStats('user-c')).resolves.toEqual({ total: 0, pending: 0, failed: 0 })
    await expect(getQueueStats()).resolves.toEqual({ total: 2, pending: 1, failed: 0 })
  })

  it('requires a successful storage read before reporting an empty queue', async () => {
    const failure = new Error('Storage unavailable')
    vi.mocked(idbGetAll).mockImplementationOnce(async (_store, options) => {
      if (options?.throwOnError) throw failure
      return []
    })

    await expect(getQueueStats('user-a')).rejects.toBe(failure)
  })

  it('claims actions in timestamp order even when their primary keys sort differently', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const olderId = await addOfflineAction('unfavorite', 'post-ordered', 'user-a')
    now.mockReturnValue(2_000)
    const newerId = await addOfflineAction('favorite', 'post-ordered', 'user-a')

    const olderClaim = await claimNextOfflineAction('user-a')
    expect(olderClaim).toMatchObject({
      id: olderId,
      type: 'unfavorite',
      timestamp: 1_000,
    })
    await expect(completeClaimedAction(olderClaim!.id, olderClaim!.leaseId!)).resolves.toBe(true)
    await expect(claimNextOfflineAction('user-a')).resolves.toMatchObject({
      id: newerId,
      type: 'favorite',
      timestamp: 2_000,
    })
  })

  it('keeps newer actions behind an active lease while other resources can be claimed', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const olderId = await addOfflineAction('unfavorite', 'post-ordered', 'user-a')
    now.mockReturnValue(2_000)
    const newerId = await addOfflineAction('favorite', 'post-ordered', 'user-a')
    now.mockReturnValue(3_000)
    const otherId = await addOfflineAction('favorite', 'post-independent', 'user-a')
    const olderClaim = await claimNextOfflineAction('user-a')
    expect(olderClaim?.id).toBe(olderId)

    const claims = await Promise.all([
      claimNextOfflineAction('user-a'),
      claimNextOfflineAction('user-a'),
    ])
    expect(claims.filter(Boolean)).toMatchObject([{ id: otherId }])
    expect(queueStore.get(newerId)?.['status']).toBe('pending')
    await expect(completeClaimedAction(olderClaim!.id, olderClaim!.leaseId!)).resolves.toBe(true)
    await expect(claimNextOfflineAction('user-a')).resolves.toMatchObject({ id: newerId })
  })

  it('keeps newer actions behind an excluded failed action until its retry completes', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const olderId = await addOfflineAction('unfavorite', 'post-ordered', 'user-a')
    now.mockReturnValue(2_000)
    const newerId = await addOfflineAction('favorite', 'post-ordered', 'user-a')
    now.mockReturnValue(3_000)
    const otherId = await addOfflineAction('favorite', 'post-independent', 'user-a')
    const olderClaim = await claimNextOfflineAction('user-a')
    await expect(failClaimedAction(olderClaim!.id, olderClaim!.leaseId!)).resolves.toBe(true)
    const excludeIds = new Set([olderId])

    await expect(claimNextOfflineAction('user-a', { excludeIds })).resolves.toMatchObject({
      id: otherId,
    })
    await expect(claimNextOfflineAction('user-a', { excludeIds })).resolves.toBeUndefined()
    expect(queueStore.get(newerId)?.['status']).toBe('pending')
    const retry = await claimNextOfflineAction('user-a')
    expect(retry).toMatchObject({ id: olderId, retryCount: 1 })
    await expect(completeClaimedAction(retry!.id, retry!.leaseId!)).resolves.toBe(true)
    await expect(claimNextOfflineAction('user-a')).resolves.toMatchObject({ id: newerId })
  })

  it('does not block newer actions behind an excluded action with exhausted retries', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const olderId = await addOfflineAction('unfavorite', 'post-ordered', 'user-a')
    await updateActionStatus(olderId, 'failed', true)
    await updateActionStatus(olderId, 'failed', true)
    await updateActionStatus(olderId, 'failed', true)
    now.mockReturnValue(2_000)
    const newerId = await addOfflineAction('favorite', 'post-ordered', 'user-a')

    await expect(
      claimNextOfflineAction('user-a', { excludeIds: new Set([olderId]) })
    ).resolves.toMatchObject({ id: newerId })
  })

  it('does not block an account behind another account active or excluded action', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const otherId = await addOfflineAction('unfavorite', 'post-shared', 'user-b')
    await claimNextOfflineAction('user-b')
    now.mockReturnValue(2_000)
    const ownId = await addOfflineAction('favorite', 'post-shared', 'user-a')

    await expect(
      claimNextOfflineAction('user-a', { excludeIds: new Set([otherId]) })
    ).resolves.toMatchObject({ id: ownId })
  })

  it.each([0, 1])(
    'reclaims expired leases before newer actions and rejects stale completion (offset: %i)',
    async (offset) => {
      const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
      const olderId = await addOfflineAction('favorite', 'post-lease', 'user-a')
      now.mockReturnValue(2_000)
      const newerId = await addOfflineAction('unfavorite', 'post-lease', 'user-a')
      const firstClaim = await claimNextOfflineAction('user-a', { now: 2_000 })
      const secondClaim = await claimNextOfflineAction('user-a', {
        now: 2_000 + OFFLINE_ACTION_LEASE_MS + offset,
      })

      expect(firstClaim?.id).toBe(olderId)
      expect(secondClaim?.id).toBe(olderId)
      expect(firstClaim?.leaseId).toBeTruthy()
      expect(secondClaim?.leaseId).toBeTruthy()
      expect(secondClaim?.leaseId).not.toBe(firstClaim?.leaseId)
      await expect(completeClaimedAction(firstClaim!.id, firstClaim!.leaseId!)).resolves.toBe(false)
      await expect(completeClaimedAction(secondClaim!.id, secondClaim!.leaseId!)).resolves.toBe(
        true
      )
      await expect(getPendingActions('user-a')).resolves.toMatchObject([{ id: newerId }])
    }
  )

  it('releases a session-cancelled lease without consuming a retry attempt', async () => {
    await addOfflineAction('favorite', 'post-session', 'user-a')
    const claim = await claimNextOfflineAction('user-a', { now: 1_000 })

    await expect(releaseClaimedAction(claim!.id, claim!.leaseId!)).resolves.toBe(true)
    await expect(getPendingActions('user-a')).resolves.toEqual([
      expect.objectContaining({
        id: claim!.id,
        status: 'pending',
        retryCount: 0,
      }),
    ])
  })
})
