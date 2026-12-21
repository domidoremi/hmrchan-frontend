import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_TTL, generateCacheKey } from '../config'
import { CACHE_DB_VERSION, STORES, upgradeCacheDatabase } from '../idbSchema'

const mocks = vi.hoisted(() => ({ openDatabase: vi.fn() }))
vi.mock('../idbConnection', () => ({ openCacheDatabase: mocks.openDatabase }))

const databaseName = 'author-cache-test'
const now = Date.UTC(2026, 11, 18)

describe('author cache cleanup with IndexedDB persistence', () => {
  let factory: IDBFactory
  let database: IDBDatabase
  let authors: typeof import('../authorCache').authorCache
  let snapshots: typeof import('../publicSnapshotCache')
  let idb: typeof import('../idb')
  let memory: typeof import('../memoryCache').memoryCache

  beforeEach(async () => {
    vi.resetModules()
    mocks.openDatabase.mockReset()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    vi.spyOn(Date, 'now').mockReturnValue(now)
    vi.stubGlobal('IDBKeyRange', IDBKeyRange)
    factory = new IDBFactory()
    database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(databaseName, CACHE_DB_VERSION)
      request.onupgradeneeded = () => {
        upgradeCacheDatabase(request.result, request.transaction, 0)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    mocks.openDatabase.mockResolvedValue(database)
    authors = (await import('../authorCache')).authorCache
    snapshots = await import('../publicSnapshotCache')
    idb = await import('../idb')
    memory = (await import('../memoryCache')).memoryCache
  })

  afterEach(async () => {
    memory.clear()
    memory.stopCleanupTimer()
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    database.close()
    await new Promise<void>((resolve, reject) => {
      const request = factory.deleteDatabase(databaseName)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  })

  it('expires author details and lists by their own TTL without deleting shared metadata', async () => {
    const snapshot = { items: [{ title: 'Saved public event' }] }
    const freshAuthor = { display_name: 'Current author' }
    const expiredParams = { cursor: 'expired', limit: 20 }
    const freshParams = { cursor: 'current', limit: 20 }
    const freshList = [{ id: 'current', ...freshAuthor }]
    const unrelated = {
      key: 'other:metadata',
      cached_at: now - 2 * CACHE_TTL.AUTHOR_DETAIL,
      value: 'Retained by its own owner',
    }

    vi.mocked(Date.now).mockReturnValue(now - 2 * CACHE_TTL.AUTHOR_DETAIL)
    await snapshots.setPublicSnapshot('public-events', {}, snapshot)
    await authors.setAuthor('expired', { display_name: 'Expired author' })
    await idb.idbSet(STORES.META, unrelated)

    vi.mocked(Date.now).mockReturnValue(now - CACHE_TTL.AUTHOR_DETAIL + 1)
    await authors.setAuthor('current', freshAuthor)
    vi.mocked(Date.now).mockReturnValue(now - CACHE_TTL.AUTHOR_LIST)
    await authors.setList(expiredParams, [{ id: 'expired' }], 1)
    vi.mocked(Date.now).mockReturnValue(now - CACHE_TTL.AUTHOR_LIST + 1)
    await authors.setList(freshParams, freshList, 1)
    vi.mocked(Date.now).mockReturnValue(now)
    memory.clear()

    expect.soft(await authors.cleanup()).toBe(2)

    memory.clear()
    expect.soft(await idb.idbGet(STORES.META, 'author:expired')).toBeUndefined()
    expect
      .soft(await idb.idbGet(STORES.META, generateCacheKey('author_list', expiredParams)))
      .toBeUndefined()
    expect.soft((await authors.getAuthor('current'))?.data).toEqual(freshAuthor)
    expect.soft(await authors.getList(freshParams)).toMatchObject({ data: freshList, total: 1 })
    expect.soft(await snapshots.getPublicSnapshot('public-events')).toEqual(snapshot)
    expect.soft(await idb.idbGet(STORES.META, unrelated.key)).toEqual(unrelated)
    expect.soft(await authors.cleanup()).toBe(0)
  })
})
