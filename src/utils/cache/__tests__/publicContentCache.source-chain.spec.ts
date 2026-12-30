import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { AuthorListItem } from '@/api/authorService'
import type { PostDetailResponse, PostListItem } from '@/api/postService'
import {
  getPublicAuthorList,
  getPublicPostDetail,
  getPublicPostList,
  loadPublicSnapshotWithFallback,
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

async function expectCancelled(pending: Promise<unknown>, reason?: Error) {
  if (reason) await expect(pending).rejects.toBe(reason)
  else await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
}

describe('publicContentCache', () => {
  beforeEach(() => {
    vi.resetAllMocks()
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
})
