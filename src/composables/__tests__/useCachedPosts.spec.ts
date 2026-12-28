import { describe, it, expect, vi, beforeEach } from 'vitest'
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
    setPostEntity: vi.fn(),
    getPostEntities: vi.fn(),
    setPostEntities: vi.fn(),
    deletePostEntity: vi.fn().mockResolvedValue(undefined),
    // Maintenance operations
    cleanup: vi.fn(),
    clearAll: vi.fn(),
  },
}))

describe('useCachedPosts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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

    it('waits for persistent list clearing before loading again', async () => {
      const clearing = Promise.withResolvers<void>()
      vi.mocked(postCache.clearLists).mockReturnValueOnce(clearing.promise)
      const mockFetch = vi.fn().mockResolvedValue({ data: [{ id: 'fresh' }], total: 1 })
      const { clearCache, load } = useCachedPostList(mockFetch, { revalidate: false })
      let finished = false
      const pending = Promise.resolve(clearCache()).then(() => {
        finished = true
      })
      await Promise.resolve()
      expect(finished).toBe(false)

      vi.mocked(postCache.getList).mockResolvedValue(undefined)
      clearing.resolve()
      await pending
      await expect(load()).resolves.toMatchObject({ fromCache: false, data: [{ id: 'fresh' }] })
      expect(mockFetch).toHaveBeenCalledOnce()
    })
    it('keeps the current list and total when an older request resolves last', async () => {
      const older = Promise.withResolvers<{ data: { id: string }[]; total: number }>()
      const current = { data: [{ id: 'current' }], total: 12 }
      const mockFetch = vi.fn().mockReturnValueOnce(older.promise).mockResolvedValueOnce(current)
      vi.mocked(postCache.getList).mockResolvedValue(undefined)
      const onUpdate = vi.fn()
      const { load, data, total } = useCachedPostList(mockFetch, { onUpdate })

      const previous = load({ page: 1 })
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledOnce())
      await load({ page: 2 })
      older.resolve({ data: [{ id: 'older' }], total: 3 })
      await previous

      expect(data.value).toEqual(current.data)
      expect(total.value).toBe(12)
      expect(onUpdate).toHaveBeenCalledOnce()
      expect(postCache.setList).toHaveBeenCalledOnce()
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

    it('delivers the first cached read before starting the refresh', async () => {
      const cachedPost = { id: '1', title: 'Cached Post' }
      const freshPost = { id: '1', title: 'Fresh Post' }
      const mockFetch = vi.fn().mockResolvedValue(freshPost)
      const onCached = vi.fn()

      vi.mocked(postCache.getPostEntity).mockResolvedValue(cachedPost)

      const { load, data } = useCachedPost(mockFetch, { revalidate: true })
      const result = await load('1', undefined, onCached)

      expect(postCache.getPostEntity).toHaveBeenCalledExactlyOnceWith('1')
      expect(onCached).toHaveBeenCalledExactlyOnceWith(cachedPost)
      expect(onCached).toHaveBeenCalledBefore(mockFetch)
      expect(result.fromCache).toBe(false)
      expect(result.data).toEqual(freshPost)
      expect(data.value).toEqual(freshPost)
      expect(mockFetch).toHaveBeenCalledWith('1')
      expect(postCache.setPostEntity).toHaveBeenCalledWith('1', freshPost)
    })

    it('does not treat a cache presentation failure as an offline fallback', async () => {
      vi.mocked(postCache.getPostEntity).mockResolvedValueOnce({ id: '1' })
      const fetchPost = vi.fn()
      const { load } = useCachedPost(fetchPost)
      const failure = new Error('Could not present post')
      const pending = load('1', undefined, () => {
        throw failure
      })

      await expect(pending).rejects.toBe(failure)
      expect(fetchPost).not.toHaveBeenCalled()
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
      const onCached = vi.fn()

      vi.mocked(postCache.getPostEntity).mockResolvedValue(cachedPost)

      const { load, state } = useCachedPost(mockFetch)

      await expect(load('1', undefined, onCached)).resolves.toMatchObject({
        data: cachedPost,
        fromCache: true,
      })
      expect(postCache.getPostEntity).toHaveBeenCalledOnce()
      expect(onCached).toHaveBeenCalledExactlyOnceWith(cachedPost)
      expect(state.value.error).toBeNull()
      expect(state.value.source).toBe('cache')
    })

    it('should not fall back to cached post when 404 is returned', async () => {
      const cachedPost = { id: '1', title: 'Cached Post' }
      const notFoundError = new ApiError('Post not found', 404, 'NOT_FOUND')
      const mockFetch = vi.fn().mockRejectedValue(notFoundError)

      vi.mocked(postCache.getPostEntity).mockResolvedValue(cachedPost)

      const { load, state } = useCachedPost(mockFetch, {
        shouldUseStaleOnError: shouldUseStalePostDetailOnError,
      })

      await expect(load('1')).rejects.toBe(notFoundError)
      expect(state.value.error).toBeInstanceOf(ApiError)
      expect(state.value.source).toBe('cache')
      expect(postCache.deletePostEntity).toHaveBeenCalledExactlyOnceWith('1')
    })

    it.each(['superseded', 'cancelled', 'disposed'])(
      'does not invalidate a cached post for a %s request that later returns 404',
      async (lifetime) => {
        const response = Promise.withResolvers<{ id: string }>()
        const fetchPost = vi.fn().mockReturnValueOnce(response.promise)
        const scope = effectScope()
        const { load } = scope.run(() =>
          useCachedPost(fetchPost, {
            shouldUseStaleOnError: shouldUseStalePostDetailOnError,
          })
        )!
        vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)
        const controller = new AbortController()
        const pending = load('1', { signal: controller.signal })
        const rejected = vi.fn()
        const observed = pending.catch(rejected)
        await vi.waitFor(() => expect(fetchPost).toHaveBeenCalledOnce())

        if (lifetime === 'cancelled') controller.abort()
        else if (lifetime === 'disposed') scope.stop()
        else {
          fetchPost.mockResolvedValueOnce({ id: '1' })
          await load('1')
        }
        response.reject(new ApiError('Post not found', 404, 'NOT_FOUND'))
        await observed

        expect(rejected).toHaveBeenCalledWith(expect.any(Error))
        expect(postCache.deletePostEntity).not.toHaveBeenCalled()
        scope.stop()
      }
    )

    it.each([undefined, {}])(
      'does not restore a missing post with default options (%j)',
      async (options) => {
        const missing = new ApiError('Post not found', 404, 'NOT_FOUND')
        vi.mocked(postCache.getPostEntity).mockResolvedValue({ id: '1' })
        const { load } = useCachedPost(vi.fn().mockRejectedValue(missing), options)

        await expect(load('1')).rejects.toBe(missing)
        expect(postCache.deletePostEntity).toHaveBeenCalledExactlyOnceWith('1')
      }
    )

    it('keeps the original 404 if cache invalidation fails', async () => {
      const missing = new ApiError('Post not found', 404, 'NOT_FOUND')
      vi.mocked(postCache.getPostEntity).mockResolvedValue({ id: '1' })
      vi.mocked(postCache.deletePostEntity).mockRejectedValueOnce(new Error('Storage failed'))
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const { load } = useCachedPost(vi.fn().mockRejectedValue(missing), {
        shouldUseStaleOnError: shouldUseStalePostDetailOnError,
      })

      try {
        await expect(load('1')).rejects.toBe(missing)
        expect(warning).toHaveBeenCalledOnce()
      } finally {
        warning.mockRestore()
      }
    })

    it('does not invalidate a fetched post when its cache write fails with 404', async () => {
      const storageError = new ApiError('Cache write failed', 404, 'STORAGE_ERROR')
      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)
      vi.mocked(postCache.setPostEntity).mockRejectedValueOnce(storageError)
      const { load } = useCachedPost(async () => ({ id: '1' }))

      await expect(load('1')).rejects.toBe(storageError)
      expect(postCache.deletePostEntity).not.toHaveBeenCalled()
    })

    it('should invalidate post cache', async () => {
      const mockFetch = vi.fn()
      const { invalidate } = useCachedPost(mockFetch)

      await invalidate('1')

      expect(postCache.deletePostEntity).toHaveBeenCalledWith('1')
    })

    it('does not publish an older post after the current post has loaded', async () => {
      const older = Promise.withResolvers<{ id: string }>()
      const current = { id: 'current' }
      const mockFetch = vi.fn().mockReturnValueOnce(older.promise).mockResolvedValueOnce(current)
      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)
      const onUpdate = vi.fn()
      const { load, data } = useCachedPost(mockFetch, { onUpdate })

      const previous = load('older')
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledOnce())
      await load('current')
      older.resolve({ id: 'older' })
      await expect(previous).resolves.toMatchObject({ data: { id: 'older' } })

      expect(data.value).toEqual(current)
      expect(onUpdate).toHaveBeenCalledOnce()
      expect(postCache.setPostEntity).toHaveBeenCalledExactlyOnceWith('current', current)
    })

    it('does not replace the current post with a late cache read', async () => {
      const older = Promise.withResolvers<unknown>()
      const onCached = vi.fn()
      vi.mocked(postCache.getPostEntity)
        .mockReturnValueOnce(older.promise)
        .mockResolvedValueOnce({ id: 'current' })
      const { load, data } = useCachedPost(vi.fn(), { revalidate: false })

      const previous = load('older', undefined, onCached)
      await load('current', undefined, onCached)
      older.resolve({ id: 'older' })
      await expect(previous).resolves.toMatchObject({ data: { id: 'older' }, fromCache: true })

      expect(data.value).toEqual({ id: 'current' })
      expect(onCached).toHaveBeenCalledExactlyOnceWith({ id: 'current' })
    })

    it('does not deliver a cached post or refresh when cancelled during the read', async () => {
      const cached = Promise.withResolvers<unknown>()
      vi.mocked(postCache.getPostEntity).mockReturnValueOnce(cached.promise)
      const mockFetch = vi.fn()
      const onCached = vi.fn()
      const { load } = useCachedPost(mockFetch)
      const controller = new AbortController()

      const pending = load('older', { signal: controller.signal }, onCached)
      controller.abort()
      cached.resolve({ id: 'older' })

      await expect(pending).rejects.toBe(controller.signal.reason)
      expect(onCached).not.toHaveBeenCalled()
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('preserves the current loading state when an older request fails', async () => {
      const older = Promise.withResolvers<{ id: string }>()
      const current = Promise.withResolvers<{ id: string }>()
      const mockFetch = vi
        .fn()
        .mockReturnValueOnce(older.promise)
        .mockReturnValueOnce(current.promise)
      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)
      const { load, state } = useCachedPost(mockFetch)

      const previous = load('older')
      const rejected = vi.fn()
      const observed = previous.catch(rejected)
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledOnce())
      const pending = load('current')
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
      older.reject(new Error('Old request failed'))
      await observed

      expect(rejected).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Old request failed' })
      )
      expect(state.value.loading).toBe(true)
      expect(state.value.error).toBeNull()
      current.resolve({ id: 'current' })
      await pending
      expect(state.value.loading).toBe(false)
    })

    it('returns its own response when another load completes during a cache write', async () => {
      const older = Promise.withResolvers<{ id: string }>()
      const cacheWrite = Promise.withResolvers<void>()
      const mockFetch = vi
        .fn()
        .mockReturnValueOnce(older.promise)
        .mockResolvedValueOnce({ id: 'current' })
      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)
      vi.mocked(postCache.setPostEntity)
        .mockReturnValueOnce(cacheWrite.promise)
        .mockResolvedValue(undefined)
      const { load } = useCachedPost(mockFetch)

      const previous = load('older')
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledOnce())
      const pending = load('current')
      await vi.waitFor(() => expect(postCache.setPostEntity).toHaveBeenCalledOnce())
      older.resolve({ id: 'older' })
      await previous
      cacheWrite.resolve()

      await expect(pending).resolves.toMatchObject({ data: { id: 'current' } })
    })

    it('does not treat a cancelled revalidation as a stale-cache success', async () => {
      const response = Promise.withResolvers<{ id: string }>()
      const mockFetch = vi.fn().mockReturnValue(response.promise)
      vi.mocked(postCache.getPostEntity).mockResolvedValue({ id: 'cached' })
      const onStale = vi.fn()
      const controller = new AbortController()
      const { load, state } = useCachedPost(mockFetch, { onStale })
      const pending = load('cached', { signal: controller.signal })
      const rejected = vi.fn()
      const observed = pending.catch(rejected)
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledOnce())

      controller.abort()
      response.reject(controller.signal.reason)
      await observed

      expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }))
      expect(onStale).not.toHaveBeenCalled()
      expect(state.value.error).toBeNull()
      expect(state.value.revalidating).toBe(false)
    })

    it('does not publish a response after its scope is disposed', async () => {
      const response = Promise.withResolvers<{ id: string }>()
      const scope = effectScope()
      const mockFetch = vi.fn().mockReturnValue(response.promise)
      const onUpdate = vi.fn()
      vi.mocked(postCache.getPostEntity).mockResolvedValue(undefined)
      const cached = scope.run(() => useCachedPost(mockFetch, { onUpdate }))!
      const pending = cached.load('older')
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledOnce())

      scope.stop()
      response.resolve({ id: 'older' })
      await pending

      expect(cached.data.value).toBeNull()
      expect(onUpdate).not.toHaveBeenCalled()
      expect(postCache.setPostEntity).not.toHaveBeenCalled()
    })
  })
})
