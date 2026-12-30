import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import type { AuthorListItem } from '@/api/authorService'
import type { PostDetailResponse, PostListItem } from '@/api/postService'
import {
  getPublicAuthorDetail,
  getPublicAuthorList,
  getPublicPostDetail,
  getPublicPostList,
  isPublicCacheableUrl,
  shouldBypassPublicCache,
} from '../publicContentCache'
import { authorCache } from '../authorCache'
import { postCache } from '../postCache'
import { getPublicSnapshot, setPublicSnapshot } from '../publicSnapshotCache'

vi.mock('../authorCache', () => ({
  authorCache: {
    getAuthor: vi.fn(),
    setAuthor: vi.fn(),
    getList: vi.fn(),
    setList: vi.fn(),
  },
}))

vi.mock('../postCache', () => ({
  postCache: {
    getPostEntity: vi.fn(),
    setPostEntity: vi.fn(),
    deletePostEntity: vi.fn().mockResolvedValue(undefined),
    getList: vi.fn(),
    setList: vi.fn(),
  },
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

const firstPost = {
  id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10',
  platform: 'youtube',
  view_count: 1,
  like_count: 0,
  comment_count: 0,
  media_count: 1,
} satisfies PostListItem

const postDetail: PostDetailResponse = {
  ...firstPost,
  created_at: '2026-01-01T00:00:00Z',
  external_links: [],
}

const firstAuthor: AuthorListItem = {
  id: 'author-1',
  platform: 'youtube',
  username: 'author',
  is_verified: false,
}

describe('publicContentCache', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('uses network-first for public post lists and writes list plus last-good snapshot', async () => {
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
    expect(postCache.getList).not.toHaveBeenCalled()
    expect(getPublicSnapshot).not.toHaveBeenCalled()
    expect(postCache.setList).toHaveBeenCalledWith(
      { limit: 20, cursor: null },
      [firstPost],
      1,
      undefined,
      { next_cursor: 'next-1', has_more: true }
    )
    expect(setPublicSnapshot).toHaveBeenCalled()
  })

  it('loads authors without reading the old list and stores pagination for offline use', async () => {
    const result = await getPublicAuthorList({ limit: 20 }, async () => ({
      items: [firstAuthor],
      next_cursor: 'next',
      has_more: true,
    }))

    expect(result).toMatchObject({ data: [firstAuthor], source: 'network', stale: false })
    expect(authorCache.getList).not.toHaveBeenCalled()
    expect(authorCache.setList).toHaveBeenCalledWith(
      { limit: 20, cursor: null },
      [firstAuthor],
      1,
      undefined,
      { next_cursor: 'next', has_more: true }
    )
  })

  it('reads the author list after a timeout when the caller has not canceled', async () => {
    const fetcher = vi.fn().mockRejectedValue(Object.assign(new Error('timeout'), { status: 408 }))
    vi.mocked(authorCache.getList).mockResolvedValue({
      cache_key: 'author_list',
      data: [firstAuthor],
      total: 1,
      meta: { next_cursor: 'next', has_more: true },
      cached_at: Date.now(),
    })

    const result = await getPublicAuthorList({ limit: 20 }, fetcher, {
      signal: new AbortController().signal,
    })

    expect(fetcher).toHaveBeenCalledBefore(vi.mocked(authorCache.getList))
    expect(result).toMatchObject({
      data: [firstAuthor],
      next_cursor: 'next',
      has_more: true,
      source: 'cache',
      stale: true,
    })
  })

  describe.each([
    { name: 'post', load: getPublicPostList, cache: postCache },
    { name: 'author', load: getPublicAuthorList, cache: authorCache },
  ])('$name list cancellation', ({ load, cache }) => {
    it('skips both network and cache for a canceled request', async () => {
      const fetcher = vi.fn()
      const signal = AbortSignal.abort()
      await expect(load({}, fetcher, { signal })).rejects.toBe(signal.reason)
      expect(fetcher).not.toHaveBeenCalled()
      expect(cache.getList).not.toHaveBeenCalled()
    })

    it('does not read offline data after an AbortError', async () => {
      const error = new DOMException('Canceled', 'AbortError')
      await expect(load({}, vi.fn().mockRejectedValue(error))).rejects.toBe(error)
      expect(cache.getList).not.toHaveBeenCalled()
      expect(getPublicSnapshot).not.toHaveBeenCalled()
    })

    it('respects cancellation even when the client maps it to a timeout', async () => {
      const controller = new AbortController()
      const fetcher = async () => {
        controller.abort()
        throw Object.assign(new Error('timeout'), { status: 408 })
      }
      await expect(load({}, fetcher, { signal: controller.signal })).rejects.toMatchObject({
        name: 'AbortError',
      })
      expect(cache.getList).not.toHaveBeenCalled()
      expect(getPublicSnapshot).not.toHaveBeenCalled()
    })

    it('does not write a late response after cancellation', async () => {
      const controller = new AbortController()
      const fetcher = async () => {
        controller.abort()
        return { items: [], has_more: false }
      }
      await expect(load({}, fetcher, { signal: controller.signal })).rejects.toMatchObject({
        name: 'AbortError',
      })
      expect(cache.setList).not.toHaveBeenCalled()
      expect(setPublicSnapshot).not.toHaveBeenCalled()
    })
  })

  describe.each([
    {
      name: 'post',
      load: getPublicPostDetail,
      read: postCache.getPostEntity,
      write: postCache.setPostEntity,
      cached: postDetail,
      fresh: { ...postDetail, view_count: 2 },
      mockHit: () => vi.mocked(postCache.getPostEntity).mockResolvedValue(postDetail),
    },
    {
      name: 'author',
      load: getPublicAuthorDetail,
      read: authorCache.getAuthor,
      write: authorCache.setAuthor,
      cached: firstAuthor,
      fresh: { ...firstAuthor, username: 'updated' },
      mockHit: () =>
        vi.mocked(authorCache.getAuthor).mockResolvedValue({
          id: firstAuthor.id,
          data: firstAuthor,
          cached_at: Date.now(),
        }),
    },
  ])('$name detail cancellation', ({ load, read, write, cached, fresh, mockHit }) => {
    const { id } = cached

    it('skips both cache and network for a canceled request', async () => {
      const signal = AbortSignal.abort()
      const fetcher = vi.fn()
      await expect(load(id, fetcher, { signal })).rejects.toBe(signal.reason)
      expect(read).not.toHaveBeenCalled()
      expect(fetcher).not.toHaveBeenCalled()
    })

    it.each([true, false])('stops during a cache lookup (hit: %s)', async (hit) => {
      const controller = new AbortController()
      const fetcher = vi.fn()
      if (hit) mockHit()
      const result = load(id, fetcher, { signal: controller.signal })
      expect(read).toHaveBeenCalledWith(id)
      controller.abort()
      await expect(result).rejects.toBe(controller.signal.reason)
      expect(fetcher).not.toHaveBeenCalled()
    })

    it('drops a late network response without writing it', async () => {
      const controller = new AbortController()
      const fetcher = vi.fn().mockImplementation(async () => {
        controller.abort()
        return fresh
      })
      await expect(load(id, fetcher, { signal: controller.signal })).rejects.toMatchObject({
        name: 'AbortError',
      })
      expect(write).not.toHaveBeenCalled()
    })

    it('preserves the reason if the client maps cancellation to a timeout', async () => {
      const controller = new AbortController()
      const reason = new Error('canceled')
      const fetcher = async () => {
        controller.abort(reason)
        throw Object.assign(new Error('timeout'), { status: 408 })
      }
      await expect(load(id, fetcher, { signal: controller.signal })).rejects.toBe(reason)
      expect(write).not.toHaveBeenCalled()
    })

    it('stores and returns the network response on an active cache miss', async () => {
      const fetcher = vi.fn().mockResolvedValue(fresh)
      const result = await load(id, fetcher)
      expect(result).toMatchObject({ data: fresh, source: 'network', stale: false })
      expect(write).toHaveBeenCalledWith(id, fresh)
    })

    it('does not return a response if canceled during the cache write', async () => {
      const controller = new AbortController()
      vi.mocked(write).mockImplementation(async () => controller.abort())
      const fetcher = vi.fn().mockResolvedValue(fresh)
      await expect(load(id, fetcher, { signal: controller.signal })).rejects.toMatchObject({
        name: 'AbortError',
      })
    })

    it.each([true, false])('returns cached data before refreshing (cancel: %s)', async (cancel) => {
      mockHit()
      const controller = new AbortController()
      const refresh = Promise.withResolvers<typeof fresh>()
      const fetcher = vi.fn().mockReturnValue(refresh.promise)
      const result = await load(id, fetcher, { signal: controller.signal })
      expect(result).toMatchObject({ data: cached, source: 'cache', stale: false })
      expect(fetcher).toHaveBeenCalledWith(id, { signal: controller.signal })
      expect(write).not.toHaveBeenCalled()

      if (cancel) controller.abort()
      refresh.resolve(fresh)
      await refresh.promise
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(cancel ? 0 : 1))
      expect(vi.mocked(write).mock.calls).toEqual(cancel ? [] : [[id, fresh]])
    })
  })

  it('does not invalidate a cached post if its background refresh is cancelled before a late 404', async () => {
    vi.mocked(postCache.getPostEntity).mockResolvedValue(postDetail)
    const refresh = Promise.withResolvers<PostDetailResponse>()
    const controller = new AbortController()
    await getPublicPostDetail(postDetail.id, () => refresh.promise, {
      signal: controller.signal,
    })

    controller.abort()
    refresh.reject(new ApiError('Post not found', 404, 'NOT_FOUND'))
    await refresh.promise.catch(() => undefined)
    await Promise.resolve()

    expect(postCache.deletePostEntity).not.toHaveBeenCalled()
  })

  it('keeps non-cacheable post details out of the cache', async () => {
    const fresh = { ...postDetail, session: null }
    const result = await getPublicPostDetail(postDetail.id, async () => fresh)
    expect(result.data).toBe(fresh)
    expect(postCache.setPostEntity).not.toHaveBeenCalled()
  })

  it('does not read a snapshot if canceled during the list lookup', async () => {
    const controller = new AbortController()
    vi.mocked(postCache.getList).mockImplementation(async () => {
      controller.abort()
      return undefined
    })
    const fetcher = vi.fn().mockRejectedValue(new Error('offline'))
    await expect(
      getPublicPostList({}, fetcher, { signal: controller.signal })
    ).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(getPublicSnapshot).not.toHaveBeenCalled()
  })

  it('drops a snapshot if canceled during the snapshot lookup', async () => {
    const controller = new AbortController()
    vi.mocked(getPublicSnapshot).mockImplementation(async () => {
      controller.abort()
      return { items: [firstPost], has_more: false }
    })
    const fetcher = vi.fn().mockRejectedValue(new Error('offline'))
    await expect(
      getPublicPostList({}, fetcher, { signal: controller.signal })
    ).rejects.toMatchObject({
      name: 'AbortError',
    })
  })

  it('does not fall back to the just-written list if saving the snapshot fails', async () => {
    const error = new Error('snapshot write failed')
    vi.mocked(setPublicSnapshot).mockRejectedValue(error)
    const fetcher = async () => ({ items: [firstPost], has_more: false })
    await expect(getPublicPostList({}, fetcher)).resolves.toMatchObject({
      data: [firstPost],
      source: 'network',
      stale: false,
    })
    expect(postCache.getList).not.toHaveBeenCalled()
    expect(getPublicSnapshot).not.toHaveBeenCalled()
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

    expect(fetcher).toHaveBeenCalledBefore(vi.mocked(postCache.getList))
    expect(getPublicSnapshot).not.toHaveBeenCalled()
    expect(result.source).toBe('cache')
    expect(result.stale).toBe(true)
    expect(result.data).toEqual([firstPost])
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

    expect(postCache.getList).toHaveBeenCalledBefore(vi.mocked(getPublicSnapshot))
    expect(result.source).toBe('snapshot')
    expect(result.stale).toBe(true)
    expect(result.data).toEqual([firstPost])
  })

  it('keeps public cache boundaries away from private endpoints and no-store requests', () => {
    expect(isPublicCacheableUrl('/api/v1/posts')).toBe(true)
    expect(isPublicCacheableUrl('/api/v1/auth/session')).toBe(false)
    expect(isPublicCacheableUrl('/api/v1/notifications')).toBe(false)
    expect(isPublicCacheableUrl('/api/v1/favorites')).toBe(false)
    expect(shouldBypassPublicCache({ cache: 'no-store' })).toBe(true)
    expect(shouldBypassPublicCache({ credentials: 'include' })).toBe(true)
  })
})
