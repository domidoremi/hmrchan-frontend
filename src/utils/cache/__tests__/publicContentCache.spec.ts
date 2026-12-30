import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { ApiError } from '@/api/client/error-mapping'
import type { AuthorListItem } from '@/api/authorService'
import type { PostDetailResponse, PostListItem } from '@/api/postService'
import {
  getPublicAuthorList,
  getPublicPostDetail,
  getPublicPostList,
  isPublicCacheableUrl,
  loadPublicSnapshotWithFallback,
  shouldBypassPublicCache,
} from '../publicContentCache'
import { postCache } from '../postCache'
import { authorCache } from '../authorCache'
import { getPublicSnapshot, setPublicSnapshot } from '../publicSnapshotCache'
import { cacheStats } from '../cacheStats'

vi.mock('../postCache', () => ({
  postCache: {
    getList: vi.fn(),
    setList: vi.fn(),
    getPostEntity: vi.fn(),
    setPostEntity: vi.fn(),
    deletePostEntity: vi.fn(),
  },
}))

vi.mock('../authorCache', () => ({
  authorCache: { getList: vi.fn(), setList: vi.fn() },
}))

vi.mock('../publicSnapshotCache', () => ({
  getPublicSnapshot: vi.fn(),
  setPublicSnapshot: vi.fn(),
}))

vi.mock('../cacheStats', () => ({
  cacheStats: {
    recordLayerHit: vi.fn(),
    recordStale: vi.fn(),
    recordFallback: vi.fn(),
  },
}))

const firstPost: PostListItem = {
  id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10',
  platform: 'youtube',
  view_count: 1,
  like_count: 0,
  comment_count: 0,
  media_count: 1,
}

const postDetail: PostDetailResponse = {
  id: firstPost.id,
  platform: firstPost.platform,
  title: 'Saved post',
  view_count: firstPost.view_count,
  like_count: firstPost.like_count,
  comment_count: firstPost.comment_count,
  media_count: firstPost.media_count,
  created_at: '2026-12-01T00:00:00Z',
  external_links: [],
}

async function expectCancelled(pending: Promise<unknown>, reason?: Error) {
  if (reason) await expect(pending).rejects.toBe(reason)
  else await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
}

describe('publicContentCache', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(postCache.setPostEntity).mockResolvedValue(undefined)
    vi.mocked(postCache.deletePostEntity).mockResolvedValue(undefined)
  })

  describe('snapshot fallback', () => {
    const scope = 'public-summary'
    const params = { limit: 4 }
    const freshData = { items: ['fresh'] }
    const cachedData = { items: ['cached'] }

    it.each([
      { state: 'with a previous snapshot', cached: cachedData },
      { state: 'without a previous snapshot', cached: undefined },
    ])('keeps successful network data $state when persistence fails', async ({ cached }) => {
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce(cached)
      vi.mocked(setPublicSnapshot).mockRejectedValueOnce(
        new DOMException('Data could not be cloned', 'DataCloneError')
      )
      const fetcher = vi.fn().mockResolvedValue(freshData)

      await expect(loadPublicSnapshotWithFallback(scope, params, fetcher)).resolves.toMatchObject({
        data: freshData,
        source: 'network',
        stale: false,
      })

      expect(fetcher).toHaveBeenCalledOnce()
      expect(setPublicSnapshot).toHaveBeenCalledExactlyOnceWith(scope, params, freshData)
      expect(getPublicSnapshot).not.toHaveBeenCalled()
      expect(cacheStats.recordLayerHit).toHaveBeenCalledExactlyOnceWith(
        'PUBLIC_SNAPSHOT',
        'network'
      )
      expect(cacheStats.recordFallback).not.toHaveBeenCalled()
    })

    it('still uses the stored snapshot and requested TTL when fetching fails', async () => {
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce(cachedData)
      const fetcher = vi.fn().mockRejectedValue(new Error('offline'))

      await expect(
        loadPublicSnapshotWithFallback(scope, params, fetcher, 1234)
      ).resolves.toMatchObject({ data: cachedData, source: 'snapshot', stale: true })

      expect(getPublicSnapshot).toHaveBeenCalledExactlyOnceWith(scope, params, 1234)
      expect(setPublicSnapshot).not.toHaveBeenCalled()
      expect(cacheStats.recordFallback).toHaveBeenCalledExactlyOnceWith('PUBLIC_SNAPSHOT')
      expect(cacheStats.recordLayerHit).toHaveBeenCalledExactlyOnceWith(
        'PUBLIC_SNAPSHOT',
        'snapshot'
      )
    })

    it('still rejects the fetch error when no snapshot is available', async () => {
      const error = new Error('offline')
      const fetcher = vi.fn().mockRejectedValue(error)

      await expect(loadPublicSnapshotWithFallback(scope, params, fetcher)).rejects.toBe(error)

      expect(setPublicSnapshot).not.toHaveBeenCalled()
      expect(cacheStats.recordLayerHit).not.toHaveBeenCalled()
    })

    it('still rejects a fetch AbortError instead of returning an existing snapshot', async () => {
      const error = new DOMException('Request cancelled', 'AbortError')
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce(cachedData)
      const fetcher = vi.fn().mockRejectedValue(error)

      await expect(loadPublicSnapshotWithFallback(scope, params, fetcher)).rejects.toBe(error)

      expect(setPublicSnapshot).not.toHaveBeenCalled()
      expect(cacheStats.recordFallback).not.toHaveBeenCalled()
    })
  })

  it('uses network-first for public post lists and writes list plus last-good snapshot', async () => {
    vi.mocked(postCache.getList).mockResolvedValue(undefined)
    const fetcher = vi.fn().mockResolvedValue({
      items: [firstPost],
      next_cursor: 'next-1',
      has_more: true,
    })

    const result = await getPublicPostList({ limit: 20, cursor: null }, fetcher)

    expect(result).toMatchObject({
      data: [firstPost],
      total: 1,
      next_cursor: 'next-1',
      has_more: true,
      source: 'network',
      stale: false,
    })
    expect(postCache.setList).toHaveBeenCalledWith(
      { limit: 20, cursor: null },
      [firstPost],
      1,
      undefined,
      { next_cursor: 'next-1', has_more: true }
    )
    expect(setPublicSnapshot).toHaveBeenCalled()
  })

  it('falls back to stale post list cache when network fails', async () => {
    vi.mocked(postCache.getList).mockResolvedValue({
      data: [firstPost],
      total: 1,
      fromCache: true,
      meta: {
        next_cursor: null,
        has_more: false,
      },
    })
    const fetcher = vi.fn().mockRejectedValue(new Error('offline'))

    const result = await getPublicPostList({ limit: 20, cursor: null }, fetcher)

    expect(result.source).toBe('cache')
    expect(result.stale).toBe(true)
    expect(result.data).toEqual([firstPost])
  })

  it.each([
    { id: 'one', platform: 42 },
    { id: 'one', tags: 'one' },
    { id: 'one', thumbnail_url: {} },
    { id: '   ' },
    null,
  ])('skips a damaged post list in favor of the saved page: %j', async (invalid) => {
    vi.mocked(postCache.getList).mockResolvedValueOnce({
      data: [firstPost, invalid],
      total: 2,
      fromCache: true,
    })
    const items = [{ id: 'saved' }]
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
      items,
      next_cursor: 'next',
      has_more: true,
    })
    const offline = vi.fn().mockRejectedValue(new Error('offline'))

    await expect(getPublicPostList({}, offline)).resolves.toMatchObject({
      data: items,
      total: 1,
      next_cursor: 'next',
      has_more: true,
      source: 'snapshot',
      stale: true,
    })
    expect(cacheStats.recordLayerHit).toHaveBeenCalledExactlyOnceWith(
      'PUBLIC_POST_LIST',
      'snapshot'
    )
    expect(cacheStats.recordStale).not.toHaveBeenCalled()
  })

  it.each([
    { items: null },
    { items: {} },
    { items: Array<PostListItem>(1) },
    { items: [{ id: 'one', tags: 'one' }] },
    { items: [{ id: 'one', platform: 42 }] },
    { items: [{ id: 'one', author_avatar_url: 7 }] },
  ])('keeps the fetch error when the post snapshot is invalid: %j', async (snapshot) => {
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce(snapshot)
    const failure = new Error('offline')
    const offline = vi.fn().mockRejectedValue(failure)

    await expect(getPublicPostList({}, offline)).rejects.toBe(failure)
    expect(cacheStats.recordLayerHit).not.toHaveBeenCalled()
    expect(cacheStats.recordFallback).not.toHaveBeenCalled()
  })

  it('accepts a valid empty post snapshot without pagination metadata', async () => {
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce({ items: [] })
    const offline = vi.fn().mockRejectedValue(new Error('offline'))

    await expect(getPublicPostList({}, offline)).resolves.toMatchObject({
      data: [],
      total: 0,
      next_cursor: null,
      has_more: false,
      source: 'snapshot',
    })
  })

  it('falls back to public snapshots when list cache is unavailable', async () => {
    vi.mocked(postCache.getList).mockResolvedValue(undefined)
    vi.mocked(getPublicSnapshot).mockResolvedValue({
      items: [firstPost],
      next_cursor: null,
      has_more: false,
    })
    const fetcher = vi.fn().mockRejectedValue(new Error('offline'))

    const result = await getPublicPostList({ limit: 20, cursor: null }, fetcher)

    expect(result.source).toBe('snapshot')
    expect(result.stale).toBe(true)
    expect(result.data).toEqual([firstPost])
  })

  it.each(['list', 'snapshot', 'both'] as const)(
    'keeps the fresh post page on cache write failure: %s',
    async (failure) => {
      const params = { limit: 20, cursor: null }
      const page = { items: [firstPost], next_cursor: 'fresh', has_more: true }
      if (failure !== 'both') {
        vi.mocked(postCache.getList).mockResolvedValueOnce({ data: [], total: 0, fromCache: true })
      }
      if (failure !== 'snapshot') {
        vi.mocked(postCache.setList).mockRejectedValueOnce(new Error('List write failed'))
      }
      if (failure !== 'list') {
        vi.mocked(setPublicSnapshot).mockRejectedValueOnce(
          new DOMException('Clone failed', 'DataCloneError')
        )
      }

      const result = await getPublicPostList(params, async () => page)

      expect(result).toMatchObject({
        data: page.items,
        total: 1,
        meta: { next_cursor: 'fresh', has_more: true },
        source: 'network',
        stale: false,
      })
      expect(postCache.setList).toHaveBeenCalledOnce()
      expect(setPublicSnapshot).toHaveBeenCalledExactlyOnceWith(result.key, params, page)
      expect(getPublicSnapshot).not.toHaveBeenCalled()
      expect(cacheStats.recordLayerHit).toHaveBeenCalledExactlyOnceWith(
        'PUBLIC_POST_LIST',
        'network'
      )
      expect(cacheStats.recordFallback).not.toHaveBeenCalled()
      expect(cacheStats.recordStale).not.toHaveBeenCalled()
    }
  )

  describe('post list refresh ordering', () => {
    const params = { limit: 20, cursor: null }
    const olderPage = {
      items: [{ ...firstPost, title: 'Older prewarm' }],
      next_cursor: null,
      has_more: false,
    }
    const freshPage = {
      items: [
        { ...firstPost, title: 'Newer foreground' },
        { ...firstPost, id: '01900000-0000-7000-8000-000000000002', title: 'New post' },
      ],
      next_cursor: 'fresh-cursor',
      has_more: true,
    }
    const freshMeta = { next_cursor: freshPage.next_cursor, has_more: freshPage.has_more }

    it('keeps the newer list and snapshot available offline after an older response arrives', async () => {
      let cached: Awaited<ReturnType<typeof postCache.getList>>
      let snapshot: unknown
      vi.mocked(postCache.getList).mockImplementation(async () => cached)
      vi.mocked(postCache.setList).mockImplementation(async (_params, data, total, _etag, meta) => {
        cached = { data, total, fromCache: true, ...(meta === undefined ? {} : { meta }) }
      })
      vi.mocked(setPublicSnapshot).mockImplementation(async (_key, _params, data) => {
        snapshot = data
      })
      const response = Promise.withResolvers<typeof olderPage>()
      const older = getPublicPostList(params, () => response.promise)
      await flushPromises()

      const fresh = await getPublicPostList(params, async () => freshPage)
      response.resolve(olderPage)
      await older

      expect
        .soft(postCache.setList)
        .toHaveBeenCalledExactlyOnceWith(
          params,
          freshPage.items,
          freshPage.items.length,
          undefined,
          freshMeta
        )
      expect.soft(setPublicSnapshot).toHaveBeenCalledExactlyOnceWith(fresh.key, params, freshPage)
      const offline = vi.fn().mockRejectedValue(new Error('offline'))
      await expect(getPublicPostList(params, offline)).resolves.toMatchObject({
        data: freshPage.items,
        total: freshPage.items.length,
        ...freshMeta,
        source: 'cache',
        stale: true,
      })

      vi.mocked(postCache.getList).mockResolvedValueOnce(undefined)
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce(snapshot)
      await expect(getPublicPostList(params, offline)).resolves.toMatchObject({
        data: freshPage.items,
        total: freshPage.items.length,
        ...freshMeta,
        source: 'snapshot',
        stale: true,
      })
    })

    it('keeps refreshes for different list parameters independent', async () => {
      vi.mocked(postCache.getList).mockResolvedValue(undefined)
      const response = Promise.withResolvers<typeof olderPage>()
      const older = getPublicPostList(params, () => response.promise)
      await flushPromises()
      const otherParams = { limit: 20, cursor: 'another-page' }
      const other = await getPublicPostList(otherParams, async () => freshPage)
      response.resolve(olderPage)
      const first = await older

      expect(postCache.setList).toHaveBeenCalledTimes(2)
      expect(postCache.setList).toHaveBeenCalledWith(
        params,
        olderPage.items,
        olderPage.items.length,
        undefined,
        { next_cursor: olderPage.next_cursor, has_more: olderPage.has_more }
      )
      expect(postCache.setList).toHaveBeenCalledWith(
        otherParams,
        freshPage.items,
        freshPage.items.length,
        undefined,
        freshMeta
      )
      expect(setPublicSnapshot).toHaveBeenCalledTimes(2)
      expect(setPublicSnapshot).toHaveBeenCalledWith(first.key, params, olderPage)
      expect(setPublicSnapshot).toHaveBeenCalledWith(other.key, otherParams, freshPage)
      expect(first.key).not.toBe(other.key)
    })

    it('keeps a delayed earlier cache read from replacing a later normalized-key refresh', async () => {
      const read = Promise.withResolvers<Awaited<ReturnType<typeof postCache.getList>>>()
      vi.mocked(postCache.getList)
        .mockReturnValueOnce(read.promise)
        .mockResolvedValueOnce(undefined)
      const earlierFetch = vi.fn().mockResolvedValue(olderPage)
      const older = getPublicPostList({ limit: 20 }, earlierFetch)
      const fresh = await getPublicPostList(params, async () => freshPage)
      read.resolve(undefined)
      await older

      expect(earlierFetch).toHaveBeenCalledOnce()
      expect(postCache.setList).toHaveBeenCalledExactlyOnceWith(
        params,
        freshPage.items,
        freshPage.items.length,
        undefined,
        freshMeta
      )
      expect(setPublicSnapshot).toHaveBeenCalledExactlyOnceWith(fresh.key, params, freshPage)
    })

    it('does not start an older snapshot write after a new refresh begins during its list write', async () => {
      vi.mocked(postCache.getList).mockResolvedValue(undefined)
      const write = Promise.withResolvers<void>()
      vi.mocked(postCache.setList).mockReturnValueOnce(write.promise).mockResolvedValue(undefined)
      const older = getPublicPostList(params, async () => olderPage)
      await flushPromises()
      expect.soft(postCache.setList).toHaveBeenCalledOnce()
      const response = Promise.withResolvers<typeof freshPage>()
      const newer = getPublicPostList(params, () => response.promise)
      await flushPromises()

      write.resolve()
      await older
      expect.soft(setPublicSnapshot).not.toHaveBeenCalled()
      response.resolve(freshPage)
      const fresh = await newer

      expect(postCache.setList).toHaveBeenCalledTimes(2)
      expect(setPublicSnapshot).toHaveBeenCalledExactlyOnceWith(fresh.key, params, freshPage)
    })
  })

  describe('cached detail refresh completion', () => {
    const cachedPost: PostDetailResponse = {
      id: firstPost.id,
      platform: 'youtube',
      title: 'Cached',
      view_count: 1,
      like_count: 0,
      comment_count: 0,
      media_count: 1,
      created_at: '2026-12-01T00:00:00.000Z',
      external_links: [],
    }
    const freshPost = { ...cachedPost, title: 'Refreshed' }

    it('returns cached details without waiting for the refresh by default', async () => {
      const response = Promise.withResolvers<typeof freshPost>()
      vi.mocked(postCache.getPostEntity).mockResolvedValueOnce(cachedPost)
      const onResult = vi.fn()
      const pending = getPublicPostDetail(firstPost.id, () => response.promise).then(onResult)
      await flushPromises()

      expect
        .soft(onResult)
        .toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ data: cachedPost, source: 'cache', stale: false })
        )
      expect.soft(postCache.setPostEntity).not.toHaveBeenCalled()
      response.resolve(freshPost)
      await pending
      await flushPromises()

      expect(postCache.setPostEntity).toHaveBeenCalledExactlyOnceWith(firstPost.id, freshPost)
    })

    it('can keep the caller pending until the cached detail refresh is persisted', async () => {
      const controller = new AbortController()
      const response = Promise.withResolvers<typeof freshPost>()
      const write = Promise.withResolvers<void>()
      vi.mocked(postCache.getPostEntity).mockResolvedValueOnce(cachedPost)
      vi.mocked(postCache.setPostEntity).mockReturnValueOnce(write.promise)
      const fetcher = vi.fn().mockReturnValueOnce(response.promise)
      const onResult = vi.fn()
      const pending = getPublicPostDetail(firstPost.id, fetcher, {
        signal: controller.signal,
        isCurrent: () => true,
        waitForRefresh: true,
      }).then(onResult)
      await flushPromises()

      expect.soft(onResult).not.toHaveBeenCalled()
      expect.soft(fetcher).toHaveBeenCalledExactlyOnceWith(firstPost.id, {
        signal: controller.signal,
      })
      response.resolve(freshPost)
      await flushPromises()
      expect.soft(postCache.setPostEntity).toHaveBeenCalledExactlyOnceWith(firstPost.id, freshPost)
      expect.soft(onResult).not.toHaveBeenCalled()
      write.resolve()
      await pending

      expect(onResult).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ data: cachedPost, source: 'cache', stale: false })
      )
    })

    it('still returns cached details when an awaited refresh fails', async () => {
      vi.mocked(postCache.getPostEntity).mockResolvedValueOnce(cachedPost)
      const fetcher = vi.fn().mockRejectedValueOnce(new Error('Offline'))

      await expect(
        getPublicPostDetail(firstPost.id, fetcher, { waitForRefresh: true })
      ).resolves.toMatchObject({ data: cachedPost, source: 'cache', stale: false })

      expect(fetcher).toHaveBeenCalledOnce()
      expect(postCache.setPostEntity).not.toHaveBeenCalled()
    })
  })

  it('does not let an older detail refresh overwrite the latest cached entity', async () => {
    const cachedPost = { ...firstPost, title: 'Cached' }
    const stalePost = { ...firstPost, title: 'Older response' }
    const freshPost = { ...firstPost, title: 'Latest response' }
    let resolveOlder!: (post: typeof stalePost) => void
    const olderResponse = new Promise<typeof stalePost>((resolve) => {
      resolveOlder = resolve
    })
    vi.mocked(postCache.getPostEntity).mockResolvedValue(cachedPost)
    vi.mocked(postCache.setPostEntity).mockResolvedValue(undefined)
    const fetcher = vi.fn().mockReturnValueOnce(olderResponse).mockResolvedValueOnce(freshPost)

    await getPublicPostDetail(firstPost.id, fetcher)
    await getPublicPostDetail(firstPost.id, fetcher)
    await vi.waitFor(() =>
      expect(postCache.setPostEntity).toHaveBeenCalledExactlyOnceWith(firstPost.id, freshPost)
    )

    resolveOlder(stalePost)
    await Promise.resolve()
    await Promise.resolve()

    expect(postCache.setPostEntity).toHaveBeenCalledExactlyOnceWith(firstPost.id, freshPost)
  })

  it('does not start a detail refresh if cancelled while reading the cached post', async () => {
    const controller = new AbortController()
    const read = Promise.withResolvers<typeof firstPost>()
    vi.mocked(postCache.getPostEntity).mockReturnValueOnce(read.promise)
    const fetcher = vi.fn()
    const pending = getPublicPostDetail(firstPost.id, fetcher, { signal: controller.signal })
    controller.abort()
    read.resolve(firstPost)

    await expectCancelled(pending)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('does not let a delayed older cache read replace a newer detail refresh', async () => {
    const read = Promise.withResolvers<typeof firstPost>()
    const olderPost: PostDetailResponse = {
      id: firstPost.id,
      platform: 'youtube',
      title: 'Older request',
      view_count: 1,
      like_count: 0,
      comment_count: 0,
      media_count: 1,
      created_at: '2026-12-01T00:00:00.000Z',
      external_links: [],
    }
    const freshPost = { ...olderPost, title: 'Newer request' }
    const response = Promise.withResolvers<typeof freshPost>()
    vi.mocked(postCache.getPostEntity)
      .mockReturnValueOnce(read.promise)
      .mockResolvedValueOnce(firstPost)
    vi.mocked(postCache.setPostEntity).mockResolvedValue(undefined)
    const older = getPublicPostDetail(firstPost.id, async () => olderPost)
    await getPublicPostDetail(firstPost.id, () => response.promise)
    await flushPromises()

    read.resolve(firstPost)
    await older
    await flushPromises()
    expect(postCache.setPostEntity).not.toHaveBeenCalled()

    response.resolve(freshPost)
    await flushPromises()

    expect(postCache.setPostEntity).toHaveBeenCalledExactlyOnceWith(firstPost.id, freshPost)
  })

  it('keeps the cancellation reason when a detail request resolves after abort', async () => {
    const controller = new AbortController()
    const reason = new Error('Post request cancelled')
    const response = Promise.withResolvers<typeof firstPost>()
    const fetcher = vi.fn().mockReturnValueOnce(response.promise)
    const pending = getPublicPostDetail(firstPost.id, fetcher, { signal: controller.signal })
    await flushPromises()
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(firstPost.id, { signal: controller.signal })
    controller.abort(reason)
    response.resolve(firstPost)

    await expectCancelled(pending, reason)
    expect(postCache.setPostEntity).not.toHaveBeenCalled()
  })

  describe.each(['posts', 'authors'] as const)('%s list cancellation', (resource) => {
    const load = resource === 'posts' ? getPublicPostList : getPublicAuthorList
    const cache = resource === 'posts' ? postCache : authorCache

    it('does not read the cache or fetch when the signal is already aborted', async () => {
      const controller = new AbortController()
      const reason = new Error('List request cancelled')
      controller.abort(reason)
      const fetcher = vi.fn().mockResolvedValue({ items: [] })

      await expect(load({}, fetcher, { signal: controller.signal })).rejects.toBe(reason)

      expect(cache.getList).not.toHaveBeenCalled()
      expect(fetcher).not.toHaveBeenCalled()
    })

    it('does not fetch when cancellation happens during the cache read', async () => {
      const read = Promise.withResolvers<undefined>()
      vi.mocked(cache.getList).mockReturnValueOnce(read.promise)
      const fetcher = vi.fn().mockResolvedValue({ items: [] })
      const controller = new AbortController()
      const pending = load({}, fetcher, { signal: controller.signal })
      const rejected = expectCancelled(pending)
      controller.abort()
      read.resolve(undefined)
      await rejected

      expect(fetcher).not.toHaveBeenCalled()
      expect(cache.setList).not.toHaveBeenCalled()
    })

    it('does not cache a successful response received after cancellation', async () => {
      vi.mocked(cache.getList).mockResolvedValueOnce(undefined)
      const response = Promise.withResolvers<{ items: [] }>()
      const fetcher = vi.fn().mockReturnValue(response.promise)
      const controller = new AbortController()
      const reason = new Error('List request cancelled')
      const pending = load({}, fetcher, { signal: controller.signal })
      const rejected = expectCancelled(pending, reason)
      await flushPromises()
      controller.abort(reason)
      response.resolve({ items: [] })
      await rejected

      expect(cache.setList).not.toHaveBeenCalled()
      expect(setPublicSnapshot).not.toHaveBeenCalled()
    })

    it('preserves the cancellation reason instead of returning a cached list', async () => {
      vi.mocked(cache.getList).mockResolvedValueOnce({
        cache_key: 'list',
        cached_at: 0,
        data: [],
        total: 0,
        fromCache: true,
      })
      const response = Promise.withResolvers<never>()
      const fetcher = vi.fn().mockReturnValue(response.promise)
      const controller = new AbortController()
      const reason = new Error('List request cancelled')
      const pending = load({}, fetcher, { signal: controller.signal })
      const rejected = expectCancelled(pending, reason)
      await flushPromises()
      controller.abort(reason)
      response.reject(new Error('Network stopped'))
      await rejected

      expect(getPublicSnapshot).not.toHaveBeenCalled()
    })

    it('preserves an AbortError from a list write without trying another cache', async () => {
      const error = new DOMException('Operation cancelled', 'AbortError')
      vi.mocked(cache.setList).mockRejectedValueOnce(error)
      const fetcher = vi.fn().mockResolvedValue({ items: [] })

      await expect(load({}, fetcher)).rejects.toBe(error)

      expect(setPublicSnapshot).not.toHaveBeenCalled()
      expect(getPublicSnapshot).not.toHaveBeenCalled()
      expect(cacheStats.recordLayerHit).not.toHaveBeenCalled()
    })

    it('does not publish a result or start another write after cancellation during a cache write', async () => {
      vi.mocked(cache.getList).mockResolvedValueOnce(undefined)
      const write = Promise.withResolvers<void>()
      vi.mocked(cache.setList).mockReturnValueOnce(write.promise)
      const fetcher = vi.fn().mockResolvedValue({ items: [] })
      const controller = new AbortController()
      const pending = load({}, fetcher, { signal: controller.signal })
      const rejected = expectCancelled(pending)
      await flushPromises()
      expect(cache.setList).toHaveBeenCalledOnce()
      controller.abort()
      write.resolve()
      await rejected

      expect(setPublicSnapshot).not.toHaveBeenCalled()
    })
  })

  it('keeps a transport AbortError from starting a snapshot fallback read', async () => {
    vi.mocked(postCache.getList).mockResolvedValueOnce(undefined)
    const error = new DOMException('Request aborted', 'AbortError')
    const fetcher = vi.fn().mockRejectedValue(error)

    await expect(getPublicPostList({}, fetcher)).rejects.toBe(error)

    expect(getPublicSnapshot).not.toHaveBeenCalled()
  })

  describe('author list refresh ordering', () => {
    const params = { limit: 20, cursor: null }
    const olderAuthor: AuthorListItem = {
      id: 'older-author',
      platform: 'youtube',
      username: 'older',
      is_verified: false,
    }
    const newerAuthor: AuthorListItem = { ...olderAuthor, id: 'newer-author', username: 'newer' }
    const olderPage = { items: [olderAuthor], next_cursor: null, has_more: false }
    const newerPage = { items: [newerAuthor], next_cursor: 'newer-cursor', has_more: true }

    it('keeps the fresh author page and cursor if the list write fails', async () => {
      vi.mocked(authorCache.getList).mockResolvedValueOnce({
        cache_key: 'authors',
        cached_at: Date.now(),
        data: olderPage.items,
        total: 1,
      })
      vi.mocked(authorCache.setList).mockRejectedValueOnce(new Error('List write failed'))

      await expect(getPublicAuthorList(params, async () => newerPage)).resolves.toMatchObject({
        data: newerPage.items,
        next_cursor: newerPage.next_cursor,
        has_more: true,
        source: 'network',
        stale: false,
      })
      expect(cacheStats.recordLayerHit).toHaveBeenCalledExactlyOnceWith(
        'PUBLIC_AUTHOR_LIST',
        'network'
      )
      expect(cacheStats.recordFallback).not.toHaveBeenCalled()
      expect(cacheStats.recordStale).not.toHaveBeenCalled()
    })

    it('keeps newer data and pagination available offline after an older prewarm finishes', async () => {
      let cached: Awaited<ReturnType<typeof authorCache.getList>>
      vi.mocked(authorCache.getList).mockImplementation(async () => cached)
      vi.mocked(authorCache.setList).mockImplementation(
        async (_params, data, total, _etag, meta) => {
          cached = {
            cache_key: 'authors',
            data,
            total,
            cached_at: Date.now(),
            ...(meta === undefined ? {} : { meta }),
          }
        }
      )
      const response = Promise.withResolvers<typeof olderPage>()
      const older = getPublicAuthorList(params, () => response.promise)
      await flushPromises()
      await getPublicAuthorList(params, async () => newerPage)
      response.resolve(olderPage)
      await expect(older).resolves.toMatchObject({ data: olderPage.items, source: 'network' })

      await expect(
        getPublicAuthorList(params, async () => {
          throw new Error('Offline')
        })
      ).resolves.toMatchObject({
        data: newerPage.items,
        total: 1,
        next_cursor: newerPage.next_cursor,
        has_more: true,
        source: 'cache',
        stale: true,
      })
    })

    it('uses request order when an earlier normalized-key cache read finishes late', async () => {
      const read = Promise.withResolvers<Awaited<ReturnType<typeof authorCache.getList>>>()
      vi.mocked(authorCache.getList)
        .mockReturnValueOnce(read.promise)
        .mockResolvedValueOnce(undefined)
      const earlierFetch = vi.fn().mockResolvedValue(olderPage)
      const older = getPublicAuthorList({ limit: 20 }, earlierFetch)
      await getPublicAuthorList(params, async () => newerPage)
      read.resolve(undefined)
      await older

      expect(earlierFetch).toHaveBeenCalledOnce()
      expect(authorCache.setList).toHaveBeenCalledExactlyOnceWith(
        params,
        newerPage.items,
        1,
        undefined,
        { next_cursor: newerPage.next_cursor, has_more: true }
      )
    })

    it.each([
      { limit: 24, cursor: null },
      { limit: 20, cursor: 'another-page' },
    ])('keeps the list for $limit / $cursor independent', async (otherParams) => {
      const response = Promise.withResolvers<typeof olderPage>()
      const older = getPublicAuthorList(params, () => response.promise)
      await flushPromises()
      const other = await getPublicAuthorList(otherParams, async () => newerPage)
      response.resolve(olderPage)
      const first = await older

      expect(authorCache.setList).toHaveBeenCalledTimes(2)
      expect(authorCache.setList).toHaveBeenCalledWith(params, olderPage.items, 1, undefined, {
        next_cursor: null,
        has_more: false,
      })
      expect(authorCache.setList).toHaveBeenCalledWith(otherParams, newerPage.items, 1, undefined, {
        next_cursor: newerPage.next_cursor,
        has_more: true,
      })
      expect(first.key).not.toBe(other.key)
    })

    it('does not let an older completion release a newer pending refresh', async () => {
      const olderResponse = Promise.withResolvers<typeof olderPage>()
      const newerResponse = Promise.withResolvers<typeof newerPage>()
      const older = getPublicAuthorList(params, () => olderResponse.promise)
      await flushPromises()
      const newer = getPublicAuthorList(params, () => newerResponse.promise)
      await flushPromises()
      olderResponse.resolve(olderPage)
      await older
      expect.soft(authorCache.setList).not.toHaveBeenCalled()
      newerResponse.resolve(newerPage)
      await newer

      expect(authorCache.setList).toHaveBeenCalledExactlyOnceWith(
        params,
        newerPage.items,
        1,
        undefined,
        { next_cursor: newerPage.next_cursor, has_more: true }
      )
    })
  })

  it('preserves the network failure instead of serving a broken author card offline', async () => {
    vi.mocked(authorCache.getList).mockResolvedValueOnce({
      cache_key: 'authors',
      data: [
        {
          id: 'author',
          platform: 'youtube',
          username: 'reader',
          is_verified: false,
          avatar_url: 12,
        },
      ],
      total: 1,
      cached_at: Date.now(),
    })
    const failure = new Error('offline')
    await expect(getPublicAuthorList({}, vi.fn().mockRejectedValueOnce(failure))).rejects.toBe(
      failure
    )
    expect(cacheStats.recordStale).not.toHaveBeenCalled()
  })

  it('keeps author list network results and offline fallback available', async () => {
    vi.mocked(authorCache.getList).mockResolvedValueOnce(undefined)
    const author = { id: 'author', platform: 'youtube', username: 'author', is_verified: false }
    const fetcher = vi
      .fn()
      .mockResolvedValue({ items: [author], next_cursor: null, has_more: false })
    await expect(getPublicAuthorList({}, fetcher)).resolves.toMatchObject({
      data: [author],
      source: 'network',
      stale: false,
    })
    expect(authorCache.setList).toHaveBeenCalledExactlyOnceWith(
      { cursor: null },
      [author],
      1,
      undefined,
      { next_cursor: null, has_more: false }
    )

    vi.mocked(authorCache.getList).mockResolvedValueOnce({
      cache_key: 'authors',
      data: [author],
      total: 1,
      cached_at: 0,
    })
    fetcher.mockRejectedValueOnce(new Error('offline'))
    await expect(getPublicAuthorList({}, fetcher)).resolves.toMatchObject({
      data: [author],
      source: 'cache',
      stale: true,
    })
  })

  it('does not return a snapshot read that completes after cancellation', async () => {
    vi.mocked(postCache.getList).mockResolvedValueOnce(undefined)
    const read = Promise.withResolvers<{ items: PostListItem[] }>()
    vi.mocked(getPublicSnapshot).mockReturnValueOnce(read.promise)
    const fetcher = vi.fn().mockRejectedValue(new Error('offline'))
    const controller = new AbortController()
    const pending = getPublicPostList({}, fetcher, { signal: controller.signal })
    const rejected = expectCancelled(pending)
    await flushPromises()
    expect(getPublicSnapshot).toHaveBeenCalledOnce()
    controller.abort()
    read.resolve({ items: [firstPost] })
    await rejected
  })

  it('keeps public cache boundaries away from private endpoints and no-store requests', () => {
    expect(isPublicCacheableUrl('/api/v1/posts')).toBe(true)
    expect(isPublicCacheableUrl('/api/v1/auth/session')).toBe(false)
    expect(isPublicCacheableUrl('/api/v1/notifications')).toBe(false)
    expect(isPublicCacheableUrl('/api/v1/favorites')).toBe(false)
    expect(shouldBypassPublicCache({ cache: 'no-store' })).toBe(true)
    expect(shouldBypassPublicCache({ credentials: 'include' })).toBe(true)
  })

  it('fetches uncached public details and writes them once', async () => {
    const fetcher = vi.fn().mockResolvedValue(postDetail)

    await expect(getPublicPostDetail(postDetail.id, fetcher)).resolves.toMatchObject({
      data: postDetail,
      source: 'network',
    })
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(postDetail.id, {})
    expect(postCache.setPostEntity).toHaveBeenCalledExactlyOnceWith(postDetail.id, postDetail)
  })

  it('returns cached public details while a current background refresh saves fresh data', async () => {
    vi.mocked(postCache.getPostEntity).mockResolvedValue(postDetail)
    const response = Promise.withResolvers<PostDetailResponse>()
    const fresh = { ...postDetail, title: 'Fresh' }

    await expect(getPublicPostDetail(postDetail.id, () => response.promise)).resolves.toMatchObject(
      {
        data: postDetail,
        source: 'cache',
      }
    )
    expect(postCache.setPostEntity).not.toHaveBeenCalled()
    response.resolve(fresh)
    await flushPromises()

    expect(postCache.setPostEntity).toHaveBeenCalledExactlyOnceWith(postDetail.id, fresh)
  })

  it('invalidates public cached details when the current background refresh returns 404', async () => {
    vi.mocked(postCache.getPostEntity).mockResolvedValue(postDetail)
    const response = Promise.withResolvers<PostDetailResponse>()
    await getPublicPostDetail(postDetail.id, () => response.promise)

    response.reject(new ApiError('Missing', 404, 'NOT_FOUND'))
    await flushPromises()

    expect(postCache.deletePostEntity).toHaveBeenCalledExactlyOnceWith(postDetail.id)
    expect(postCache.setPostEntity).not.toHaveBeenCalled()
  })

  it.each(['success', '404'] as const)(
    'does not change cached public details when a cancelled background refresh returns %s',
    async (outcome) => {
      vi.mocked(postCache.getPostEntity).mockResolvedValue(postDetail)
      const response = Promise.withResolvers<PostDetailResponse>()
      const controller = new AbortController()
      await getPublicPostDetail(postDetail.id, () => response.promise, {
        signal: controller.signal,
      })

      controller.abort()
      if (outcome === '404') response.reject(new ApiError('Missing', 404, 'NOT_FOUND'))
      else response.resolve({ ...postDetail, title: 'Fresh' })
      await flushPromises()

      expect(postCache.deletePostEntity).not.toHaveBeenCalled()
      expect(postCache.setPostEntity).not.toHaveBeenCalled()
    }
  )

  it('rejects a pre-aborted public detail load before reading cache or fetching', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetcher = vi.fn()

    await expect(
      getPublicPostDetail(postDetail.id, fetcher, { signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(postCache.getPostEntity).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('does not start a refresh if the public detail cache read finishes after cancellation', async () => {
    const response = Promise.withResolvers<unknown>()
    vi.mocked(postCache.getPostEntity).mockReturnValue(response.promise)
    const controller = new AbortController()
    const fetcher = vi.fn()
    const cancelled = expectCancelled(
      getPublicPostDetail(postDetail.id, fetcher, { signal: controller.signal })
    )

    controller.abort()
    response.resolve(postDetail)
    await cancelled

    expect(fetcher).not.toHaveBeenCalled()
    expect(postCache.setPostEntity).not.toHaveBeenCalled()
  })

  it('does not save or return a foreground detail after cancellation', async () => {
    const response = Promise.withResolvers<PostDetailResponse>()
    const controller = new AbortController()
    const fetcher = vi.fn().mockReturnValue(response.promise)
    const cancelled = expectCancelled(
      getPublicPostDetail(postDetail.id, fetcher, { signal: controller.signal })
    )
    await flushPromises()
    expect(fetcher).toHaveBeenCalledOnce()

    controller.abort()
    response.resolve(postDetail)
    await cancelled

    expect(postCache.setPostEntity).not.toHaveBeenCalled()
  })

  it('does not cache details that carry session data', async () => {
    const fresh = { ...postDetail, session: null }

    await expect(getPublicPostDetail(postDetail.id, async () => fresh)).resolves.toMatchObject({
      data: fresh,
      source: 'network',
    })
    expect(postCache.setPostEntity).not.toHaveBeenCalled()
  })
})
