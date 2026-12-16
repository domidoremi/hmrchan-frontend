import { IDBFactory } from 'fake-indexeddb'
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
    resourceId: 'post-1',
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

  it('claims an earlier unfavorite before a later favorite for the same post', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const earlierId = await queue.addOfflineAction('unfavorite', 'post-1', 'user-a')
    clock.mockReturnValue(2_000)
    const laterId = await queue.addOfflineAction('favorite', 'post-1', 'user-a')

    const earlier = await queue.claimNextOfflineAction('user-a', { now })
    expect(earlier).toMatchObject({ id: earlierId, type: 'unfavorite', timestamp: 1_000 })
    expect(await idb.idbGet(STORES.OFFLINE_QUEUE, earlierId)).toEqual(earlier)
    expect(await queue.claimNextOfflineAction('user-a', { now })).toMatchObject({
      id: laterId,
      type: 'favorite',
      timestamp: 2_000,
    })
    expect(await queue.claimNextOfflineAction('user-a', { now })).toBeUndefined()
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
