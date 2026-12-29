import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { ApiError } from '@/api/client'
import type { PostDetailResponse, PostListItem } from '@/api/postService'
import {
  getPublicPostDetail,
  getPublicPostList,
  isPublicCacheableUrl,
  shouldBypassPublicCache,
} from '../publicContentCache'
import { postCache } from '../postCache'
import { getPublicSnapshot, setPublicSnapshot } from '../publicSnapshotCache'

vi.mock('../postCache', () => ({
  postCache: {
    getList: vi.fn(),
    setList: vi.fn(),
    getPostEntity: vi.fn(),
    setPostEntity: vi.fn(),
    deletePostEntity: vi.fn(),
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

async function expectAbortError(promise: Promise<unknown>) {
  await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
}

describe('publicContentCache', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(postCache.setPostEntity).mockResolvedValue(undefined)
    vi.mocked(postCache.deletePostEntity).mockResolvedValue(undefined)
  })

  it('fetches uncached public details and writes them once', async () => {
    const fetcher = vi.fn().mockResolvedValue(postDetail)

    await expect(getPublicPostDetail(postDetail.id, fetcher)).resolves.toMatchObject({
      data: postDetail,
      source: 'network',
    })
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(postDetail.id, undefined)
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
    const cancelled = expectAbortError(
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
    const cancelled = expectAbortError(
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

  it('keeps public cache boundaries away from private endpoints and no-store requests', () => {
    expect(isPublicCacheableUrl('/api/v1/posts')).toBe(true)
    expect(isPublicCacheableUrl('/api/v1/auth/session')).toBe(false)
    expect(isPublicCacheableUrl('/api/v1/notifications')).toBe(false)
    expect(isPublicCacheableUrl('/api/v1/favorites')).toBe(false)
    expect(shouldBypassPublicCache({ cache: 'no-store' })).toBe(true)
    expect(shouldBypassPublicCache({ credentials: 'include' })).toBe(true)
  })
})
