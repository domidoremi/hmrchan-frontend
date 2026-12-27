import { beforeEach, describe, expect, it, vi } from 'vitest'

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

  describe('check', () => {
    const postId = '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'

    it.each([true, false])('accepts the confirmed favorite status %s', async (saved) => {
      const signal = new AbortController().signal
      clientMocks.get.mockResolvedValueOnce({ is_favorited: saved })
      await expect(favoriteService.check(postId, { signal })).resolves.toEqual({
        is_favorited: saved,
      })
      expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith('/favorites/check/' + postId, {
        signal,
        skipErrorToast: true,
      })
    })

    it.each([
      undefined,
      {},
      { is_favorited: null },
      { is_favorited: 'false' },
      { is_favorited: 0 },
    ])('rejects an ambiguous favorite status (%j)', async (receipt) => {
      clientMocks.get.mockResolvedValueOnce(receipt)
      await expect(favoriteService.check(postId)).rejects.toThrow()
    })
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

  it('forwards a stable idempotency key for offline favorite creation', async () => {
    vi.mocked(clientMocks.post).mockResolvedValueOnce({})

    await favoriteService.create(
      '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10',
      {},
      { idempotencyKey: 'offline-favorite-1' }
    )

    expect(clientMocks.post).toHaveBeenCalledWith(
      '/favorites',
      { post_id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10' },
      { idempotencyKey: 'offline-favorite-1' }
    )
  })

  it('forwards cancellation to favorite detail reads', async () => {
    const signal = new AbortController().signal
    vi.mocked(clientMocks.get).mockResolvedValueOnce({})

    await favoriteService.get('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10', { signal })

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/favorites/018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10',
      { signal }
    )
  })

  describe('removeByPostId', () => {
    const postId = '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'
    const favoriteId = '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11'
    const anotherPostId = '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a12'
    const anotherFavorite = { id: favoriteId, post_id: anotherPostId }

    it('continues through an empty page when the server provides another cursor', async () => {
      const signal = new AbortController().signal
      const config = { signal, skipErrorToast: true }
      const removed = { id: favoriteId, post_id: postId, notes: 'Updated', tags: ['live'] }
      clientMocks.get
        .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'page-2+/=' })
        .mockResolvedValueOnce({
          items: [removed],
          has_more: false,
        })

      await expect(favoriteService.removeByPostId(postId, config)).resolves.toEqual(removed)

      expect(clientMocks.get.mock.calls).toEqual([
        ['/favorites?limit=100', config],
        ['/favorites?limit=100&cursor=page-2%2B%2F%3D', config],
      ])
      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/favorites/' + favoriteId, config)
    })

    it('does not undo a different favorite created later for the same post', async () => {
      const replacement = { id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a13', post_id: postId }
      clientMocks.get
        .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'page-2' })
        .mockResolvedValueOnce({ items: [replacement], has_more: false })

      await expect(favoriteService.removeByPostId(postId, {}, favoriteId)).rejects.toThrow()
      expect(clientMocks.get).toHaveBeenCalledTimes(2)
      expect(clientMocks.delete).not.toHaveBeenCalled()
    })

    it('allows undo when the original favorite is still present', async () => {
      const favorite = { id: favoriteId, post_id: postId }
      const config = { skipErrorToast: true }
      clientMocks.get.mockResolvedValueOnce({ items: [favorite], has_more: false })

      await expect(favoriteService.removeByPostId(postId, config, favoriteId)).resolves.toEqual(
        favorite
      )
      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/favorites/' + favoriteId, config)
    })

    it.each([null, '', ' '])(
      'rejects an unusable continuation cursor (%j)',
      async (next_cursor) => {
        clientMocks.get
          .mockResolvedValueOnce({ items: [anotherFavorite], has_more: true, next_cursor })
          .mockRejectedValueOnce(new Error('Unexpected extra page'))

        await expect(favoriteService.removeByPostId(postId)).rejects.toThrow('Invalid feed cursor')
        expect(clientMocks.get).toHaveBeenCalledTimes(1)
        expect(clientMocks.delete).not.toHaveBeenCalled()
      }
    )

    it.each([
      ['page-2', 'page-2'],
      ['page-2', 'page-3', 'page-2'],
    ])('rejects a cursor cycle (%j)', async (...cursors) => {
      for (const next_cursor of cursors) {
        clientMocks.get.mockResolvedValueOnce({
          items: [anotherFavorite],
          has_more: true,
          next_cursor,
        })
      }
      clientMocks.get.mockRejectedValueOnce(new Error('Unexpected extra page'))

      await expect(favoriteService.removeByPostId(postId)).rejects.toThrow('Invalid feed cursor')
      expect(clientMocks.get).toHaveBeenCalledTimes(cursors.length)
      expect(clientMocks.delete).not.toHaveBeenCalled()
    })

    it('finishes without deleting when the server reaches the end of the collection', async () => {
      clientMocks.get
        .mockResolvedValueOnce({
          items: [anotherFavorite],
          has_more: true,
          next_cursor: 'page-2',
        })
        .mockResolvedValueOnce({ items: [], has_more: false, next_cursor: 'page-2' })

      await expect(favoriteService.removeByPostId(postId)).resolves.toBeUndefined()
      expect(clientMocks.get).toHaveBeenCalledTimes(2)
      expect(clientMocks.delete).not.toHaveBeenCalled()
    })
  })
})
