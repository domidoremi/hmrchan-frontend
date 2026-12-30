import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { ApiError } from '@/api/client/error-mapping'
import { useCachedPost } from '@/composables/useCachedPosts'
import type { PostDetailResponse } from '@/api/postService'
import { memoryCache } from '../memoryCache'
import { postCache } from '../postCache'
import { getPublicPostDetail } from '../publicContentCache'
import { CACHE_TTL, generateCacheKey } from '../config'

vi.mock('@/utils/cache', async () => ({
  postCache: (await import('../postCache')).postCache,
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

const storage = vi.hoisted(() => ({
  records: new Map<string, unknown>(),
  get: vi.fn<(store: string, key: string) => Promise<unknown>>(),
  set: vi.fn<(store: string, record: { uuid?: string; cache_key?: string }) => Promise<void>>(),
  delete: vi.fn<(store: string, key: string) => Promise<void>>(),
}))

vi.mock('../idb', () => ({
  STORES: { POSTS: 'posts', POST_LISTS: 'post-lists' },
  idbGet: storage.get,
  idbSet: storage.set,
  idbDelete: storage.delete,
  idbMutate: async (store: string, key: string, update: (record: unknown) => unknown) => {
    const path = `${store}/${key}`
    const next = update(storage.records.get(path))
    if (next === undefined) return false
    if (next === null) storage.records.delete(path)
    else storage.records.set(path, structuredClone(next))
    return true
  },
  idbDeleteExpired: vi.fn(),
  idbPruneByIndex: vi.fn(),
}))

describe('postCache', () => {
  beforeAll(() => memoryCache.stopCleanupTimer())

  beforeEach(() => {
    vi.useFakeTimers()
    memoryCache.clear()
    storage.records.clear()
    storage.get.mockReset().mockImplementation(async (store, key) => {
      const record = storage.records.get(`${store}/${key}`)
      return record === undefined ? undefined : structuredClone(record)
    })
    storage.set.mockReset().mockImplementation(async (store, record) => {
      storage.records.set(`${store}/${record.uuid ?? record.cache_key}`, structuredClone(record))
    })
    storage.delete.mockReset().mockImplementation(async (store, key) => {
      storage.records.delete(`${store}/${key}`)
    })
  })

  afterEach(async () => {
    await vi.runOnlyPendingTimersAsync()
    vi.useRealTimers()
    memoryCache.clear()
  })

  it.each(['memory', 'idb'])('does not reuse another post’s media from %s', async (tier) => {
    const summary = { id: 'post-1', title: 'Current post' }
    const stale = {
      uuid: 'entity:post-1',
      data: { id: 'post-2', media_files: [{ id: 'other-media' }] },
      cached_at: Date.now(),
    }
    if (tier === 'memory') memoryCache.set('post_entity:post-1', stale, CACHE_TTL.MEMORY)
    else storage.records.set('posts/entity:post-1', stale)

    expect.soft(await postCache.getPostEntity(summary.id)).toBeUndefined()
    await postCache.setList({ limit: 20 }, [summary], 1)
    expect(await postCache.getPostEntity(summary.id)).toEqual(summary)
    memoryCache.clear()
    expect((await postCache.getList({ limit: 20 }))?.data).toEqual([summary])
  })

  describe.each(['memory', 'idb'])('%s post records', (tier) => {
    const now = Date.UTC(2026, 11, 18)

    it.each([now + 1, String(now)])('ignores invalid entity timestamps: %s', async (cached_at) => {
      vi.setSystemTime(now)
      const key = 'post_entity:one'
      const entity = { uuid: 'one', data: { id: 'one', media_files: [{ id: 'old' }] }, cached_at }
      storage.records.set('posts/entity:one', { ...entity, uuid: 'entity:one' })
      if (tier === 'memory') memoryCache.set(key, entity)

      expect(await postCache.getPostEntity('one')).toBeUndefined()
      expect(memoryCache.get(key)).toBeUndefined()
      expect(storage.records.has('posts/entity:one')).toBe(false)
    })

    it.each([
      { cached_at: now + 1 },
      { cached_at: String(now) },
      { cached_at: undefined },
      { cache_key: 'post_list:limit=10' },
      { total: -1 },
      { uuids: 'post-1' },
      { uuids: ['post-1', null] },
      { uuids: ['  '] },
      { uuids: Array<string>(1) },
    ])('discards an invalid post index before any entity reads: %j', async (invalid) => {
      vi.setSystemTime(now)
      const params = { limit: 20 }
      const key = generateCacheKey('post_list', params)
      const list = { cache_key: key, uuids: [], total: 0, cached_at: now, ...invalid }
      storage.records.set(`post-lists/${key}`, list)
      if (tier === 'memory') memoryCache.set(key, list)

      expect(await postCache.getList(params)).toBeUndefined()
      expect(storage.get).not.toHaveBeenCalledWith('posts', expect.anything())
      expect(memoryCache.get(key)).toBeUndefined()
      expect(storage.records.has(`post-lists/${key}`)).toBe(false)
    })
  })

  it('keeps a valid detail when a mismatched or unidentified write arrives', async () => {
    const detail = { id: 'post-1', title: 'Saved detail' }
    await postCache.setPostEntity(detail.id, detail)
    await postCache.setPostEntity(detail.id, { id: 'post-2' })
    await postCache.setPostEntity(detail.id, { title: 'No ID' })
    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
    memoryCache.clear()
    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
  })

  it('does not replace a valid list or entity with a conflicting summary key', async () => {
    const params = { limit: 20 }
    const saved = { id: 'post-1', title: 'Saved post' }
    await postCache.setList(params, [saved], 1)
    const conflict = { uuid: saved.id, id: 'post-2', title: 'Different post' }
    await postCache.setPostEntities([conflict])
    await postCache.setList(params, [{ id: 'post-3' }, conflict], 2)
    memoryCache.clear()
    expect(await postCache.getPostEntity(saved.id)).toEqual(saved)
    expect(await postCache.getList(params)).toMatchObject({ data: [saved], total: 1 })
  })

  it('accepts legacy uuid entries and UUIDv7 case changes across cache tiers', async () => {
    const legacy = { uuid: 'post-1', title: 'Legacy' }
    const detail = { id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a003' }
    await postCache.setPostEntities([legacy])
    await postCache.setPostEntity(detail.id.toUpperCase(), detail)
    memoryCache.clear()
    expect(await postCache.getPostEntity(legacy.uuid)).toEqual(legacy)
    expect(await postCache.getPostEntity(legacy.uuid.toUpperCase())).toBeUndefined()
    expect(await postCache.getPostEntity(detail.id.toUpperCase())).toEqual(detail)
    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
  })

  describe('detail refreshes across prefetch and foreground loads', () => {
    const cached: PostDetailResponse = {
      id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10',
      platform: 'youtube',
      title: 'Cached',
      view_count: 1,
      like_count: 0,
      comment_count: 0,
      media_count: 1,
      created_at: '2026-12-01T00:00:00.000Z',
      external_links: [],
    }

    it.each(['success', 'failure'] as const)(
      'keeps the cache after a newer foreground request ends in %s',
      async (outcome) => {
        await postCache.setPostEntity(cached.id, cached)
        const older = deferred<PostDetailResponse>()
        const olderPost = { ...cached, title: 'Older prefetch' }
        const freshPost = { ...cached, title: 'Newer foreground' }
        const prefetch = vi.fn().mockReturnValueOnce(older.promise)
        await getPublicPostDetail(cached.id, prefetch)
        expect(prefetch).toHaveBeenCalledTimes(1)

        const fetch = vi.fn<() => Promise<PostDetailResponse>>()
        if (outcome === 'success') fetch.mockResolvedValue(freshPost)
        else fetch.mockRejectedValue(new Error('Offline'))
        const model = useCachedPost(fetch)
        const expected = outcome === 'success' ? freshPost : cached
        try {
          await expect(model.load(cached.id)).resolves.toMatchObject({
            data: expected,
            fromCache: outcome === 'failure',
          })
          expect(model.state.value.error).toBeNull()
        } finally {
          older.resolve(olderPost)
          await flushPromises()
        }

        expect(model.data.value).toEqual(expected)
        expect(await postCache.getPostEntity(cached.id)).toEqual(expected)
        memoryCache.clear()
        expect(await postCache.getPostEntity(cached.id)).toEqual(expected)
      }
    )

    it('invalidates case variants of an in-flight load without rewriting the request ID', async () => {
      const response = deferred<PostDetailResponse>()
      const fetcher = vi.fn(() => response.promise)
      const model = useCachedPost(fetcher)
      const loading = model.load(cached.id.toUpperCase())
      await flushPromises()
      await model.invalidate(cached.id)
      response.resolve(cached)
      await expect(loading).rejects.toMatchObject({ name: 'AbortError' })
      expect(fetcher).toHaveBeenCalledExactlyOnceWith(cached.id.toUpperCase())
      expect(model.data.value).toBeNull()
      expect(await postCache.getPostEntity(cached.id.toUpperCase())).toBeUndefined()
    })

    it('keeps newer prefetch data across UUIDv7 aliases when the first cache read finishes late', async () => {
      const read = deferred<unknown>()
      const latest = { ...cached, title: 'Latest' }
      storage.get.mockReturnValueOnce(read.promise)
      const fetcher = vi.fn(async () => cached)
      const earlier = getPublicPostDetail(cached.id.toUpperCase(), fetcher, {
        waitForRefresh: true,
      })
      const current = getPublicPostDetail(cached.id, async () => latest)
      read.resolve(undefined)
      const [older, newer] = await Promise.all([earlier, current])
      expect(fetcher).toHaveBeenCalledExactlyOnceWith(cached.id.toUpperCase(), {})
      expect(older.key).toBe(newer.key)
      memoryCache.clear()
      expect(await postCache.getPostEntity(cached.id.toUpperCase())).toEqual(latest)
    })

    it.each([401, 403])('clears the displayed post after access loss (%i)', async (status) => {
      await postCache.setPostEntity(cached.id, cached)
      const pending = Promise.withResolvers<PostDetailResponse>()
      const model = useCachedPost(() => pending.promise, { shouldUseStaleOnError: () => true })
      const loading = model.load(cached.id)
      await flushPromises()
      expect(model.data.value).toEqual(cached)
      const denied = new ApiError('Denied', status)
      pending.reject(denied)
      await expect(loading).rejects.toBe(denied)
      expect(model.data.value).toBeNull()
      expect(model.state.value).toMatchObject({ source: null, error: denied, revalidating: false })
    })

    describe.each([
      ['foreground', cached.id],
      ['prefetch', cached.id],
      ['foreground', cached.id.toUpperCase()],
      ['prefetch', cached.id.toUpperCase()],
    ])('%s detail removal for %s', (source, id) => {
      const refresh = (fetcher: () => Promise<PostDetailResponse>, signal?: AbortSignal) => {
        const config = signal ? { signal } : {}
        return source === 'foreground'
          ? useCachedPost(fetcher).load(id, config)
          : getPublicPostDetail(id, fetcher, { ...config, waitForRefresh: true })
      }

      it.each([401, 403, 404, 410])(
        'does not reuse a withdrawn detail (%i) offline',
        async (status) => {
          await postCache.setPostEntity(cached.id, cached)
          const removed = new ApiError('Removed', status)
          const unavailable = new ApiError('Unavailable', 503)
          await expect
            .soft(
              refresh(async () => {
                throw removed
              })
            )
            .rejects.toBe(removed)
          await flushPromises()
          expect.soft(await postCache.getPostEntity(cached.id)).toBeUndefined()
          memoryCache.clear()
          await expect(
            useCachedPost(async () => {
              throw unavailable
            }).load(cached.id)
          ).rejects.toBe(unavailable)
          expect(storage.records.has('posts/entity:' + cached.id)).toBe(false)
        }
      )

      it.each(['superseded', 'aborted'])('ignores a late removal when %s', async (reason) => {
        await postCache.setPostEntity(cached.id, cached)
        const delayed = Promise.withResolvers<PostDetailResponse>()
        const controller = new AbortController()
        const pending = refresh(() => delayed.promise, controller.signal)
        await flushPromises()
        const newer = { ...cached, title: 'Updated' }
        if (reason === 'aborted') controller.abort()
        else if (source === 'foreground') {
          await getPublicPostDetail(cached.id, async () => newer, { waitForRefresh: true })
        } else {
          await useCachedPost(async () => newer).load(cached.id)
        }
        delayed.reject(new ApiError('Old response', 404))
        await Promise.allSettled([pending])
        await flushPromises()
        const expected = reason === 'aborted' ? cached : newer
        expect(await postCache.getPostEntity(id)).toEqual(expected)
        expect(await postCache.getPostEntity(cached.id)).toEqual(expected)
        memoryCache.clear()
        expect(await postCache.getPostEntity(cached.id)).toEqual(expected)
      })
    })

    it('keeps a newer prefetch cached when an older foreground request finishes', async () => {
      await postCache.setPostEntity(cached.id, cached)
      const older = deferred<PostDetailResponse>()
      const olderPost = { ...cached, title: 'Older foreground' }
      const freshPost = { ...cached, title: 'Newer prefetch' }
      const fetch = vi.fn().mockReturnValueOnce(older.promise)
      const model = useCachedPost<PostDetailResponse>(fetch)
      const loading = model.load(cached.id)
      await flushPromises()
      expect(fetch).toHaveBeenCalledTimes(1)
      try {
        await getPublicPostDetail(cached.id, async () => freshPost)
        await flushPromises()
        expect(await postCache.getPostEntity(cached.id)).toEqual(freshPost)
      } finally {
        older.resolve(olderPost)
        await expect(loading).resolves.toMatchObject({ data: olderPost, fromCache: false })
      }

      expect(await postCache.getPostEntity(cached.id)).toEqual(freshPost)
      memoryCache.clear()
      expect(await postCache.getPostEntity(cached.id)).toEqual(freshPost)
    })

    it.each(['prefetch', 'foreground'] as const)(
      'does not restore a deleted entity when an older %s completes',
      async (source) => {
        await postCache.setPostEntity(cached.id, cached)
        const older = deferred<PostDetailResponse>()
        const loading =
          source === 'prefetch'
            ? getPublicPostDetail(cached.id, () => older.promise)
            : useCachedPost(() => older.promise).load(cached.id)
        await flushPromises()
        try {
          await postCache.deletePostEntity(cached.id)
        } finally {
          older.resolve({ ...cached, title: 'Deleted response' })
          await loading
          await flushPromises()
        }

        expect(await postCache.getPostEntity(cached.id)).toBeUndefined()
        memoryCache.clear()
        expect(await postCache.getPostEntity(cached.id)).toBeUndefined()
      }
    )

    it.each(['prefetch', 'foreground'] as const)(
      'does not restore a deleted entity after a pending %s cache read completes',
      async (source) => {
        await postCache.setPostEntity(cached.id, cached)
        memoryCache.clear()
        const snapshot = structuredClone(storage.records.get(`posts/entity:${cached.id}`))
        const pendingRead = deferred<unknown>()
        const pendingResponse = deferred<PostDetailResponse>()
        storage.get.mockReturnValueOnce(pendingRead.promise)
        const fetch = vi.fn().mockReturnValueOnce(pendingResponse.promise)
        const loading =
          source === 'prefetch'
            ? getPublicPostDetail(cached.id, fetch)
            : useCachedPost<PostDetailResponse>(fetch).load(cached.id)
        await flushPromises()
        expect(fetch).not.toHaveBeenCalled()

        try {
          await postCache.deletePostEntity(cached.id)
          expect(await postCache.getPostEntity(cached.id)).toBeUndefined()
        } finally {
          pendingRead.resolve(snapshot)
          await flushPromises()
          pendingResponse.resolve({ ...cached, title: 'Deleted response' })
          await loading
          await flushPromises()
        }

        expect(fetch).toHaveBeenCalledTimes(1)
        expect(await postCache.getPostEntity(cached.id)).toBeUndefined()
        memoryCache.clear()
        expect(await postCache.getPostEntity(cached.id)).toBeUndefined()
      }
    )

    it('does not supersede a prefetch when reading without revalidation', async () => {
      await postCache.setPostEntity(cached.id, cached)
      const response = deferred<PostDetailResponse>()
      const freshPost = { ...cached, title: 'Prefetched detail' }
      await getPublicPostDetail(cached.id, () => response.promise)
      const fetch = vi.fn<() => Promise<PostDetailResponse>>()
      const model = useCachedPost(fetch, { revalidate: false })
      try {
        await expect(model.load(cached.id)).resolves.toMatchObject({
          data: cached,
          fromCache: true,
        })
        expect(fetch).not.toHaveBeenCalled()
      } finally {
        response.resolve(freshPost)
        await flushPromises()
      }

      expect(await postCache.getPostEntity(cached.id)).toEqual(freshPost)
      memoryCache.clear()
      expect(await postCache.getPostEntity(cached.id)).toEqual(freshPost)
    })
  })
})
