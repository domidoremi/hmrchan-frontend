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

import { favoriteService } from '../favoriteService'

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

  describe('removeByPostId', () => {
    const postId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')
    const favoriteId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11')
    const other = { post_id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a12' }

    it('follows an empty page and removes only the matching favorite', async () => {
      const config = { signal: new AbortController().signal }
      clientMocks.get
        .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'a+/=' })
        .mockResolvedValueOnce({
          items: [other, { id: favoriteId, post_id: postId }],
          has_more: false,
        })

      await expect(favoriteService.removeByPostId(postId, config)).resolves.toBe(true)

      expect(clientMocks.get.mock.calls).toEqual([
        ['/favorites?limit=100', config],
        ['/favorites?limit=100&cursor=a%2B%2F%3D', config],
      ])
      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(`/favorites/${favoriteId}`, {
        ...config,
        skipErrorToast: true,
      })
    })

    it('reports no deletion when the final page confirms absence', async () => {
      clientMocks.get.mockResolvedValueOnce({ items: [other], has_more: false })
      await expect(favoriteService.removeByPostId(postId)).resolves.toBe(false)
      expect(clientMocks.get).toHaveBeenCalledOnce()
      expect(clientMocks.delete).not.toHaveBeenCalled()
    })

    it.each([
      {},
      { has_more: 'false', next_cursor: 'A' },
      { has_more: true },
      { has_more: true, next_cursor: 42 },
      { has_more: true, next_cursor: '  ' },
    ])('rejects an incomplete lookup with pagination %j', async (pagination) => {
      clientMocks.get.mockResolvedValueOnce({ items: [other], ...pagination })
      await expect(favoriteService.removeByPostId(postId)).rejects.toThrow()
      expect(clientMocks.get).toHaveBeenCalledOnce()
      expect(clientMocks.delete).not.toHaveBeenCalled()
    })

    it('stops before requesting a previously visited page again', async () => {
      for (const next_cursor of ['A', 'B', 'A']) {
        clientMocks.get.mockResolvedValueOnce({ items: [other], has_more: true, next_cursor })
      }
      await expect(favoriteService.removeByPostId(postId)).rejects.toThrow()
      expect(clientMocks.get).toHaveBeenCalledTimes(3)
      expect(clientMocks.delete).not.toHaveBeenCalled()
    })
  })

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
