import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_DB_VERSION, STORES, upgradeCacheDatabase } from '../idbSchema'
import type { OfflineAction } from '../offlineQueue'

const mocks = vi.hoisted(() => ({ openDatabase: vi.fn() }))
vi.mock('../idbConnection', () => ({ openCacheDatabase: mocks.openDatabase }))

const now = 10_000

function action(
  id: string,
  timestamp: number,
  overrides: Partial<OfflineAction> = {}
): OfflineAction {
  return {
    id,
    idempotencyKey: id,
    ownerId: 'user-a',
    type: 'favorite',
    resourceId: id,
    timestamp,
    retryCount: 0,
    status: 'pending',
    ...overrides,
  }
}

describe('offline queue claims with IndexedDB cursor ordering', () => {
  let database: IDBDatabase
  let queue: typeof import('../offlineQueue')
  let idb: typeof import('../idb')

  beforeEach(async () => {
    vi.resetModules()
    mocks.openDatabase.mockReset()
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('IDBKeyRange', IDBKeyRange)
    const factory = new IDBFactory()
    database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open('offline-queue-test', CACHE_DB_VERSION)
      request.onupgradeneeded = () => {
        upgradeCacheDatabase(request.result, request.transaction, 0)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    mocks.openDatabase.mockResolvedValue(database)
    queue = await import('../offlineQueue')
    idb = await import('../idb')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    database.close()
  })

  async function seed(actions: OfflineAction[]) {
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(STORES.OFFLINE_QUEUE, 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
      const store = tx.objectStore(STORES.OFFLINE_QUEUE)
      actions.forEach((value) => store.put(value))
    })
  }

  it('clears only the departing account, including leased and failed actions', async () => {
    const retained = [
      action('a-pending', 1),
      action('a-syncing', 2, { status: 'syncing', leaseId: 'active', leaseExpiresAt: now + 1 }),
    ]
    await seed([
      ...retained,
      action('b-pending', 3, { ownerId: 'user-b' }),
      action('b-syncing', 4, { ownerId: 'user-b', status: 'syncing', leaseId: 'other' }),
      action('b-failed', 5, { ownerId: 'user-b', status: 'failed', retryCount: 3 }),
    ])

    await queue.clearOfflineActionsForOwner('user-b')

    expect(await idb.idbGetAll(STORES.OFFLINE_QUEUE)).toEqual(retained)
    expect(await queue.completeClaimedAction('b-syncing', 'other')).toBe(false)
    expect(await queue.completeClaimedAction('a-syncing', 'active')).toBe(true)
    expect(await queue.claimNextOfflineAction('user-a', { now })).toMatchObject({ id: 'a-pending' })
  })

  it('distinguishes a blank owner from an explicit full queue clear', async () => {
    const actions = [action('a', 1), action('b', 2, { ownerId: 'user-b' })]
    await seed(actions)
    await queue.clearOfflineActionsForOwner('   ')
    expect(await idb.idbGetAll(STORES.OFFLINE_QUEUE)).toEqual(actions)

    await queue.clearOfflineActions()
    expect(await idb.idbGetAll(STORES.OFFLINE_QUEUE)).toEqual([])
  })

  it('rolls back an aborted account cleanup without clearing the queue', async () => {
    const actions = [action('a', 1), action('b', 2, { ownerId: 'user-b' })]
    await seed(actions)
    const transaction = database.transaction.bind(database)
    vi.spyOn(database, 'transaction').mockImplementationOnce((...args) => {
      const tx = transaction(...args)
      queueMicrotask(() => tx.abort())
      return tx
    })

    await expect(queue.clearOfflineActionsForOwner('user-b')).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(await idb.idbGetAll(STORES.OFFLINE_QUEUE)).toEqual(actions)
  })

  it('claims an earlier unfavorite before a later favorite for the same post', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const earlierId = await queue.addOfflineAction('unfavorite', 'post-1', 'user-a')
    clock.mockReturnValue(2_000)
    const laterId = await queue.addOfflineAction('favorite', 'post-1', 'user-a')

    const earlier = await queue.claimNextOfflineAction('user-a', { now })
    expect(earlier).toMatchObject({ id: earlierId, type: 'unfavorite', timestamp: 1_000 })
    expect(await idb.idbGet(STORES.OFFLINE_QUEUE, earlierId)).toEqual(earlier)
    expect(await queue.claimNextOfflineAction('user-a', { now })).toBeUndefined()
    expect(await queue.completeClaimedAction(earlier!.id, earlier!.leaseId!)).toBe(true)
    expect(await queue.claimNextOfflineAction('user-a', { now })).toMatchObject({
      id: laterId,
      type: 'favorite',
      timestamp: 2_000,
    })
    expect(await queue.claimNextOfflineAction('user-a', { now })).toBeUndefined()
  })

  it('orders concurrent enqueues for a post even within one millisecond', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const [remove, save] = await Promise.all([
      queue.addOfflineAction('unfavorite', 'post-1', 'user-a'),
      queue.addOfflineAction('favorite', 'post-1', 'user-a'),
    ])

    const first = await queue.claimNextOfflineAction('user-a', { now })
    expect(first).toMatchObject({ id: remove, type: 'unfavorite' })
    if (!first?.leaseId) throw new Error('Expected the first claim to have a lease')
    expect(await queue.completeClaimedAction(remove, first.leaseId)).toBe(true)
    expect(await queue.claimNextOfflineAction('user-a', { now })).toMatchObject({
      id: save,
      type: 'favorite',
    })
  })

  it('rejects a failed ordered insert and leaves the previous entry claimable', async () => {
    const original = await queue.addOfflineAction('favorite', 'post-1', 'user-a')
    await expect(
      queue.addOfflineAction('favorite', 'post-2', 'user-a', { invalid: () => {} })
    ).rejects.toMatchObject({ name: 'DataCloneError' })
    expect(await queue.getQueueStats()).toEqual({ total: 1, pending: 1, failed: 0 })
    expect(await queue.claimNextOfflineAction('user-a', { now })).toMatchObject({ id: original })
  })

  it('reopens a missing queue once and rejects if it is still missing', async () => {
    const failure = new DOMException('Queue still missing', 'NotFoundError')
    mocks.openDatabase
      .mockRejectedValueOnce(new DOMException('Queue missing', 'NotFoundError'))
      .mockRejectedValueOnce(failure)

    await expect(queue.claimNextOfflineAction('user-a', { now })).rejects.toBe(failure)
    expect(mocks.openDatabase).toHaveBeenCalledTimes(2)
  })

  it('distinguishes an aborted claim from an empty queue and permits retry', async () => {
    await seed([action('pending', 1)])
    const transaction = database.transaction.bind(database)
    vi.spyOn(database, 'transaction').mockImplementationOnce((...args) => {
      const tx = transaction(...args)
      queueMicrotask(() => tx.abort())
      return tx
    })

    await expect(queue.claimNextOfflineAction('user-a', { now })).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(await queue.claimNextOfflineAction('user-a', { now })).toMatchObject({ id: 'pending' })
  })

  it('keeps chronological order while skipping ineligible and excluded actions', async () => {
    const skipped = [
      action('a-other-owner', 1, { ownerId: 'user-b' }),
      action('b-exhausted', 2, { status: 'failed', retryCount: 3 }),
      action('c-excluded', 3),
      action('d-active-lease', 4, {
        status: 'syncing',
        leaseId: 'active',
        leaseExpiresAt: now + 1,
      }),
    ]
    await seed([
      action('e-pending', 7),
      ...skipped,
      action('g-failed', 5, { status: 'failed', retryCount: 2 }),
      action('f-expired', 6, {
        status: 'syncing',
        leaseId: 'expired',
        leaseExpiresAt: now,
      }),
    ])
    const options = { now, excludeIds: new Set(['c-excluded']) }
    const claimed: string[] = []
    for (let count = 0; count < 3; count++) {
      const result = await queue.claimNextOfflineAction('user-a', options)
      expect(result).toMatchObject({
        status: 'syncing',
        leaseExpiresAt: now + queue.OFFLINE_ACTION_LEASE_MS,
      })
      claimed.push(result!.id)
    }

    expect(claimed).toEqual(['g-failed', 'f-expired', 'e-pending'])
    expect(await queue.claimNextOfflineAction('user-a', options)).toBeUndefined()
    for (const value of skipped) {
      expect(await idb.idbGet(STORES.OFFLINE_QUEUE, value.id)).toEqual(value)
    }
  })

  it('claims a syncing action with a missing lease expiry before a newer pending action', async () => {
    await seed([
      action('a-pending', 2),
      action('z-missing-expiry', 1, { status: 'syncing', leaseId: 'stale' }),
    ])

    const claimed = await queue.claimNextOfflineAction('user-a', { now })
    expect(claimed).toMatchObject({ id: 'z-missing-expiry', status: 'syncing' })
    expect(claimed?.leaseId).not.toBe('stale')
  })

  it('does not give the same action to concurrent claimants', async () => {
    await seed([action('only-action', 1)])

    const results = await Promise.all([
      queue.claimNextOfflineAction('user-a', { now }),
      queue.claimNextOfflineAction('user-a', { now }),
    ])
    const claimed = results.filter((value) => value !== undefined)
    expect(claimed).toHaveLength(1)
    expect(await idb.idbGet(STORES.OFFLINE_QUEUE, 'only-action')).toEqual(claimed[0])
  })

  it('holds a later same-post favorite while another client owns the earlier action', async () => {
    await seed([
      action('earlier', 1, { type: 'unfavorite', resourceId: 'same-post' }),
      action('later', 2, { resourceId: 'same-post' }),
      action('independent', 3),
    ])

    const results = await Promise.all([
      queue.claimNextOfflineAction('user-a', { now }),
      queue.claimNextOfflineAction('user-a', { now }),
    ])

    expect(results.map((value) => value?.id)).toEqual(['earlier', 'independent'])
    expect(await queue.claimNextOfflineAction('user-a', { now })).toBeUndefined()
    expect(await idb.idbGet(STORES.OFFLINE_QUEUE, 'later')).toMatchObject({ status: 'pending' })

    const earlier = results[0]!
    expect(await queue.completeClaimedAction(earlier.id, earlier.leaseId!)).toBe(true)
    expect(await queue.claimNextOfflineAction('user-a', { now })).toMatchObject({ id: 'later' })
  })

  it('keeps UUID casing variants behind the same lease but preserves case-sensitive legacy IDs', async () => {
    const postId = '01900000-0000-7000-8000-00000000abcf'
    await seed([
      action('earlier', 1, { type: 'unfavorite', resourceId: postId }),
      action('later', 2, { resourceId: postId.toUpperCase() }),
      action('legacy-first', 3, { resourceId: 'Post-A' }),
      action('legacy-second', 4, { resourceId: 'post-a' }),
    ])

    const claim = () => queue.claimNextOfflineAction('user-a', { now })
    const earlier = await claim()
    expect(earlier?.id).toBe('earlier')
    if (!earlier?.leaseId) throw new Error('Expected a lease for the earlier action')
    expect((await claim())?.id).toBe('legacy-first')
    expect((await claim())?.id).toBe('legacy-second')
    expect(await claim()).toBeUndefined()
    expect(await queue.completeClaimedAction(earlier.id, earlier.leaseId)).toBe(true)
    expect(await claim()).toMatchObject({ id: 'later', resourceId: postId.toUpperCase() })
  })

  it('does not pass a failed same-post action excluded from the current sync', async () => {
    await seed([
      action('earlier', 1, { type: 'unfavorite', resourceId: 'same-post' }),
      action('later', 2, { resourceId: 'same-post' }),
      action('independent', 3),
    ])
    const earlier = await queue.claimNextOfflineAction('user-a', { now })
    expect(await queue.failClaimedAction(earlier!.id, earlier!.leaseId!)).toBe(true)
    const options = { now, excludeIds: new Set(['earlier']) }

    expect(await queue.claimNextOfflineAction('user-a', options)).toMatchObject({
      id: 'independent',
    })
    expect(await queue.claimNextOfflineAction('user-a', options)).toBeUndefined()
    expect(await idb.idbGet(STORES.OFFLINE_QUEUE, 'later')).toMatchObject({ status: 'pending' })
    expect(await queue.claimNextOfflineAction('user-a', { now })).toMatchObject({ id: 'earlier' })
  })

  it('keeps exhausted actions, other accounts and other action types from blocking a favorite', async () => {
    await seed([
      action('exhausted', 1, { resourceId: 'same-post', status: 'failed', retryCount: 3 }),
      action('other-account', 2, {
        resourceId: 'same-post',
        ownerId: 'user-b',
        status: 'syncing',
        leaseId: 'other-lease',
        leaseExpiresAt: now + 1,
      }),
      action('comment', 3, {
        resourceId: 'same-post',
        type: 'comment',
        status: 'syncing',
        leaseId: 'comment-lease',
        leaseExpiresAt: now + 1,
      }),
      action('favorite', 4, { resourceId: 'same-post' }),
    ])

    expect(await queue.claimNextOfflineAction('user-a', { now })).toMatchObject({
      id: 'favorite',
    })
  })

  it('retains distinct actions with equal timestamps', async () => {
    await seed([action('unfavorite-post-1', 1), action('favorite-post-1', 1)])

    const first = await queue.claimNextOfflineAction('user-a', { now })
    const second = await queue.claimNextOfflineAction('user-a', { now })
    expect(new Set([first?.id, second?.id])).toEqual(
      new Set(['unfavorite-post-1', 'favorite-post-1'])
    )
    expect(await queue.claimNextOfflineAction('user-a', { now })).toBeUndefined()
  })

  it('preserves primary-key order when idbUpdateFirst is called without an index', async () => {
    await seed([action('z-earlier', 1), action('a-later', 2)])

    const updated = await idb.idbUpdateFirst<OfflineAction>(
      STORES.OFFLINE_QUEUE,
      () => true,
      (value) => ({ ...value, status: 'failed' })
    )
    expect(updated).toMatchObject({ id: 'a-later', status: 'failed' })
    expect(await idb.idbGet(STORES.OFFLINE_QUEUE, 'a-later')).toEqual(updated)
  })
})
