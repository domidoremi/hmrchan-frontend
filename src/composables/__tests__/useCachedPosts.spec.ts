import { describe, it, expect, vi, beforeEach } from 'vitest'
import { effectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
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

      const previous = expectAbortError(load({ page: 1 }))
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

      await expect(load('1')).resolves.toMatchObject({ data: { id: '1' }, fromCache: false })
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

      const previous = expectAbortError(load('older'))
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledOnce())
      await load('current')
      older.resolve({ id: 'older' })
      await previous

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

      const previous = expectAbortError(load('older', undefined, onCached))
      await load('current', undefined, onCached)
      older.resolve({ id: 'older' })
      await previous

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

      await expectAbortError(pending)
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

      expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }))
      expect(state.value.loading).toBe(true)
      expect(state.value.error).toBeNull()
      current.resolve({ id: 'current' })
      await pending
      expect(state.value.loading).toBe(false)
    })

    it('keeps the newer response when another load completes during a cache write', async () => {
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

      const previous = expectAbortError(load('older'))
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
      const pending = expectAbortError(cached.load('older'))
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledOnce())

      scope.stop()
      response.resolve({ id: 'older' })
      await pending

      expect(cached.data.value).toBeNull()
      expect(onUpdate).not.toHaveBeenCalled()
      expect(postCache.setPostEntity).not.toHaveBeenCalled()
    })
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
    expect(data.value).toEqual([])
    expect(total.value).toBe(0)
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
      total: firstResult.total,
      fromCache: false,
    })
    expect(model.data.value).toEqual(secondResult.data)
    expect(model.state.value.loading).toBe(false)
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
