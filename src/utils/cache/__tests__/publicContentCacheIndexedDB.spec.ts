import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CursorCollectionResponse } from '@/api/client'
import type { PostListItem } from '@/api/postService'
import { generateCacheKey } from '../config'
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
})
