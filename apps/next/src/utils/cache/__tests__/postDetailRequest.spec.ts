import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { fetchPostDetailWithCache } from '../postDetailRequest'

const postId = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'

describe('post detail request ownership', () => {
  it.each(['success', '404'] as const)(
    'does not change cache after an older UUID-case variant returns %s',
    async (outcome) => {
      const response = Promise.withResolvers<{ id: string }>()
      const saveOlder = vi.fn().mockResolvedValue(undefined)
      const invalidateOlder = vi.fn().mockResolvedValue(undefined)
      const older = fetchPostDetailWithCache(
        postId,
        () => response.promise,
        saveOlder,
        invalidateOlder,
        () => true
      )
      const observed = older.catch((error: unknown) => error)
      const fresh = { id: postId, title: 'Fresh' }
      const saveNewer = vi.fn().mockResolvedValue(undefined)

      await expect(
        fetchPostDetailWithCache(
          postId.toUpperCase(),
          async () => fresh,
          saveNewer,
          vi.fn().mockResolvedValue(undefined),
          () => true
        )
      ).resolves.toEqual(fresh)
      if (outcome === '404') response.reject(new ApiError('Missing', 404, 'NOT_FOUND'))
      else response.resolve({ id: postId })
      await observed

      expect(saveNewer).toHaveBeenCalledExactlyOnceWith(fresh)
      expect(saveOlder).not.toHaveBeenCalled()
      expect(invalidateOlder).not.toHaveBeenCalled()
    }
  )

  it.each(['other-post', 'POST-1'])(
    'keeps concurrent opaque ID %s independent',
    async (otherId) => {
      const response = Promise.withResolvers<{ id: string }>()
      const saveFirst = vi.fn().mockResolvedValue(undefined)
      const saveOther = vi.fn().mockResolvedValue(undefined)
      const first = fetchPostDetailWithCache(
        'post-1',
        () => response.promise,
        saveFirst,
        vi.fn().mockResolvedValue(undefined),
        () => true
      )

      await fetchPostDetailWithCache(
        otherId,
        async () => ({ id: otherId }),
        saveOther,
        vi.fn().mockResolvedValue(undefined),
        () => true
      )
      response.resolve({ id: 'post-1' })
      await first

      expect(saveFirst).toHaveBeenCalledExactlyOnceWith({ id: 'post-1' })
      expect(saveOther).toHaveBeenCalledExactlyOnceWith({ id: otherId })
    }
  )

  it('keeps the newer pending request current when the older request finishes first', async () => {
    const firstResponse = Promise.withResolvers<{ id: string }>()
    const secondResponse = Promise.withResolvers<{ id: string }>()
    const saveFirst = vi.fn().mockResolvedValue(undefined)
    const saveSecond = vi.fn().mockResolvedValue(undefined)
    const invalidate = vi.fn().mockResolvedValue(undefined)
    const first = fetchPostDetailWithCache(
      postId,
      () => firstResponse.promise,
      saveFirst,
      invalidate,
      () => true
    )
    const second = fetchPostDetailWithCache(
      postId,
      () => secondResponse.promise,
      saveSecond,
      invalidate,
      () => true
    )

    firstResponse.resolve({ id: postId })
    await first
    const fresh = { id: postId, title: 'Fresh' }
    secondResponse.resolve(fresh)
    await second

    expect(saveFirst).not.toHaveBeenCalled()
    expect(saveSecond).toHaveBeenCalledExactlyOnceWith(fresh)
  })

  it('preserves the original 404 when cache invalidation fails', async () => {
    const missing = new ApiError('Missing', 404, 'NOT_FOUND')
    const storageError = new Error('Storage failed')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const save = vi.fn().mockResolvedValue(undefined)

    try {
      await expect(
        fetchPostDetailWithCache(
          postId,
          async () => {
            throw missing
          },
          save,
          vi.fn().mockRejectedValue(storageError),
          () => true
        )
      ).rejects.toBe(missing)
      expect(warning).toHaveBeenCalledWith(expect.any(String), storageError)
      expect(save).not.toHaveBeenCalled()
    } finally {
      warning.mockRestore()
    }
  })

  it.each(['save', 'invalidate'] as const)(
    'does not clear newer request ownership after an older in-flight %s settles',
    async (mutation) => {
      const completion = Promise.withResolvers<void>()
      const saveOlder = vi.fn().mockReturnValue(completion.promise)
      const invalidateOlder = vi.fn().mockReturnValue(completion.promise)
      const missing = new ApiError('Missing', 404, 'NOT_FOUND')
      const older = fetchPostDetailWithCache(
        postId,
        async () => {
          if (mutation === 'invalidate') throw missing
          return { id: postId }
        },
        saveOlder,
        invalidateOlder,
        () => true
      )
      const observed = older.catch((error: unknown) => error)
      await Promise.resolve()
      expect(mutation === 'save' ? saveOlder : invalidateOlder).toHaveBeenCalledOnce()
      const response = Promise.withResolvers<{ id: string }>()
      const saveNewer = vi.fn().mockResolvedValue(undefined)
      const newer = fetchPostDetailWithCache(
        postId,
        () => response.promise,
        saveNewer,
        vi.fn().mockResolvedValue(undefined),
        () => true
      )

      completion.resolve()
      await observed
      const fresh = { id: postId, title: 'Fresh' }
      response.resolve(fresh)
      await newer

      expect(saveNewer).toHaveBeenCalledExactlyOnceWith(fresh)
    }
  )

  it('does not interpret a cache write failure as a missing network response', async () => {
    const storageError = new ApiError('Write failed', 404, 'STORAGE_ERROR')
    const fresh = { id: postId, title: 'Fresh' }
    const save = vi.fn().mockRejectedValue(storageError)
    const invalidate = vi.fn().mockResolvedValue(undefined)

    await expect(
      fetchPostDetailWithCache(
        postId,
        async () => fresh,
        save,
        invalidate,
        () => true
      )
    ).resolves.toBe(fresh)
    expect(save).toHaveBeenCalledExactlyOnceWith(fresh)
    expect(invalidate).not.toHaveBeenCalled()
  })
})
