import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_DB_VERSION, STORES, upgradeCacheDatabase } from '../idbSchema'

const mocks = vi.hoisted(() => ({ openDatabase: vi.fn(), remove: vi.fn(), record: vi.fn() }))
vi.mock('../idbConnection', () => ({ openCacheDatabase: mocks.openDatabase }))
vi.mock('@/api', () => import('@/api/historyService'))
vi.mock('@/api/client', () => ({ apiClient: { delete: mocks.remove, post: mocks.record } }))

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
    mocks.remove.mockReset()
    mocks.record.mockReset()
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

  it('lets a queued revisit record just the removed post after the earlier visit commits', async () => {
    const { transitionAuthSessionScope } = await import('@/services/authSessionScope')
    const { trackPostView } = await import('@/composables/useViewTracking')
    const { historyService } = await import('@/api/historyService')
    const owner = 'reader:one'
    const scope = records.captureViewRecordScope(owner)
    const other = records.captureViewRecordScope('reader')
    const historyId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
    await records.markPostAsViewed(scope, 'another-post', () => true)
    await records.markPostAsViewed(other, postId, () => true)
    const response = Promise.withResolvers<void>()
    mocks.remove.mockReturnValueOnce(response.promise)
    transitionAuthSessionScope(owner)
    const visit = trackPostView(postId, true)
    const removal = historyService.deleteBrowsingHistory(historyId, undefined, {
      id: postId.toUpperCase(),
      latest: true,
    })
    expect(mocks.remove).not.toHaveBeenCalled()
    await visit
    const revisit = trackPostView(postId, true)
    try {
      expect(await records.hasViewedPost(scope, postId)).toBe(true)
      expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('/history/browsing/' + historyId, {
        signal: expect.any(AbortSignal),
      })
      expect(mocks.record).toHaveBeenCalledTimes(1)
    } finally {
      response.resolve()
      await Promise.all([removal, revisit])
      transitionAuthSessionScope(null)
    }
    expect(mocks.record).toHaveBeenCalledTimes(2)
    expect(await records.hasViewedPost(scope, postId)).toBe(true)
    expect(await records.hasViewedPost(scope, 'another-post')).toBe(true)
    expect(await records.hasViewedPost(other, postId)).toBe(true)
  })

  it('records the revisit after a queued deletion even if an older upload is still pending', async () => {
    const { transitionAuthSessionScope } = await import('@/services/authSessionScope')
    const { trackPostView } = await import('@/composables/useViewTracking')
    const { historyService } = await import('@/api/historyService')
    const historyId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
    const upload = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    mocks.record.mockImplementationOnce(() => {
      started.resolve()
      return upload.promise
    })
    transitionAuthSessionScope('reader')
    const visit = trackPostView(postId, true)
    await started.promise
    const removal = historyService.deleteBrowsingHistory(historyId, undefined, {
      id: postId,
      latest: true,
    })
    const revisit = trackPostView(postId.toUpperCase(), true)
    const repeat = trackPostView(postId, true)
    try {
      expect(mocks.remove).not.toHaveBeenCalled()
      upload.reject(new Error('Offline'))
      await Promise.all([visit, removal, revisit, repeat])
      expect(mocks.remove).toHaveBeenCalledTimes(1)
      expect(mocks.record).toHaveBeenCalledTimes(2)
      expect(await records.hasViewedPost(records.captureViewRecordScope('reader'), postId)).toBe(
        true
      )
    } finally {
      transitionAuthSessionScope(null)
    }
  })

  it('does not clear a marker for a different receipt of the same post', async () => {
    const { transitionAuthSessionScope } = await import('@/services/authSessionScope')
    const { trackPostView } = await import('@/composables/useViewTracking')
    const { historyService } = await import('@/api/historyService')
    const historyId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
    const newerId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a338'
    const scope = records.captureViewRecordScope('reader')
    mocks.record.mockResolvedValueOnce({ id: newerId, content_type: 'post', content_uuid: postId })
    transitionAuthSessionScope('reader')
    try {
      await trackPostView(postId, true)
      await historyService.deleteBrowsingHistory(historyId, undefined, { id: postId, latest: true })
      expect(await records.hasViewedPost(scope, postId)).toBe(true)
      await trackPostView(postId, true)
      expect(mocks.record).toHaveBeenCalledTimes(1)

      await historyService.deleteBrowsingHistory(newerId.toUpperCase(), undefined, {
        id: postId,
        latest: true,
      })
      expect(await records.hasViewedPost(scope, postId)).toBe(false)
    } finally {
      transitionAuthSessionScope(null)
    }
  })

  it('only invalidates a legacy marker when deleting the most recent visit', async () => {
    const { transitionAuthSessionScope } = await import('@/services/authSessionScope')
    const { historyService } = await import('@/api/historyService')
    const scope = records.captureViewRecordScope('reader')
    await records.markPostAsViewed(scope, 'post', () => true)
    transitionAuthSessionScope('reader')
    try {
      await historyService.deleteBrowsingHistory(
        '0195fe30-6f9d-7f31-9e6f-c9a5c478a336',
        undefined,
        { id: 'post', latest: false }
      )
      expect(await records.hasViewedPost(scope, 'post')).toBe(true)
      await historyService.deleteBrowsingHistory(
        '0195fe30-6f9d-7f31-9e6f-c9a5c478a337',
        undefined,
        { id: 'post', latest: true }
      )
      expect(await records.hasViewedPost(scope, 'post')).toBe(false)
    } finally {
      transitionAuthSessionScope(null)
    }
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
