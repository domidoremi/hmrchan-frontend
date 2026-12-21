import { IDBCursor, IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORES, upgradeCacheDatabase } from '../idbSchema'

const mocks = vi.hoisted(() => ({ openDatabase: vi.fn() }))
vi.mock('../idbConnection', () => ({ openCacheDatabase: mocks.openDatabase }))
vi.mock('../../prefetch', () => ({ prefetchPostDetail: vi.fn() }))

describe('atomic IndexedDB cache pruning', () => {
  let database: IDBDatabase
  let idb: typeof import('../idb')

  beforeEach(async () => {
    vi.resetModules()
    vi.stubGlobal('IDBKeyRange', IDBKeyRange)
    const factory = new IDBFactory()
    database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open('prune-test', 5)
      request.onupgradeneeded = () => {
        upgradeCacheDatabase(request.result, request.transaction, 0)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    mocks.openDatabase.mockResolvedValue(database)
    idb = await import('../idb')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    database.close()
  })

  async function seed(count: number) {
    await idb.idbPutMany(
      STORES.ACCESS_HISTORY,
      Array.from({ length: count }, (_, index) => ({
        id: `post-${index}`,
        type: 'post',
        resourceId: String(index),
        accessCount: 1,
        lastAccess: index + 1,
        avgTimeSpent: 0,
      }))
    )
  }

  function prune(limit = 500, index = 'lastAccess') {
    return idb.idbPruneByIndex(STORES.ACCESS_HISTORY, index, limit)
  }

  it('removes only the excess record when cleanup transactions overlap', async () => {
    await seed(501)
    const committed = vi.fn()
    const transaction = database.transaction.bind(database)
    vi.spyOn(database, 'transaction').mockImplementation((...args) => {
      const tx = transaction(...args)
      tx.addEventListener('complete', committed)
      return tx
    })

    const deleted = await Promise.all([prune(), prune()])

    expect(deleted.reduce((sum, count) => sum + count, 0)).toBe(1)
    expect(committed).toHaveBeenCalledTimes(2)
    const keys = await idb.idbGetAllKeys(STORES.ACCESS_HISTORY)
    expect(keys).toHaveLength(500)
    expect(keys).not.toContain('post-0')
    expect(keys).toContain('post-1')
    expect(keys).toContain('post-500')
  })

  it('uses the current index order after a queued refresh commits', async () => {
    await seed(501)
    const refresh = idb.idbMutate<{ id: string; lastAccess: number }>(
      STORES.ACCESS_HISTORY,
      'post-0',
      (record) => record && { ...record, lastAccess: 1000 }
    )

    await expect(Promise.all([refresh, prune()])).resolves.toEqual([true, 1])
    expect(await idb.idbGet(STORES.ACCESS_HISTORY, 'post-0')).toMatchObject({ lastAccess: 1000 })
    expect(await idb.idbGet(STORES.ACCESS_HISTORY, 'post-1')).toBeUndefined()
    expect(await idb.idbCount(STORES.ACCESS_HISTORY)).toBe(500)
  })

  it('keeps newly accessed resources when access history exceeds its limit', async () => {
    await seed(501)
    const { recordAccess } = await import('../smartPrefetch')

    await recordAccess('post', '0', 20)

    expect(await idb.idbCount(STORES.ACCESS_HISTORY)).toBe(500)
    expect(await idb.idbGet(STORES.ACCESS_HISTORY, 'post-0')).toMatchObject({
      accessCount: 2,
      avgTimeSpent: 10,
    })
    expect(await idb.idbGet(STORES.ACCESS_HISTORY, 'post-1')).toBeUndefined()
  })

  it.each([2, 3])('leaves %i records unchanged at or below the limit', async (count) => {
    await seed(count)

    await expect(prune(3)).resolves.toBe(0)
    expect(await idb.idbCount(STORES.ACCESS_HISTORY)).toBe(count)
  })

  it('preserves records when the requested index is missing', async () => {
    await seed(3)

    await expect(prune(1, 'missing')).resolves.toBe(0)
    expect(await idb.idbCount(STORES.ACCESS_HISTORY)).toBe(3)
  })

  it('removes all indexed records for a zero limit', async () => {
    await seed(3)

    await expect(prune(0)).resolves.toBe(3)
    expect(await idb.idbCount(STORES.ACCESS_HISTORY)).toBe(0)
  })

  it('settles aborted pruning with the existing best-effort fallback', async () => {
    await seed(3)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const transaction = database.transaction.bind(database)
    const intercept = vi.spyOn(database, 'transaction').mockImplementation((...args) => {
      const tx = transaction(...args)
      if (args[1] === 'readwrite') queueMicrotask(() => tx.abort())
      return tx
    })

    await expect(prune(1)).resolves.toBe(0)
    expect(warn).toHaveBeenCalledOnce()
    intercept.mockRestore()
    expect(await idb.idbCount(STORES.ACCESS_HISTORY)).toBe(3)
  })

  it('preserves records and returns zero if counting fails', async () => {
    await seed(3)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(IDBObjectStore.prototype, 'count').mockImplementationOnce(() => {
      throw new DOMException('Storage unavailable', 'UnknownError')
    })

    await expect(prune(1)).resolves.toBe(0)
    expect(warn).toHaveBeenCalledOnce()
    expect(await idb.idbCount(STORES.ACCESS_HISTORY)).toBe(3)
  })

  describe.each(['lastAccess', 'fallbackTime'])('expiry cleanup by %s', (index) => {
    beforeEach(async () => {
      vi.spyOn(Date, 'now').mockReturnValue(10_000)
      await idb.idbPutMany(
        STORES.ACCESS_HISTORY,
        [
          { id: 'expired', time: 8_999 },
          { id: 'boundary', time: 9_000 },
          { id: 'recent', time: 9_001 },
        ].map(({ id, time }) => ({ id, lastAccess: time, fallbackTime: time }))
      )
    })

    it('reports deletions only after the transaction commits', async () => {
      const committed = vi.fn()
      const transaction = database.transaction.bind(database)
      vi.spyOn(database, 'transaction').mockImplementation((...args) => {
        const tx = transaction(...args)
        tx.addEventListener('complete', committed)
        return tx
      })

      await expect(idb.idbDeleteExpired(STORES.ACCESS_HISTORY, index, 1_000)).resolves.toBe(2)
      expect(committed).toHaveBeenCalledOnce()
      expect(await idb.idbGetAllKeys(STORES.ACCESS_HISTORY)).toEqual(['recent'])
    })

    it('expires only matching string primary keys when a prefix is requested', async () => {
      await idb.idbPutMany(
        STORES.ACCESS_HISTORY,
        [
          { id: 'owned:expired', time: 8_999 },
          { id: 'owned:boundary', time: 9_000 },
          { id: 'owned:recent', time: 9_001 },
          { id: 'other:expired', time: 8_999 },
          { id: 42, time: 8_999 },
        ].map(({ id, time }) => ({ id, lastAccess: time, fallbackTime: time }))
      )

      await expect(
        idb.idbDeleteExpired(STORES.ACCESS_HISTORY, index, 1_000, 'owned:')
      ).resolves.toBe(2)
      expect(await idb.idbGetAllKeys(STORES.ACCESS_HISTORY)).toEqual([
        42,
        'boundary',
        'expired',
        'other:expired',
        'owned:recent',
        'recent',
      ])
    })

    it('preserves expired records when none match the requested prefix', async () => {
      await expect(
        idb.idbDeleteExpired(STORES.ACCESS_HISTORY, index, 1_000, 'missing:')
      ).resolves.toBe(0)
      expect(await idb.idbGetAllKeys(STORES.ACCESS_HISTORY)).toEqual([
        'boundary',
        'expired',
        'recent',
      ])
    })

    it.each([undefined, 'expired'])(
      'returns zero when deletion with prefix %s rolls back after the cursor is exhausted',
      async (prefix) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const continueCursor = IDBCursor.prototype.continue
        vi.spyOn(IDBCursor.prototype, 'continue').mockImplementation(function (
          this: IDBCursor,
          ...args
        ) {
          const request = this.request
          request.addEventListener(
            'success',
            () => {
              if (!request.result) request.transaction?.abort()
            },
            { once: true }
          )
          return continueCursor.apply(this, args)
        })

        await expect(
          idb.idbDeleteExpired(STORES.ACCESS_HISTORY, index, 1_000, prefix)
        ).resolves.toBe(0)
        expect(await idb.idbGetAllKeys(STORES.ACCESS_HISTORY)).toEqual([
          'boundary',
          'expired',
          'recent',
        ])
      }
    )
  })
})
