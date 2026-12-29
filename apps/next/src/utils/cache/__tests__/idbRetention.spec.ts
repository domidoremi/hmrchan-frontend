import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDBDatabase, IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb'
import { CACHE_TTL, UUIDV7_CUTOVER_EPOCH } from '../config'
import { CACHE_DB_NAME, CACHE_DB_VERSION, STORES, upgradeCacheDatabase } from '../idbSchema'

const now = 1_800_000_000_000
const snapshot = `public_snapshot:${UUIDV7_CUTOVER_EPOCH}:home:default`

async function createLegacyDatabase() {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION)
    request.onupgradeneeded = () => {
      upgradeCacheDatabase(request.result, request.transaction, 0)
      request.transaction!.objectStore(STORES.META).deleteIndex('cached_at')
    }
    request.onsuccess = () => {
      request.result.close()
      resolve()
    }
    request.onerror = () => reject(request.error)
  })
}

describe('shared cache retention', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('indexedDB', new IDBFactory())
    vi.stubGlobal('IDBKeyRange', IDBKeyRange)
    vi.spyOn(Date, 'now').mockReturnValue(now)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([true, false])(
    'respects the lifetime of each kind of metadata (indexed: %s)',
    async (indexed) => {
      if (!indexed) await createLegacyDatabase()
      const { idbGetAllKeys, idbPutMany } = await import('../idb')
      const { authorCache } = await import('../authorCache')
      const { getPublicSnapshot } = await import('../publicSnapshotCache')
      const { memoryCache } = await import('../memoryCache')
      memoryCache.stopCleanupTimer()
      await idbPutMany(STORES.META, [
        { key: 'author_list:old', cached_at: now - CACHE_TTL.AUTHOR_LIST },
        { key: 'author_list:new', cached_at: now - CACHE_TTL.AUTHOR_LIST + 1 },
        { key: 'author:old', cached_at: now - CACHE_TTL.AUTHOR_DETAIL },
        { key: 'author:new', cached_at: now - CACHE_TTL.AUTHOR_DETAIL + 1 },
        { key: snapshot, data: ['offline'], cached_at: now - CACHE_TTL.PUBLIC_SNAPSHOT + 1 },
        { key: snapshot + ':old', cached_at: now - CACHE_TTL.PUBLIC_SNAPSHOT },
        { key: 'viewed:user:post', viewedAt: 1 },
        { key: 'unrelated:metadata', cached_at: 1 },
      ])

      expect(await authorCache.cleanup()).toBe(3)
      expect(await getPublicSnapshot('home')).toEqual(['offline'])
      expect(await idbGetAllKeys(STORES.META)).toEqual([
        'author:new',
        'author_list:new',
        snapshot,
        'unrelated:metadata',
        'viewed:user:post',
      ])
      expect(await authorCache.cleanup()).toBe(0)
    }
  )

  it('does not count browsing records against the cache limit', async () => {
    const { idbGetAllKeys, idbPruneByIndex, idbPutMany } = await import('../idb')
    await idbPutMany(STORES.META, [
      { key: 'viewed:user:1', viewedAt: 3 },
      { key: 'viewed:user:2', viewedAt: 4 },
      { key: snapshot, cached_at: 1 },
      { key: 'author:new', cached_at: 2 },
    ])
    expect(await idbPruneByIndex(STORES.META, 'cached_at', 2)).toBe(0)
    expect(await idbGetAllKeys(STORES.META)).toEqual([
      'author:new',
      snapshot,
      'viewed:user:1',
      'viewed:user:2',
    ])
  })

  it('only evicts the excess once when two cleanup tasks run together', async () => {
    const { idbGetAllKeys, idbPruneByIndex, idbPutMany } = await import('../idb')
    await idbPutMany(STORES.META, [
      { key: 'author:new', cached_at: 3 },
      { key: snapshot, cached_at: 2 },
      { key: 'author_list:old', cached_at: 1 },
    ])
    const prune = () => idbPruneByIndex(STORES.META, 'cached_at', 2)
    const counts = await Promise.all([prune(), prune()])
    expect(counts[0] + counts[1]).toBe(1)
    expect(await idbGetAllKeys(STORES.META)).toEqual(['author:new', snapshot])
  })

  it('reports expired posts only after the deletion transaction commits', async () => {
    const { idbDeleteExpired, idbGetAllKeys, idbPutMany } = await import('../idb')
    await idbPutMany(STORES.POSTS, [
      { uuid: 'expired', cached_at: now - CACHE_TTL.POST_ENTITY },
      { uuid: 'recent', cached_at: now - CACHE_TTL.POST_ENTITY + 1 },
    ])
    const committed = vi.fn()
    const create = IDBDatabase.prototype.transaction
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(function (
      this: IDBDatabase,
      ...args
    ) {
      const tx = create.apply(this, args)
      tx.addEventListener('complete', committed)
      return tx
    })
    expect(await idbDeleteExpired(STORES.POSTS, 'cached_at', CACHE_TTL.POST_ENTITY)).toBe(1)
    expect(committed).toHaveBeenCalledOnce()
    expect(await idbGetAllKeys(STORES.POSTS)).toEqual(['recent'])
  })

  it.each(['expire', 'prune'])('reports zero deletions after rollback (%s)', async (method) => {
    const { idbDeleteExpired, idbGetAllKeys, idbPruneByIndex, idbPutMany } = await import('../idb')
    await idbPutMany(STORES.META, [{ key: 'author:one', cached_at: 1 }])
    const remove = IDBObjectStore.prototype.delete
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(function (
      this: IDBObjectStore,
      key
    ) {
      const request = remove.call(this, key)
      request.addEventListener('success', () => this.transaction.abort())
      return request
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const cleanup = method === 'expire' ? idbDeleteExpired : idbPruneByIndex
    expect(await cleanup(STORES.META, 'cached_at', 0)).toBe(0)
    expect(await idbGetAllKeys(STORES.META)).toEqual(['author:one'])
  })
})
