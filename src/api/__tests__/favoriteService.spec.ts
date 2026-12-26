import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assertUuidV7String } from '@/types/publicId'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
    post: clientMocks.post,
    patch: clientMocks.patch,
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

  describe('linked post summaries', () => {
    const postId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')
    const id = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11')
    const favorite = { id, post_id: postId, notes: 'My note', tags: ['Saved'] }
    const unrelated = {
      id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a12',
      title: 'Other post',
      author_name: 'Other author',
      thumbnail_url: '/other.webp',
    }

    it('drops only the mismatched summary while keeping pagination and legacy rows', async () => {
      const first = { ...favorite, post: unrelated }
      const matching = { post_id: postId, post: { id: postId.toUpperCase(), title: 'Same post' } }
      const legacy = { post: { id: 'legacy', title: 'Legacy post' } }
      const page = { items: [first, matching, legacy], has_more: true, next_cursor: 'more' }
      clientMocks.get.mockResolvedValueOnce(page)

      await expect(favoriteService.list()).resolves.toStrictEqual({
        ...page,
        items: [favorite, matching, legacy],
      })
      expect(first.post).toBe(unrelated)
    })

    it('keeps a creation without importing the wrong post into the list', async () => {
      clientMocks.post.mockResolvedValueOnce({ ...favorite, post: unrelated })
      await expect(favoriteService.create(postId)).resolves.toStrictEqual(favorite)
    })

    it('does not import another post when loading or editing a favorite', async () => {
      const response = { ...favorite, id: id.toUpperCase(), post: unrelated }
      clientMocks.get.mockResolvedValueOnce(response)
      clientMocks.patch.mockResolvedValueOnce(response)
      await expect(favoriteService.get(id)).resolves.toStrictEqual(favorite)
      await expect(favoriteService.update(id, { notes: favorite.notes })).resolves.toStrictEqual(
        favorite
      )
      expect(response.post).toBe(unrelated)
    })
  })

  describe('check', () => {
    const postId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')

    it.each([true, false])('preserves a boolean favorite status of %s', async (is_favorited) => {
      clientMocks.get.mockResolvedValueOnce({ is_favorited })
      await expect(favoriteService.check(postId)).resolves.toEqual({ is_favorited })
    })

    it.each([null, {}, { is_favorited: 'false' }, { is_favorited: 1 }])(
      'rejects an invalid favorite status %j',
      async (response) => {
        clientMocks.get.mockResolvedValueOnce(response)
        await expect(favoriteService.check(postId)).rejects.toThrow()
      }
    )
  })

  describe.each(['get', 'update'] as const)('%s favorite', (method) => {
    const id = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11')
    const data = { notes: 'Updated notes' }
    const config = { signal: new AbortController().signal, skipErrorToast: true }
    const call = () =>
      method === 'get' ? favoriteService.get(id, config) : favoriteService.update(id, data)
    const request = method === 'get' ? clientMocks.get : clientMocks.patch

    it.each([null, {}, { id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a12' }])(
      'rejects a response that does not identify the requested favorite: %j',
      async (response) => {
        request.mockResolvedValueOnce(response)
        await expect(call()).rejects.toThrow('Invalid favorite response')
      }
    )

    it('keeps the requested UUID spelling without changing the response object', async () => {
      const response = {
        id: id.toUpperCase(),
        post_id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10',
        notes: 'Saved notes',
      }
      request.mockResolvedValueOnce(response)
      await expect(call()).resolves.toEqual({ ...response, id })
      expect(request).toHaveBeenCalledExactlyOnceWith(
        '/favorites/' + id,
        method === 'get' ? config : data
      )
      expect(response.id).toBe(id.toUpperCase())
    })
  })

  describe('removeByPostId', () => {
    const postId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')
    const favoriteId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11')
    const other = { post_id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a12' }

    it('returns the matched snapshot for undo without searching for it again', async () => {
      const row = {
        id: favoriteId,
        post_id: postId.toUpperCase(),
        folder_name: 'Reading',
        notes: 'Read later',
        tags: ['live'],
        created_at: '2026-12-11',
      }
      clientMocks.get.mockResolvedValueOnce({ items: [other, row], has_more: false })
      await expect(favoriteService.removeByPostIdWithSnapshot(postId)).resolves.toEqual(row)
      expect(clientMocks.get).toHaveBeenCalledOnce()
      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(
        `/favorites/${favoriteId}`,
        expect.objectContaining({ skipErrorToast: true })
      )
    })

    it.each([{}, { post_id: null }])(
      'removes a legacy favorite identified only by post.id: %j',
      async (fields) => {
        const post = { id: postId.toUpperCase(), title: 'Saved post' }
        const row = Object.freeze({
          ...fields,
          id: favoriteId,
          post,
          notes: 'Read later',
          tags: ['live'],
        })
        clientMocks.get.mockResolvedValueOnce({ items: [row], has_more: false })

        await expect(favoriteService.removeByPostIdWithSnapshot(postId)).resolves.toStrictEqual({
          ...row,
          post_id: post.id,
        })
        expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(
          '/favorites/' + favoriteId,
          expect.objectContaining({ skipErrorToast: true })
        )
      }
    )

    it('never uses a matching summary to remove a favorite for another post', async () => {
      const row = { ...other, id: favoriteId, post: { id: postId, title: 'Unrelated summary' } }
      clientMocks.get.mockResolvedValueOnce({ items: [row], has_more: false })
      await expect(favoriteService.removeByPostId(postId)).resolves.toBe(false)
      expect(clientMocks.delete).not.toHaveBeenCalled()
    })

    it('does not substitute the nested post ID for a missing favorite ID', async () => {
      const row = { post: { id: postId, title: 'Saved post' } }
      clientMocks.get.mockResolvedValueOnce({ items: [row], has_more: false })
      await expect(favoriteService.removeByPostId(postId)).rejects.toThrow('favorite id')
      expect(clientMocks.delete).not.toHaveBeenCalled()
    })

    it('follows an empty page and removes only the matching favorite', async () => {
      const controller = new AbortController()
      const config = { signal: controller.signal, skipErrorToast: false }
      clientMocks.get
        .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'a+/=' })
        .mockResolvedValueOnce({
          items: [other, { id: favoriteId, post_id: postId }],
          has_more: false,
        })

      await expect(favoriteService.removeByPostId(postId, config)).resolves.toBe(true)

      const signal: AbortSignal = clientMocks.get.mock.calls[0]?.[1].signal
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(clientMocks.get.mock.calls).toEqual([
        ['/favorites?limit=100', { ...config, signal }],
        ['/favorites?limit=100&cursor=a%2B%2F%3D', { ...config, signal }],
      ])
      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(`/favorites/${favoriteId}`, {
        signal,
        skipErrorToast: true,
      })
      expect(clientMocks.get.mock.calls[1]?.[1].signal).toBe(signal)
      expect(clientMocks.delete.mock.calls[0]?.[1].signal).toBe(signal)
      transitionAuthSessionScope(null)
      expect(signal.aborted).toBe(false)
      controller.abort()
      expect(signal.aborted).toBe(true)
    })

    it.each(['next page', 'matching row'] as const)(
      'stops a pending lookup on session replacement before processing the %s',
      async (result) => {
        transitionAuthSessionScope('reader')
        try {
          const page = Promise.withResolvers<unknown>()
          clientMocks.get.mockReturnValueOnce(page.promise)
          const removal = favoriteService.removeByPostId(postId)
          transitionAuthSessionScope('reader')
          page.resolve(
            result === 'next page'
              ? { items: [], has_more: true, next_cursor: 'next' }
              : { items: [{ id: favoriteId, post_id: postId }], has_more: false }
          )

          await expect(removal).rejects.toMatchObject({ name: 'AbortError' })
          expect(clientMocks.get).toHaveBeenCalledOnce()
          expect(clientMocks.get.mock.calls[0]?.[1].signal.aborted).toBe(true)
          expect(clientMocks.delete).not.toHaveBeenCalled()
        } finally {
          transitionAuthSessionScope(null)
        }
      }
    )

    it('does not start an already canceled lookup', async () => {
      const controller = new AbortController()
      controller.abort()
      await expect(
        favoriteService.removeByPostId(postId, { signal: controller.signal })
      ).rejects.toMatchObject({
        name: 'AbortError',
      })
      expect(clientMocks.get).not.toHaveBeenCalled()
    })

    it('honors caller cancellation even when the lookup still returns a match', async () => {
      const controller = new AbortController()
      clientMocks.get.mockResolvedValueOnce({
        items: [{ id: favoriteId, post_id: postId }],
        has_more: false,
      })
      const removal = favoriteService.removeByPostId(postId, { signal: controller.signal })
      controller.abort()

      await expect(removal).rejects.toMatchObject({ name: 'AbortError' })
      expect(clientMocks.delete).not.toHaveBeenCalled()
    })

    it('matches the same UUID regardless of letter case', async () => {
      clientMocks.get.mockResolvedValueOnce({
        items: [other, { id: favoriteId, post_id: postId.toUpperCase() }],
        has_more: false,
      })

      await expect(favoriteService.removeByPostId(postId)).resolves.toBe(true)
      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(
        `/favorites/${favoriteId}`,
        expect.any(Object)
      )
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

  it.each([
    { id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11', post_id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a12' },
    { post_id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10' },
    { id: 'invalid', post_id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10' },
    null,
  ])(
    'rejects a creation response without a valid favorite for the requested post: %j',
    async (response) => {
      const postId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')
      clientMocks.post.mockResolvedValueOnce(response)
      await expect(favoriteService.create(postId)).rejects.toThrow(
        'Invalid favorite creation response'
      )
      expect(clientMocks.post).toHaveBeenCalledExactlyOnceWith('/favorites', { post_id: postId })
    }
  )

  it('accepts the same post UUID with different casing and forwards the offline idempotency key', async () => {
    const postId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')
    const response = {
      id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11',
      post_id: postId.toUpperCase(),
      created_at: '2026-12-25T12:00:00Z',
    }
    clientMocks.post.mockResolvedValueOnce(response)

    await expect(
      favoriteService.create(postId, {}, { idempotencyKey: 'offline-favorite-1' })
    ).resolves.toEqual(response)

    expect(clientMocks.post).toHaveBeenCalledWith(
      '/favorites',
      { post_id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10' },
      { idempotencyKey: 'offline-favorite-1' }
    )
  })
})
