import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_TTL, generateCacheKey } from '../config'
import { CACHE_DB_VERSION, STORES, upgradeCacheDatabase } from '../idbSchema'

const mocks = vi.hoisted(() => ({ openDatabase: vi.fn() }))
vi.mock('../idbConnection', () => ({ openCacheDatabase: mocks.openDatabase }))

const databaseName = 'author-cache-test'
const now = Date.UTC(2026, 11, 18)

describe('author cache with IndexedDB persistence', () => {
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

  describe.each(['memory', 'IndexedDB'])('%s author records', (tier) => {
    async function seed(key: string, record: object) {
      await idb.idbSet(STORES.META, { key, ...record })
      if (tier === 'memory') memory.set(key, record)
    }

    it.each([now + 1, String(now), Infinity])(
      'rejects an invalid author timestamp: %s',
      async (cached_at) => {
        const key = 'author:one'
        await seed(key, { id: 'one', data: { display_name: 'Old' }, cached_at })

        expect(await authors.getAuthor('one')).toBeUndefined()
        expect(memory.get(key)).toBeUndefined()
        expect(await idb.idbGet(STORES.META, key)).toBeUndefined()
      }
    )

    it.each([
      { cached_at: now + 1 },
      { cached_at: String(now) },
      { cache_key: generateCacheKey('author_list', { cursor: 'other' }) },
      { data: null },
      { total: -1 },
      { total: '1' },
    ])('rejects an invalid author list: %j', async (invalid) => {
      const params = { limit: 20 }
      const key = generateCacheKey('author_list', params)
      await seed(key, {
        cache_key: key,
        data: [{ id: 'one' }],
        total: 1,
        cached_at: now,
        ...invalid,
      })

      expect(await authors.getList(params)).toBeUndefined()
      expect(memory.get(key)).toBeUndefined()
      expect(await idb.idbGet(STORES.META, key)).toBeUndefined()
    })
  })

  it.each(['detail', 'list'])(
    'recovers another tab’s fresh author %s when memory expires',
    async (kind) => {
      const params = { limit: 20 }
      const profile = { id: 'one', display_name: 'Current' }
      const key = kind === 'detail' ? 'author:one' : generateCacheKey('author_list', params)
      const read = () => (kind === 'detail' ? authors.getAuthor('one') : authors.getList(params))
      const expected = kind === 'detail' ? { data: profile } : { data: [profile], total: 1 }
      if (kind === 'detail') await authors.setAuthor('one', profile)
      else await authors.setList(params, [profile], 1)
      memory.set(key, { ...memory.get<object>(key), cached_at: 0 })

      expect(await read()).toMatchObject(expected)
      expect(memory.get(key)).toMatchObject(expected)
      memory.clear()
      expect(await read()).toMatchObject(expected)
    }
  )

  it('preserves an author refreshed after a stale IndexedDB read but before cleanup', async () => {
    const profile = { id: 'one', display_name: 'Current' }
    await authors.setAuthor('one', profile)
    memory.clear()
    vi.spyOn(idb, 'idbGet').mockResolvedValueOnce({
      id: 'one',
      data: { display_name: 'Expired' },
      cached_at: 0,
    })

    await authors.getAuthor('one')
    memory.clear()
    expect((await authors.getAuthor('one'))?.data).toEqual(profile)
  })

  it.each([
    { kind: 'detail', ttl: CACHE_TTL.AUTHOR_DETAIL },
    { kind: 'list', ttl: CACHE_TTL.AUTHOR_LIST },
  ] as const)(
    'does not extend the $kind TTL after promotion into memory',
    async ({ kind, ttl }) => {
      const params = { cursor: null, limit: 20 }
      const data = { display_name: 'Nearly expired author' }
      const read = () =>
        kind === 'detail' ? authors.getAuthor('near-expiry') : authors.getList(params)

      vi.mocked(Date.now).mockReturnValue(now - ttl + 1)
      if (kind === 'detail') await authors.setAuthor('near-expiry', data)
      else await authors.setList(params, [data], 1)
      memory.clear()
      vi.mocked(Date.now).mockReturnValue(now)

      expect(await read()).toBeDefined()
      vi.mocked(Date.now).mockReturnValue(now + 1)

      expect(await read()).toBeUndefined()
      const key = kind === 'detail' ? 'author:near-expiry' : generateCacheKey('author_list', params)
      expect(memory.get(key)).toBeUndefined()
      expect(await idb.idbGet(STORES.META, key)).toBeUndefined()
      expect(await read()).toBeUndefined()

      if (kind === 'detail') await authors.setAuthor('near-expiry', data)
      else await authors.setList(params, [], 0)

      expect(await read()).toMatchObject(kind === 'detail' ? { data } : { data: [], total: 0 })
    }
  )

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
