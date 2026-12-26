import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthorListItem } from '@/api/authorService'
import type { CursorCollectionResponse } from '@/api/client'
import type { PostListItem } from '@/api/postService'
import { CACHE_TTL, generateCacheKey } from '../config'
import { CACHE_DB_VERSION, STORES, upgradeCacheDatabase } from '../idbSchema'

const mocks = vi.hoisted(() => ({ openDatabase: vi.fn() }))
vi.mock('../idbConnection', () => ({ openCacheDatabase: mocks.openDatabase }))

const databaseName = 'public-content-cache-test'
const olderPost: PostListItem = {
  id: '01900000-0000-7000-8000-000000000001',
  platform: 'youtube',
  title: 'Older prewarm result',
  view_count: 1,
  like_count: 0,
  comment_count: 0,
  media_count: 1,
}
const newerPost: PostListItem = {
  ...olderPost,
  id: '01900000-0000-7000-8000-000000000002',
  title: 'Newer foreground result',
}
const olderAuthor: AuthorListItem = {
  id: 'older-author',
  platform: 'youtube',
  username: 'older',
  is_verified: false,
}
const newerAuthor: AuthorListItem = { ...olderAuthor, id: 'newer-author', username: 'newer' }
const stalledCursors = [
  { cursor: null, next: null },
  { cursor: null, next: '   ' },
  { cursor: 'page+1/=', next: 'page+1/=' },
]
const savedCursor = { next_cursor: 'page+2/=', has_more: true }

async function failOffline(): Promise<never> {
  throw new Error('Offline')
}

describe('public content cache with IndexedDB persistence', () => {
  let factory: IDBFactory
  let database: IDBDatabase
  let content: typeof import('../publicContentCache')
  let idb: typeof import('../idb')
  let memory: typeof import('../memoryCache').memoryCache

  beforeEach(async () => {
    vi.resetModules()
    mocks.openDatabase.mockReset()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 17))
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
    content = await import('../publicContentCache')
    idb = await import('../idb')
    memory = (await import('../memoryCache')).memoryCache
  })

  afterEach(async () => {
    memory.clear()
    memory.stopCleanupTimer()
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    database.close()
    await new Promise<void>((resolve, reject) => {
      const request = factory.deleteDatabase(databaseName)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  })

  it.each([1000, CACHE_TTL.PUBLIC_SNAPSHOT])(
    'reloads a newer public snapshot from another tab when memory reaches its %i ms TTL',
    async (ttl) => {
      const { getPublicSnapshot, setPublicSnapshot } = await import('../publicSnapshotCache')
      const scope = 'home/bootstrap'
      const now = Date.now()
      await setPublicSnapshot(scope, {}, olderPost)
      memory.clear()
      vi.mocked(Date.now).mockReturnValue(now + ttl - 1)
      expect(await getPublicSnapshot(scope, {}, ttl)).toEqual(olderPost)

      const [key] = await idb.idbGetAllKeys(STORES.META)
      vi.mocked(Date.now).mockReturnValue(now + ttl)
      await idb.idbSet(STORES.META, {
        key,
        scope,
        params: {},
        data: newerPost,
        cached_at: Date.now(),
      })

      expect(await getPublicSnapshot(scope, {}, ttl)).toEqual(newerPost)
      expect(await getPublicSnapshot(scope)).toEqual(newerPost)
      memory.clear()
      expect(await getPublicSnapshot(scope)).toEqual(newerPost)
    }
  )

  it('preserves the longer-lived memory snapshot if the shorter TTL misses on disk', async () => {
    const { getPublicSnapshot, setPublicSnapshot } = await import('../publicSnapshotCache')
    const scope = 'home/bootstrap'
    await setPublicSnapshot(scope, {}, olderPost)
    await idb.idbClear(STORES.META)
    vi.mocked(Date.now).mockReturnValue(Date.now() + 1000)

    expect(await getPublicSnapshot(scope, {}, 1000)).toBeUndefined()
    expect(await getPublicSnapshot(scope)).toEqual(olderPost)
  })

  it.each(['list', 'entity'])(
    'keeps another tab’s fresh post %s when expiring memory',
    async (kind) => {
      const { postCache } = await import('../postCache')
      const params = { limit: 20 }
      await postCache.setList(params, [newerPost], 1)
      const key =
        kind === 'list' ? generateCacheKey('post_list', params) : `post_entity:${newerPost.id}`
      memory.set(key, { ...memory.get<object>(key), cached_at: 0 })

      expect(await postCache.getList(params)).toMatchObject({ data: [newerPost], total: 1 })
      memory.clear()

      expect(await postCache.getList(params)).toMatchObject({ data: [newerPost], total: 1 })
    }
  )

  it('fetches and saves the new page even when the stored post index is malformed', async () => {
    const params = { limit: 20 }
    const key = generateCacheKey('post_list', params)
    await idb.idbSet(STORES.POST_LISTS, {
      cache_key: key,
      uuids: null,
      total: 1,
      cached_at: Date.now(),
    })
    const fetcher = vi.fn(async () => ({ items: [newerPost], next_cursor: null, has_more: false }))

    expect(await content.getPublicPostList(params, fetcher)).toMatchObject({
      data: [newerPost],
      source: 'network',
    })
    expect(fetcher).toHaveBeenCalledOnce()
    memory.clear()
    expect(await idb.idbGet(STORES.POST_LISTS, key)).toMatchObject({ uuids: [newerPost.id] })
    expect(
      await content.getPublicPostList(params, async () => {
        throw new Error('Offline')
      })
    ).toMatchObject({ data: [newerPost], source: 'cache' })
  })

  it.each(stalledCursors)(
    'returns a stalled post page without replacing the offline list or snapshot: %j',
    async ({ cursor, next }) => {
      const params = { cursor, limit: 20 }
      await content.getPublicPostList(params, async () => ({ items: [olderPost], ...savedCursor }))
      const stalled = { next_cursor: next, has_more: true }
      const live = await content.getPublicPostList(params, async () => ({
        items: [newerPost],
        ...stalled,
      }))
      expect(live).toMatchObject({ source: 'network', data: [newerPost], meta: stalled })

      const saved = { data: [olderPost], meta: savedCursor, stale: true }
      memory.clear()
      expect.soft(await content.getPublicPostList(params, failOffline)).toMatchObject({
        ...saved,
        source: 'cache',
      })
      await idb.idbDelete(STORES.POST_LISTS, generateCacheKey('post_list', params))
      memory.clear()
      expect(await content.getPublicPostList(params, failOffline)).toMatchObject({
        ...saved,
        source: 'snapshot',
      })
    }
  )

  it.each(stalledCursors)(
    'returns a stalled author page without replacing the offline list: %j',
    async ({ cursor, next }) => {
      const params = { cursor, limit: 20 }
      await content.getPublicAuthorList(params, async () => ({
        items: [olderAuthor],
        ...savedCursor,
      }))
      const stalled = { next_cursor: next, has_more: true }
      const live = await content.getPublicAuthorList(params, async () => ({
        items: [newerAuthor],
        ...stalled,
      }))
      expect(live).toMatchObject({ source: 'network', data: [newerAuthor], meta: stalled })

      memory.clear()
      expect(await content.getPublicAuthorList(params, failOffline)).toMatchObject({
        source: 'cache',
        data: [olderAuthor],
        meta: savedCursor,
        stale: true,
      })
    }
  )

  it('keeps the newer list and snapshot after an earlier prewarm response arrives last', async () => {
    const params = { limit: 20, cursor: null }
    const olderResponse = Promise.withResolvers<CursorCollectionResponse<PostListItem>>()
    const prewarmStarted = Promise.withResolvers<void>()
    const prewarming = content.prewarmPublicHomeContent({
      explore: () =>
        content.getPublicPostList({ limit: 20 }, () => {
          prewarmStarted.resolve()
          return olderResponse.promise
        }),
    })
    const newerResponse: CursorCollectionResponse<PostListItem> = {
      items: [newerPost],
      next_cursor: 'newer-next-page',
      has_more: true,
    }
    try {
      await prewarmStarted.promise
      const foreground = await content.getPublicPostList(params, async () => newerResponse)
      expect(foreground).toMatchObject({
        data: newerResponse.items,
        next_cursor: newerResponse.next_cursor,
        has_more: true,
        source: 'network',
        stale: false,
      })
    } finally {
      olderResponse.resolve({ items: [olderPost], next_cursor: null, has_more: false })
      await prewarming
    }

    const offline = vi.fn(async () => {
      throw new Error('Network unavailable')
    })
    const expected = {
      data: newerResponse.items,
      total: 1,
      next_cursor: newerResponse.next_cursor,
      has_more: true,
      meta: { next_cursor: newerResponse.next_cursor, has_more: true },
      stale: true,
    }
    memory.clear()
    const cached = await content.getPublicPostList(params, offline)
    expect.soft(cached).toMatchObject({ ...expected, source: 'cache' })

    const listKey = generateCacheKey('post_list', params)
    await idb.idbDelete(STORES.POST_LISTS, listKey)
    expect(await idb.idbGet(STORES.POST_LISTS, listKey)).toBeUndefined()
    memory.clear()
    const snapshot = await content.getPublicPostList(params, offline)
    expect.soft(snapshot).toMatchObject({ ...expected, source: 'snapshot' })
    expect(offline).toHaveBeenCalledTimes(2)
  })

  it('keeps newer authors persisted after an earlier home prewarm response arrives last', async () => {
    const params = { limit: 20, cursor: null }
    const olderResponse = Promise.withResolvers<CursorCollectionResponse<AuthorListItem>>()
    const prewarmStarted = Promise.withResolvers<void>()
    const prewarming = content.prewarmPublicHomeContent({
      authors: () =>
        content.getPublicAuthorList({ limit: 20 }, () => {
          prewarmStarted.resolve()
          return olderResponse.promise
        }),
    })
    const newerResponse: CursorCollectionResponse<AuthorListItem> = {
      items: [newerAuthor],
      next_cursor: 'newer-authors-page',
      has_more: true,
    }
    try {
      await prewarmStarted.promise
      const foreground = await content.getPublicAuthorList(params, async () => newerResponse)
      expect(foreground).toMatchObject({
        data: newerResponse.items,
        next_cursor: newerResponse.next_cursor,
        has_more: true,
        source: 'network',
        stale: false,
      })
    } finally {
      olderResponse.resolve({ items: [olderAuthor], next_cursor: null, has_more: false })
      await prewarming
    }

    const expected = {
      data: newerResponse.items,
      total: 1,
      meta: { next_cursor: newerResponse.next_cursor, has_more: true },
    }
    memory.clear()
    const listKey = generateCacheKey('author_list', params)
    expect.soft(await idb.idbGet(STORES.META, listKey)).toMatchObject(expected)
    const offline = vi.fn(async () => {
      throw new Error('Network unavailable')
    })
    await expect(content.getPublicAuthorList(params, offline)).resolves.toMatchObject({
      ...expected,
      next_cursor: newerResponse.next_cursor,
      has_more: true,
      source: 'cache',
      stale: true,
    })
    expect(offline).toHaveBeenCalledOnce()
  })
})
