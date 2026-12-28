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
    vi.clearAllMocks()
  })

  it.each([true, false])('accepts a confirmed favorite status of %s', async (is_favorited) => {
    const postId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')
    clientMocks.get.mockResolvedValueOnce({ is_favorited })
    await expect(favoriteService.check(postId)).resolves.toEqual({ is_favorited })
  })

  it.each([{ is_favorited: 'false' }, { is_favorited: 1 }, {}, null])(
    'rejects an unconfirmed favorite status %j',
    async (response) => {
      const postId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')
      clientMocks.get.mockResolvedValueOnce(response)
      await expect(favoriteService.check(postId)).rejects.toThrow()
    }
  )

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
