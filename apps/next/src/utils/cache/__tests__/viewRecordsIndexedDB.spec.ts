import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_DB_VERSION, STORES, upgradeCacheDatabase } from '../idbSchema'

const mocks = vi.hoisted(() => ({ openDatabase: vi.fn() }))
vi.mock('../idbConnection', () => ({ openCacheDatabase: mocks.openDatabase }))

interface StoredViewRecord {
  key: string
  postId: string
  viewedAt: number
}

describe('view record cleanup with IndexedDB transactions', () => {
  let database: IDBDatabase
  let records: typeof import('../viewRecords')
  let idb: typeof import('../idb')

  beforeEach(async () => {
    vi.resetModules()
    mocks.openDatabase.mockReset()
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 9))
    const factory = new IDBFactory()
    database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open('view-records-test', CACHE_DB_VERSION)
      request.onupgradeneeded = () => {
        upgradeCacheDatabase(request.result, request.transaction, 0)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    mocks.openDatabase.mockResolvedValue(database)
    records = await import('../viewRecords')
    idb = await import('../idb')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    database.close()
  })

  it('shares UUID aliases within one owner while preserving case-sensitive post keys', async () => {
    const scope = records.captureViewRecordScope('user-a')
    const other = records.captureViewRecordScope('user-b')
    const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    await records.markPostAsViewed(scope, id.toUpperCase(), () => true)
    expect(await records.hasViewedPost(scope, id)).toBe(true)
    expect(await records.hasViewedPost(other, id)).toBe(false)
    expect(await idb.idbGet<StoredViewRecord>(STORES.META, 'viewed:user-a:' + id)).toMatchObject({
      postId: id.toUpperCase(),
    })
    await records.markPostAsViewed(scope, 'Post-1', () => true)
    expect(await records.hasViewedPost(scope, 'post-1')).toBe(false)
  })

  it('retains a marker refreshed after the cleanup snapshot while deleting expired markers', async () => {
    const expiredAt = Date.now() - 8 * 86400000
    const refreshedKey = 'viewed:user-a:post-1'
    const currentRecord = {
      key: 'viewed:user-b:post-3',
      postId: 'post-3',
      viewedAt: Date.now(),
    }
    const unrelatedRecord = { key: 'other-metadata', viewedAt: expiredAt }
    await idb.idbPutMany(STORES.META, [
      { key: refreshedKey, postId: 'post-1', viewedAt: expiredAt },
      { key: 'viewed:user-a:post-2', postId: 'post-2', viewedAt: expiredAt },
      { key: 'viewed:legacy-post', postId: 'legacy-post', viewedAt: expiredAt },
      currentRecord,
      unrelatedRecord,
    ])

    const snapshotReady = Promise.withResolvers<void>()
    const resumeCleanup = Promise.withResolvers<void>()
    const getAll = idb.idbGetAll
    vi.spyOn(idb, 'idbGetAll').mockImplementationOnce(
      async <T>(store: Parameters<typeof getAll>[0]) => {
        const snapshot = await getAll<T>(store)
        snapshotReady.resolve()
        await resumeCleanup.promise
        return snapshot
      }
    )
    const scope = records.captureViewRecordScope('user-a')
    const cleanup = records.cleanupViewRecords()
    try {
      await snapshotReady.promise
      await records.markPostAsViewed(scope, 'post-1', () => true)
      expect(await records.hasViewedPost(scope, 'post-1')).toBe(true)
    } finally {
      resumeCleanup.resolve()
      await cleanup
    }

    expect(await records.hasViewedPost(scope, 'post-1')).toBe(true)
    expect(await idb.idbGet<StoredViewRecord>(STORES.META, refreshedKey)).toEqual({
      key: refreshedKey,
      postId: 'post-1',
      viewedAt: Date.now(),
    })
    expect(await idb.idbGet(STORES.META, 'viewed:user-a:post-2')).toBeUndefined()
    expect(await idb.idbGet(STORES.META, 'viewed:legacy-post')).toBeUndefined()
    expect(await idb.idbGet(STORES.META, currentRecord.key)).toEqual(currentRecord)
    expect(await idb.idbGet(STORES.META, unrelatedRecord.key)).toEqual(unrelatedRecord)
    expect(await cleanup).toBe(2)
  })
})
