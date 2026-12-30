import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { effectScope } from 'vue'
import {
  shouldUseStalePostDetailOnError,
  useCachedPost,
  useCachedPostList,
} from '../useCachedPosts'
import { ApiError } from '@/api/client'
import { postCache } from '@/utils/cache'

vi.mock('@/utils/cache', () => ({
  postCache: {
    // List operations
    getList: vi.fn(),
    setList: vi.fn(),
    clearLists: vi.fn(),
    // Entity operations
    getPostEntity: vi.fn(),
    setPostEntity: vi.fn(() => Promise.resolve()),
    getPostEntities: vi.fn(),
    setPostEntities: vi.fn(),
    deletePostEntity: vi.fn(() => Promise.resolve()),
    // Maintenance operations
    cleanup: vi.fn(),
    clearAll: vi.fn(),
  },
}))

async function expectAbortError(promise: Promise<unknown>) {
  await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
}

describe('useCachedPosts', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(postCache.deletePostEntity).mockResolvedValue(undefined)
  })

  describe('useCachedPostList', () => {
    it('should return cached data immediately when revalidate is false', async () => {
      const mockData = [{ id: '1', title: 'Test' }]
      const mockFetch = vi.fn()

      vi.mocked(postCache.getList).mockResolvedValue({
        data: mockData,
        total: 1,
        fromCache: true,
      })

      const { load } = useCachedPostList(mockFetch, { revalidate: false })
      const result = await load({ limit: 20, cursor: null })

      expect(result.fromCache).toBe(true)
      expect(result.data).toEqual(mockData)
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('should fetch from network when no cache exists', async () => {
      const mockData = [{ id: '1', title: 'Test' }]
      const mockFetch = vi.fn().mockResolvedValue({ data: mockData, total: 1 })

      vi.mocked(postCache.getList).mockResolvedValue(undefined)

      const { load, state } = useCachedPostList(mockFetch)

      expect(state.value.loading).toBe(false)
      const result = await load({ limit: 20, cursor: null })

      expect(result.fromCache).toBe(false)
      expect(mockFetch).toHaveBeenCalledWith({ limit: 20, cursor: null })
      expect(postCache.setList).toHaveBeenCalled()
    })

    it.each([false, true])(
      'keeps successful network results when cache writing fails (cached: %s)',
      async (hasCachedData) => {
        const cachedData = [{ id: 'cached', title: 'Cached' }]
        const freshData = [{ id: 'fresh', title: 'Fresh' }]
        const mockFetch = vi.fn().mockResolvedValue({ data: freshData, total: 1 })
        vi.mocked(postCache.getList).mockResolvedValue(
          hasCachedData ? { data: cachedData, total: 1, fromCache: true } : undefined
        )
        vi.mocked(postCache.setList).mockRejectedValue(new Error('Cache write failed'))
        const { load, data, total, state } = useCachedPostList(mockFetch)

        await expect(load()).resolves.toMatchObject({ data: freshData, total: 1, fromCache: false })
        expect(data.value).toEqual(freshData)
        expect(total.value).toBe(1)
        expect(state.value).toMatchObject({ loading: false, revalidating: false, error: null })
        expect(state.value.source).toBe('network')
      }
    )

    it('should revalidate cached data in background when revalidate is true', async () => {
      const cachedData = [{ id: '1', title: 'Cached' }]
      const freshData = [
        { id: '1', title: 'Fresh' },
        { id: '2', title: 'New' },
      ]
      const mockFetch = vi.fn().mockResolvedValue({ data: freshData, total: 2 })

      vi.mocked(postCache.getList).mockResolvedValue({
        data: cachedData,
        total: 1,
        fromCache: true,
      })

      const { load, data, total } = useCachedPostList(mockFetch, { revalidate: true })
      const result = await load({ limit: 20, cursor: null })

      // Should return fresh data after revalidation
      expect(result.fromCache).toBe(false)
      expect(result.data).toEqual(freshData)
      expect(data.value).toEqual(freshData)
      expect(total.value).toBe(2)
      expect(mockFetch).toHaveBeenCalledWith({ limit: 20, cursor: null })
      expect(postCache.setList).toHaveBeenCalled()
    })

    it('should preserve cursor pagination meta for cached list responses', async () => {
      const mockData = [{ id: '1', title: 'Cursor Page' }]
      const mockFetch = vi.fn().mockResolvedValue({
        data: mockData,
        meta: {
          next_cursor: 'cursor-1',
          has_more: true,
        },
      })

      vi.mocked(postCache.getList).mockResolvedValue(undefined)

      const { load } = useCachedPostList(mockFetch, { revalidate: false })
      const result = await load({ cursor: null, limit: 12 })

      expect(result.meta).toEqual({
        next_cursor: 'cursor-1',
        has_more: true,
      })
      expect(postCache.setList).toHaveBeenCalledWith(
        { cursor: null, limit: 12 },
        mockData,
        0,
        undefined,
        {
          next_cursor: 'cursor-1',
          has_more: true,
        }
      )
    })

    it('should handle non-Error exceptions gracefully', async () => {
      const mockFetch = vi.fn().mockRejectedValue('String error')

      vi.mocked(postCache.getList).mockResolvedValue(undefined)

      const { load, state } = useCachedPostList(mockFetch)

      await expect(load()).rejects.toBe('String error')
      expect(state.value.error).toBeInstanceOf(Error)
      expect(state.value.error?.message).toBe('String error')
    })

    it('should fall back to cached data when network fails but cache exists', async () => {
      const cachedData = [{ id: '1', title: 'Cached' }]
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'))

      vi.mocked(postCache.getList).mockResolvedValue({
        data: cachedData,
        total: 1,
        fromCache: true,
      })

      const { load, state } = useCachedPostList(mockFetch)

      await expect(load()).resolves.toMatchObject({
        data: cachedData,
        total: 1,
        fromCache: true,
      })
      expect(state.value.error).toBeNull()
      expect(state.value.source).toBe('cache')
    })

    it('should call clearCache correctly', () => {
      const mockFetch = vi.fn()
      const { clearCache } = useCachedPostList(mockFetch)

      clearCache()

      expect(postCache.clearLists).toHaveBeenCalled()
    })

    it('keeps the current list loading when a superseded cache write completes', async () => {
      const firstResult = {
        data: [{ id: 'first' }],
        total: 10,
        meta: { next_cursor: 'first-cursor', has_more: true },
      }
      const secondResult = {
        data: [{ id: 'second' }],
        total: 20,
        meta: { next_cursor: 'second-cursor', has_more: true },
      }
      const cacheWrite = Promise.withResolvers<void>()
      const secondResponse = Promise.withResolvers<typeof secondResult>()
      vi.mocked(postCache.getList).mockResolvedValue(undefined)
      vi.mocked(postCache.setList).mockReturnValueOnce(cacheWrite.promise)
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(firstResult)
        .mockReturnValueOnce(secondResponse.promise)
      const onUpdate = vi.fn()
      const onStale = vi.fn()
      const { load, data, total, state } = useCachedPostList(fetch, { onUpdate, onStale })

      const first = expectAbortError(load({ cursor: 'first' }))
      await flushPromises()
      expect(postCache.setList).toHaveBeenCalledTimes(1)

      const second = load({ cursor: 'second' })
      await flushPromises()
      const pendingState = { ...state.value }
      expect(pendingState.loading).toBe(true)
      cacheWrite.resolve()
      await first

      expect(state.value).toEqual(pendingState)
      expect(data.value).toEqual(firstResult.data)
      expect(total.value).toBe(firstResult.total)
      expect(onUpdate).not.toHaveBeenCalled()
      expect(onStale).not.toHaveBeenCalled()

      secondResponse.resolve(secondResult)
      await expect(second).resolves.toEqual({ ...secondResult, fromCache: false })
      expect(data.value).toEqual(secondResult.data)
      expect(total.value).toBe(secondResult.total)
      expect(state.value).toMatchObject({ loading: false, revalidating: false, error: null })
      expect(onUpdate).toHaveBeenCalledTimes(1)
    })

    it('does not restore stale list data or clear loading when an older request fails', async () => {
      const cached = { data: [{ id: 'cached' }], total: 5, fromCache: true }
      const firstResponse = Promise.withResolvers<{ data: { id: string }[]; total: number }>()
      const secondResponse = Promise.withResolvers<{ data: { id: string }[]; total: number }>()
      vi.mocked(postCache.getList).mockResolvedValueOnce(cached).mockResolvedValueOnce(undefined)
      const fetch = vi
        .fn()
        .mockReturnValueOnce(firstResponse.promise)
        .mockReturnValueOnce(secondResponse.promise)
      const onUpdate = vi.fn()
      const onStale = vi.fn()
      const { load, data, total, state } = useCachedPostList(fetch, { onUpdate, onStale })

      const first = expectAbortError(load({ cursor: 'first' }))
      await flushPromises()
      const second = load({ cursor: 'second' })
      await flushPromises()
      const pendingState = { ...state.value }
      expect(pendingState.loading).toBe(true)
      expect(pendingState.revalidating).toBe(false)

      firstResponse.reject(new Error('Older request failed'))
      await first
      expect(state.value).toEqual(pendingState)
      expect(data.value).toEqual(cached.data)
      expect(total.value).toBe(cached.total)
      expect(onStale).not.toHaveBeenCalled()
      expect(onUpdate).not.toHaveBeenCalled()

      const result = { data: [{ id: 'second' }], total: 8 }
      secondResponse.resolve(result)
      await expect(second).resolves.toEqual({ ...result, fromCache: false })
      expect(data.value).toEqual(result.data)
      expect(total.value).toBe(result.total)
    })

    it('returns request-local list data and metadata when onUpdate starts another load', async () => {
      const firstResult = {
        data: [{ id: 'first' }],
        total: 10,
        meta: { next_cursor: 'first-cursor' },
      }
      const secondResult = {
        data: [{ id: 'second' }],
        meta: { next_cursor: 'second-cursor' },
      }
      const secondResponse = Promise.withResolvers<typeof secondResult>()
      vi.mocked(postCache.getList).mockResolvedValue(undefined)
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(firstResult)
        .mockReturnValueOnce(secondResponse.promise)
      let secondLoad: Promise<unknown> | undefined
      const onUpdate = vi.fn(() => {
        if (onUpdate.mock.calls.length === 1) secondLoad = model.load({ cursor: 'second' })
      })
      const model = useCachedPostList(fetch, { onUpdate })

      await expect(model.load({ cursor: 'first' })).resolves.toEqual({
        ...firstResult,
        fromCache: false,
      })
      await flushPromises()
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(model.state.value.loading).toBe(true)

      secondResponse.resolve(secondResult)
      await expect(secondLoad).resolves.toEqual({
        ...secondResult,
        total: undefined,
        fromCache: false,
      })
      expect(model.data.value).toEqual(secondResult.data)
      expect(model.state.value.loading).toBe(false)
    })
  })

  describe('useCachedPost', () => {
    it('should return cached post when revalidate is false', async () => {
      const mockPost = { id: '1', title: 'Test Post' }
      const mockFetch = vi.fn()

      vi.mocked(postCache.getPostEntity).mockResolvedValue(mockPost)

      const { load } = useCachedPost(mockFetch, { revalidate: false })
      const result = await load('1')

      expect(result.fromCache).toBe(true)
      expect(result.data).toEqual(mockPost)
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('should fetch from network when no cache exists', async () => {
      const mockPost = { id: '1', title: 'Test Post' }
      const mockFetch = vi.fn().mockResolvedValue(mockPost)

      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)

      const { load, state } = useCachedPost(mockFetch)
      const result = await load('1')

      expect(result.fromCache).toBe(false)
      expect(result.data).toEqual(mockPost)
      expect(mockFetch).toHaveBeenCalledWith('1')
      expect(postCache.setPostEntity).toHaveBeenCalledWith('1', mockPost)
      expect(state.value.source).toBe('network')
    })

    it('should revalidate cached post in background when revalidate is true', async () => {
      const cachedPost = { id: '1', title: 'Cached Post' }
      const freshPost = { id: '1', title: 'Fresh Post' }
      const mockFetch = vi.fn().mockResolvedValue(freshPost)

      vi.mocked(postCache.getPostEntity).mockResolvedValue(cachedPost)

      const { load, data } = useCachedPost(mockFetch, { revalidate: true })
      const result = await load('1')

      // Should return fresh data after revalidation
      expect(result.fromCache).toBe(false)
      expect(result.data).toEqual(freshPost)
      expect(data.value).toEqual(freshPost)
      expect(mockFetch).toHaveBeenCalledWith('1')
      expect(postCache.setPostEntity).toHaveBeenCalledWith('1', freshPost)
    })

    it('should handle network errors gracefully when no cache exists', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'))

      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)

      const { load, state } = useCachedPost(mockFetch)

      await expect(load('1')).rejects.toThrow('Network error')
      expect(state.value.error).toBeInstanceOf(Error)
      expect(state.value.error?.message).toBe('Network error')
    })

    it('should fall back to cached post when network fails but cache exists', async () => {
      const cachedPost = { id: '1', title: 'Cached Post' }
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'))

      vi.mocked(postCache.getPostEntity).mockResolvedValue(cachedPost)

      const { load, state } = useCachedPost(mockFetch)

      await expect(load('1')).resolves.toMatchObject({
        data: cachedPost,
        fromCache: true,
      })
      expect(state.value.error).toBeNull()
      expect(state.value.source).toBe('cache')
    })

    it('should not fall back to cached post when 404 is returned', async () => {
      const cachedPost = { id: '1', title: 'Cached Post' }
      const notFoundError = new ApiError('Post not found', 404, 'NOT_FOUND')
      const mockFetch = vi.fn().mockRejectedValue(notFoundError)
      vi.mocked(postCache.deletePostEntity).mockRejectedValueOnce(new Error('Cache unavailable'))

      vi.mocked(postCache.getPostEntity).mockResolvedValue(cachedPost)

      const { load, state } = useCachedPost(mockFetch, {
        shouldUseStaleOnError: shouldUseStalePostDetailOnError,
      })

      await expect(load('1')).rejects.toBe(notFoundError)
      expect(postCache.deletePostEntity).toHaveBeenCalledExactlyOnceWith('1')
      expect(state.value.error).toBeInstanceOf(ApiError)
      expect(state.value.source).toBe('cache')
      expect(postCache.deletePostEntity).toHaveBeenCalledExactlyOnceWith('1')
    })

    it.each([undefined, {}])('rejects cached 404s with default options (%j)', async (options) => {
      const missing = new ApiError('Missing', 404, 'NOT_FOUND')
      vi.mocked(postCache.getPostEntity).mockResolvedValue({ id: '1' })
      const model = useCachedPost(vi.fn().mockRejectedValue(missing), options)

      await expect(model.load('1')).rejects.toBe(missing)
      expect(model.state.value.error).toBe(missing)
      expect(postCache.deletePostEntity).toHaveBeenCalledExactlyOnceWith('1')
    })

    it.each(['superseded', 'cancelled', 'disposed'] as const)(
      'does not invalidate a post after a %s request returns a late 404',
      async (lifetime) => {
        const response = Promise.withResolvers<{ id: string }>()
        vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)
        const fetcher = vi.fn().mockReturnValueOnce(response.promise)
        const controller = new AbortController()
        const onUpdate = vi.fn()
        const onStale = vi.fn()
        const scope = effectScope()
        const model = scope.run(() => useCachedPost(fetcher, { onUpdate, onStale }))
        if (!model) throw new Error('Expected a cached post instance')

        try {
          const cancelled = expectAbortError(model.load('1', { signal: controller.signal }))
          await flushPromises()
          expect(fetcher).toHaveBeenCalledOnce()
          if (lifetime === 'cancelled') controller.abort()
          else if (lifetime === 'disposed') scope.stop()
          else {
            fetcher.mockResolvedValueOnce({ id: '1', title: 'Fresh' })
            await model.load('1')
          }
          const currentData = model.data.value
          response.reject(new ApiError('Missing', 404, 'NOT_FOUND'))
          await cancelled

          expect(model.data.value).toEqual(currentData)
          expect(postCache.deletePostEntity).not.toHaveBeenCalled()
          expect(onStale).not.toHaveBeenCalled()
          expect(onUpdate).toHaveBeenCalledTimes(lifetime === 'superseded' ? 1 : 0)
        } finally {
          scope.stop()
        }
      }
    )

    it('retains cached details on a temporary 503 without invalidating them', async () => {
      const cached = { id: '1', title: 'Saved' }
      vi.mocked(postCache.getPostEntity).mockResolvedValue(cached)
      const onStale = vi.fn()
      const model = useCachedPost(
        vi.fn().mockRejectedValue(new ApiError('Unavailable', 503, 'UNAVAILABLE')),
        { onStale }
      )

      await expect(model.load('1')).resolves.toMatchObject({ data: cached, fromCache: true })
      expect(postCache.deletePostEntity).not.toHaveBeenCalled()
      expect(onStale).toHaveBeenCalledOnce()
    })

    it('should invalidate post cache', async () => {
      const mockFetch = vi.fn()
      const { invalidate } = useCachedPost(mockFetch)

      await invalidate('1')

      expect(postCache.deletePostEntity).toHaveBeenCalledWith('1')
    })

    it('does not let invalidated in-flight requests restore the post cache', async () => {
      const response = Promise.withResolvers<{ id: string }>()
      const mockFetch = vi.fn().mockReturnValue(response.promise)
      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)

      const first = useCachedPost(mockFetch)
      const second = useCachedPost(mockFetch)
      const firstLoad = expectAbortError(first.load('1'))
      const secondLoad = expectAbortError(second.load('1'))
      await flushPromises()

      await first.invalidate('1')
      response.resolve({ id: 'stale' })
      await Promise.all([firstLoad, secondLoad])

      expect(postCache.setPostEntity).not.toHaveBeenCalled()
      expect(first.data.value).toBeNull()
      expect(second.data.value).toBeNull()
      expect(first.state.value.loading).toBe(false)
      expect(second.state.value.loading).toBe(false)
    })

    it('does not clear a newer request state when invalidating an older post', async () => {
      const firstResponse = Promise.withResolvers<{ id: string }>()
      const secondResponse = Promise.withResolvers<{ id: string }>()
      const mockFetch = vi
        .fn()
        .mockReturnValueOnce(firstResponse.promise)
        .mockReturnValueOnce(secondResponse.promise)
      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)
      const { load, invalidate, data, state } = useCachedPost(mockFetch)

      const firstLoad = expectAbortError(load('first'))
      await flushPromises()
      const secondLoad = load('second')
      await flushPromises()

      await invalidate('first')

      expect(state.value.loading).toBe(true)
      firstResponse.resolve({ id: 'first' })
      await firstLoad
      expect(state.value.loading).toBe(true)

      secondResponse.resolve({ id: 'second' })
      await expect(secondLoad).resolves.toMatchObject({ data: { id: 'second' } })
      expect(data.value).toEqual({ id: 'second' })
      expect(state.value.loading).toBe(false)
      expect(postCache.setPostEntity).toHaveBeenCalledExactlyOnceWith('second', { id: 'second' })
    })

    it('keeps the newer post when an older network response arrives last', async () => {
      const firstResponse = Promise.withResolvers<{ id: string }>()
      const firstPost = { id: 'first' }
      const secondPost = { id: 'second' }
      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)
      const fetch = vi
        .fn()
        .mockReturnValueOnce(firstResponse.promise)
        .mockResolvedValueOnce(secondPost)
      const onUpdate = vi.fn()
      const onStale = vi.fn()
      const { load, data, state } = useCachedPost(fetch, { onUpdate, onStale })

      const first = expectAbortError(load('first'))
      await flushPromises()
      await expect(load('second')).resolves.toMatchObject({ data: secondPost, fromCache: false })
      const completedState = { ...state.value }
      firstResponse.resolve(firstPost)
      await first

      expect(data.value).toEqual(secondPost)
      expect(state.value).toEqual(completedState)
      expect(postCache.setPostEntity).toHaveBeenCalledExactlyOnceWith('second', secondPost)
      expect(onUpdate).toHaveBeenCalledTimes(1)
      expect(onStale).not.toHaveBeenCalled()
    })

    it('does not fetch an older post after its delayed cache read completes', async () => {
      const firstCacheRead = Promise.withResolvers<unknown>()
      const secondPost = { id: 'second' }
      vi.mocked(postCache.getPostEntity)
        .mockReturnValueOnce(firstCacheRead.promise)
        .mockResolvedValueOnce(undefined)
      const fetch = vi.fn().mockResolvedValue(secondPost)
      const onUpdate = vi.fn()
      const { load, data, state } = useCachedPost(fetch, { onUpdate })

      const first = expectAbortError(load('first'))
      await expect(load('second')).resolves.toMatchObject({ data: secondPost })
      const completedState = { ...state.value }
      firstCacheRead.resolve({ id: 'first-cached' })
      await first

      expect(fetch).toHaveBeenCalledExactlyOnceWith('second')
      expect(data.value).toEqual(secondPost)
      expect(state.value).toEqual(completedState)
      expect(onUpdate).toHaveBeenCalledTimes(1)
    })

    it('ignores a cache read that finishes after the request is aborted', async () => {
      const cacheRead = Promise.withResolvers<unknown>()
      vi.mocked(postCache.getPostEntity).mockReturnValue(cacheRead.promise)
      const fetch = vi.fn()
      const onUpdate = vi.fn()
      const onStale = vi.fn()
      const controller = new AbortController()
      const { load, data, state } = useCachedPost(fetch, { onUpdate, onStale })

      const cancelled = expectAbortError(load('first', { signal: controller.signal }))
      controller.abort()
      cacheRead.resolve({ id: 'cached' })
      await cancelled

      expect(data.value).toBeNull()
      expect(state.value).toEqual({
        loading: false,
        revalidating: false,
        error: null,
        source: null,
      })
      expect(fetch).not.toHaveBeenCalled()
      expect(onUpdate).not.toHaveBeenCalled()
      expect(onStale).not.toHaveBeenCalled()
    })

    it('does not supersede an active load when a new load is already aborted', async () => {
      const response = Promise.withResolvers<{ id: string }>()
      const post = { id: 'active' }
      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)
      const fetch = vi.fn().mockReturnValue(response.promise)
      const { load, data, state } = useCachedPost(fetch)

      const activeLoad = load('active')
      await flushPromises()
      const activeState = { ...state.value }
      const controller = new AbortController()
      controller.abort()

      await expectAbortError(load('cancelled', { signal: controller.signal }))
      expect(state.value).toEqual(activeState)

      response.resolve(post)
      await expect(activeLoad).resolves.toMatchObject({ data: post, fromCache: false })
      expect(data.value).toEqual(post)
      expect(state.value).toMatchObject({ loading: false, revalidating: false, error: null })
      expect(fetch).toHaveBeenCalledExactlyOnceWith('active')
    })

    it.each(['resolve', 'reject'] as const)(
      'does not use a cancelled revalidation that later %ss',
      async (outcome) => {
        const cached = { id: 'cached' }
        const response = Promise.withResolvers<{ id: string }>()
        vi.mocked(postCache.getPostEntity).mockResolvedValue(cached)
        const fetch = vi.fn().mockReturnValue(response.promise)
        const onUpdate = vi.fn()
        const onStale = vi.fn()
        const controller = new AbortController()
        const { load, data, state } = useCachedPost(fetch, { onUpdate, onStale })

        const cancelled = expectAbortError(load('first', { signal: controller.signal }))
        await flushPromises()
        expect(state.value.revalidating).toBe(true)
        controller.abort()
        if (outcome === 'resolve') response.resolve({ id: 'fresh' })
        else response.reject(new Error('Request aborted'))
        await cancelled

        expect(data.value).toEqual(cached)
        expect(state.value).toEqual({
          loading: false,
          revalidating: false,
          error: null,
          source: 'cache',
        })
        expect(postCache.setPostEntity).not.toHaveBeenCalled()
        expect(onUpdate).not.toHaveBeenCalled()
        expect(onStale).not.toHaveBeenCalled()
      }
    )

    it('does not update a post or invoke callbacks after its effect scope stops', async () => {
      const response = Promise.withResolvers<{ id: string }>()
      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)
      const fetch = vi.fn().mockReturnValue(response.promise)
      const onUpdate = vi.fn()
      const onStale = vi.fn()
      const scope = effectScope()
      const model = scope.run(() => useCachedPost(fetch, { onUpdate, onStale }))
      if (!model) throw new Error('Expected a cached post instance')

      try {
        const cancelled = expectAbortError(model.load('first'))
        await flushPromises()
        expect(model.state.value.loading).toBe(true)
        scope.stop()
        const stoppedState = { ...model.state.value }
        expect(stoppedState).toMatchObject({ loading: false, revalidating: false })
        response.resolve({ id: 'fresh' })
        await cancelled

        expect(model.data.value).toBeNull()
        expect(model.state.value).toEqual(stoppedState)
        expect(postCache.setPostEntity).not.toHaveBeenCalled()
        expect(onUpdate).not.toHaveBeenCalled()
        expect(onStale).not.toHaveBeenCalled()
        await expect(model.load('second')).rejects.toMatchObject({ name: 'AbortError' })
        expect(fetch).toHaveBeenCalledTimes(1)
      } finally {
        scope.stop()
      }
    })

    it('clears revalidation status when its effect scope stops', async () => {
      const cachedPost = { id: 'cached' }
      const response = Promise.withResolvers<{ id: string }>()
      vi.mocked(postCache.getPostEntity).mockResolvedValue(cachedPost)
      const fetch = vi.fn().mockReturnValue(response.promise)
      const onUpdate = vi.fn()
      const onStale = vi.fn()
      const scope = effectScope()
      const model = scope.run(() => useCachedPost(fetch, { onUpdate, onStale }))
      if (!model) throw new Error('Expected a cached post instance')

      try {
        const cancelled = expectAbortError(model.load('first'))
        await flushPromises()
        expect(model.state.value.revalidating).toBe(true)

        scope.stop()
        const stoppedState = { ...model.state.value }
        expect(stoppedState).toMatchObject({ loading: false, revalidating: false })
        response.resolve({ id: 'fresh' })
        await cancelled

        expect(model.data.value).toEqual(cachedPost)
        expect(model.state.value).toEqual(stoppedState)
        expect(postCache.setPostEntity).not.toHaveBeenCalled()
        expect(onUpdate).not.toHaveBeenCalled()
        expect(onStale).not.toHaveBeenCalled()
      } finally {
        scope.stop()
      }
    })
  })
})
