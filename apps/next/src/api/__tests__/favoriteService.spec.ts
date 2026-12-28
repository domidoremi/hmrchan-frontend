import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assertUuidV7String } from '@/types/publicId'

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
    post: clientMocks.post,
    delete: clientMocks.delete,
  },
}))

import { favoriteService, type FavoriteResponse } from '../favoriteService'

const saved: FavoriteResponse = {
  id: assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11'),
  post_id: assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'),
  created_at: '2026-11-11',
  folder_name: 'Tour',
  notes: 'Encore',
  tags: ['live'],
}

describe('favoriteService', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('builds cursor-based favorite list queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: 'cursor-1',
      has_more: true,
    })

    await favoriteService.list(
      {
        limit: 24,
        cursor: 'favorites-cursor-1',
        folder_name: 'watch-later',
        tag: 'idol',
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/favorites?limit=24&cursor=favorites-cursor-1&folder=watch-later&tag=idol',
      { skipErrorToast: true }
    )
  })

  it('returns the exact deleted favorite found on a later page', async () => {
    clientMocks.get
      .mockResolvedValueOnce({
        items: [{ ...saved, post_id: saved.id }],
        next_cursor: 'cursor-1',
        has_more: true,
      })
      .mockResolvedValueOnce({ items: [saved], next_cursor: null, has_more: false })
    clientMocks.delete.mockResolvedValueOnce(undefined)

    const config = { skipErrorToast: true }
    expect(await favoriteService.removeByPostId(saved.post_id, config)).toBe(saved)
    expect(clientMocks.get.mock.calls).toEqual([
      ['/favorites?limit=100', config],
      ['/favorites?limit=100&cursor=cursor-1', config],
    ])
    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(`/favorites/${saved.id}`, config)
  })

  it('matches the saved post when its route used uppercase UUID digits', async () => {
    clientMocks.get.mockResolvedValueOnce({ items: [saved], next_cursor: null, has_more: false })
    const routeId = assertUuidV7String(saved.post_id.toUpperCase())

    expect(await favoriteService.removeByPostId(routeId)).toBe(saved)
    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(`/favorites/${saved.id}`, {
      skipErrorToast: true,
    })
  })

  it('does not delete or return a favorite when none matches', async () => {
    clientMocks.get.mockResolvedValueOnce({
      items: [{ ...saved, post_id: saved.id }],
      next_cursor: null,
      has_more: false,
    })

    expect(await favoriteService.removeByPostId(saved.post_id)).toBeUndefined()
    expect(clientMocks.delete).not.toHaveBeenCalled()
  })

  it('propagates a failed delete instead of returning the matched favorite', async () => {
    clientMocks.get.mockResolvedValueOnce({ items: [saved], next_cursor: null, has_more: false })
    const error = new Error('Expected delete failure')
    clientMocks.delete.mockRejectedValueOnce(error)

    await expect(favoriteService.removeByPostId(saved.post_id)).rejects.toBe(error)
  })

  it.each([true, false])(
    'stops after a page resolves following cancellation (match: %s)',
    async (matches) => {
      const controller = new AbortController()
      clientMocks.get
        .mockImplementationOnce(async () => {
          controller.abort()
          return {
            items: [matches ? saved : { ...saved, post_id: saved.id }],
            next_cursor: 'later-page',
            has_more: true,
          }
        })
        .mockResolvedValueOnce({ items: [saved], next_cursor: null, has_more: false })
      clientMocks.delete.mockResolvedValueOnce(undefined)

      await expect(
        favoriteService.removeByPostId(saved.post_id, { signal: controller.signal })
      ).rejects.toBe(controller.signal.reason)
      expect(clientMocks.get).toHaveBeenCalledTimes(1)
      expect(clientMocks.delete).not.toHaveBeenCalled()
    }
  )

  it('forwards a stable idempotency key for offline favorite creation', async () => {
    vi.mocked(clientMocks.post).mockResolvedValueOnce({})

    await favoriteService.create(
      assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'),
      {},
      { idempotencyKey: 'offline-favorite-1' }
    )

    expect(clientMocks.post).toHaveBeenCalledWith(
      '/favorites',
      { post_id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10' },
      { idempotencyKey: 'offline-favorite-1' }
    )
  })
})
