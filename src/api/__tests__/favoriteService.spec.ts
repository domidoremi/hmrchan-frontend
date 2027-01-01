import { beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { assertUuidV7String } from '@/types/publicId'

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

import { favoriteService, type FavoriteResponse } from '../favoriteService'

const postId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')
const favorite: FavoriteResponse = {
  id: assertUuidV7String('018F7D9F-7A22-7C8D-9B11-2D8C0E8C7A11'),
  post_id: postId,
  created_at: '2026-11-11',
  folder_name: 'Watch later',
  tags: ['live'],
  notes: 'Resume at 12:30',
}
const other = { id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a12', post_id: favorite.id }

describe('favoriteService', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  describe('check', () => {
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

  it.each([{ is_favorited: 'false' }, { is_favorited: 1 }, {}, null])(
    'rejects an unconfirmed favorite status %j',
    async (response) => {
      clientMocks.get.mockResolvedValueOnce(response)
      await expect(favoriteService.check(postId)).rejects.toThrow()
    }
  )

  it('requests uncategorized favorites without sending a folder name', async () => {
    const items = [null, ''].map((folder_name) => ({ ...favorite, folder_name }))
    clientMocks.get.mockResolvedValueOnce({ items, has_more: false })
    const page = await favoriteService.list({
      uncategorized: true,
      cursor: 'next+',
      tag: 'live & stage',
    })
    expect(page.items).toEqual(items)
    expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith(
      '/favorites?limit=20&cursor=next%2B&uncategorized=true&tag=live+%26+stage',
      undefined
    )
  })

  it('rejects contradictory folder filters and an unfiltered response from an older server', async () => {
    await expect(favoriteService.list({ uncategorized: true, folder_name: ' ' })).rejects.toThrow()
    expect(clientMocks.get).not.toHaveBeenCalled()
    clientMocks.get.mockResolvedValueOnce({ items: [favorite], has_more: false })
    await expect(favoriteService.list({ uncategorized: true })).rejects.toThrow()
  })

  it('rejects unusable classification data before it replaces the current options', async () => {
    clientMocks.get.mockResolvedValueOnce({ folders: [null] }).mockResolvedValueOnce({ tags: [] })
    await expect(favoriteService.getFolders()).rejects.toThrow()
    await expect(favoriteService.getTags()).rejects.toThrow()
  })

  it('preserves the unnamed group, literal spaces and punctuation in classification data', async () => {
    const folders = {
      folders: [
        { folder_name: '', count: 3 },
        { folder_name: ' ', count: 2 },
      ],
    }
    const tags = [{ tag: '写真, "live"', count: 1 }]
    clientMocks.get.mockResolvedValueOnce(folders).mockResolvedValueOnce(tags)
    await expect(favoriteService.getFolders()).resolves.toEqual(folders)
    await expect(favoriteService.getTags()).resolves.toEqual(tags)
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

  it('continues past an empty page and removes the matching favorite by its original ID', async () => {
    clientMocks.get
      .mockResolvedValueOnce({ items: [other], has_more: true, next_cursor: 'first' })
      .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'next+page' })
      .mockResolvedValueOnce({ items: [favorite], has_more: false })

    await expect(
      favoriteService.removeByPostId(assertUuidV7String(postId.toUpperCase()), { timeout: 4200 })
    ).resolves.toBe(favorite)
    expect(clientMocks.get.mock.calls.map(([url]) => url)).toEqual([
      '/favorites?limit=100',
      '/favorites?limit=100&cursor=first',
      '/favorites?limit=100&cursor=next%2Bpage',
    ])
    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(
      '/favorites/' + favorite.id,
      expect.objectContaining({ skipErrorToast: true, timeout: 4200 })
    )
  })

  it('does not return a removal receipt when the delete fails', async () => {
    clientMocks.get.mockResolvedValueOnce({ items: [favorite], has_more: false })
    const error = new Error('Expected delete failure')
    clientMocks.delete.mockRejectedValueOnce(error)
    await expect(favoriteService.removeByPostId(postId)).rejects.toBe(error)
  })

  it('reports an already absent favorite only after a complete lookup', async () => {
    clientMocks.get.mockResolvedValueOnce({ items: [other], has_more: false })
    await expect(favoriteService.removeByPostId(postId)).resolves.toBeUndefined()
    expect(clientMocks.delete).not.toHaveBeenCalled()
  })

  it.each([
    { items: [other], has_more: true },
    { items: [other], has_more: true, next_cursor: '  ' },
    { items: [other], has_more: true, next_cursor: 1 },
    { items: [], has_more: 'false' },
    { items: [{ id: favorite.id }], has_more: false },
    { items: [favorite] },
  ])('does not confirm removal from an incomplete page %j', async (page) => {
    clientMocks.get
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce({ items: [favorite], has_more: false })
    await expect(favoriteService.removeByPostId(postId)).rejects.toThrow()
    expect(clientMocks.get).toHaveBeenCalledOnce()
    expect(clientMocks.delete).not.toHaveBeenCalled()
  })

  it('stops before requesting a cursor for a second time', async () => {
    for (const next_cursor of ['a', 'b', 'a']) {
      clientMocks.get.mockResolvedValueOnce({ items: [other], has_more: true, next_cursor })
    }
    clientMocks.get.mockResolvedValueOnce({ items: [favorite], has_more: false })
    await expect(favoriteService.removeByPostId(postId)).rejects.toThrow()
    expect(clientMocks.get).toHaveBeenCalledTimes(3)
    expect(clientMocks.delete).not.toHaveBeenCalled()
  })

  it.each(['cancel', 'session'])(
    'does not dispatch a delete after a delayed lookup and %s change',
    async (reason) => {
      const controller = new AbortController()
      const response = Promise.withResolvers<unknown>()
      clientMocks.get.mockReturnValueOnce(response.promise)
      const removal = favoriteService.removeByPostId(postId, { signal: controller.signal })
      if (reason === 'cancel') controller.abort()
      else transitionAuthSessionScope(null)
      response.resolve({ items: [favorite], has_more: false })
      await expect(removal).rejects.toMatchObject({ name: 'AbortError' })
      expect(clientMocks.delete).not.toHaveBeenCalled()
    }
  )

  it('forwards a stable idempotency key for offline favorite creation', async () => {
    vi.mocked(clientMocks.post).mockResolvedValueOnce(favorite)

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

  it('forwards cancellation to favorite detail reads', async () => {
    const signal = new AbortController().signal
    vi.mocked(clientMocks.get).mockResolvedValueOnce({ ...favorite, id: postId })

    await favoriteService.get(postId, { signal })

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/favorites/018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10',
      { signal }
    )
  })

  describe('favorite response identities and linked summaries', () => {
    const unrelatedPost = { id: assertUuidV7String(other.id), title: 'Other post' }

    it('sends only the changed field and accepts a metadata-only patch receipt', async () => {
      const receipt = { id: favorite.id, created_at: favorite.created_at, notes: '  台北  ' }
      const config = { skipErrorToast: true, idempotencyKey: 'edit-1' }
      clientMocks.patch.mockResolvedValueOnce(receipt)
      await expect(
        favoriteService.update(favorite.id, { notes: receipt.notes }, config)
      ).resolves.toEqual(receipt)
      expect(clientMocks.patch).toHaveBeenCalledExactlyOnceWith(
        '/favorites/' + favorite.id,
        { notes: receipt.notes },
        config
      )
    })

    it.each([
      { post_id: null },
      { notes: [] },
      { folder_name: 1 },
      { created_at: '' },
      { tags: [1] },
    ])('rejects malformed metadata in a patch response: %j', async (invalid) => {
      clientMocks.patch.mockResolvedValueOnce({ ...favorite, ...invalid })
      await expect(favoriteService.update(favorite.id, { notes: 'Saved' })).rejects.toThrow()
    })

    it('drops a mismatched summary without mutating the response or losing legacy rows', async () => {
      const mismatched = { ...favorite, post: unrelatedPost }
      const matching = { ...favorite, post: { id: postId, title: 'Saved post' } }
      const legacy = { post: { id: postId, title: 'Legacy post' } }
      const page = { items: [mismatched, matching, legacy], has_more: true, next_cursor: 'more' }
      clientMocks.get.mockResolvedValueOnce(page)

      await expect(favoriteService.list()).resolves.toEqual({
        ...page,
        items: [favorite, matching, { ...legacy, post_id: postId }],
      })
      expect(mismatched.post).toBe(unrelatedPost)
      expect(legacy).not.toHaveProperty('post_id')
    })

    it('keeps a creation receipt but never imports an unrelated post summary', async () => {
      clientMocks.post.mockResolvedValueOnce({ ...favorite, post: unrelatedPost })
      await expect(favoriteService.create(postId)).resolves.toEqual(favorite)
    })

    it.each([null, {}, { ...favorite, post_id: unrelatedPost.id }])(
      'rejects an unconfirmed creation response %j',
      async (response) => {
        clientMocks.post.mockResolvedValueOnce(response)
        await expect(favoriteService.create(postId)).rejects.toThrow(
          'Invalid favorite creation response'
        )
      }
    )

    it.each(['get', 'update'] as const)(
      'validates the %s favorite identity and preserves the requested UUID spelling',
      async (method) => {
        const request = method === 'get' ? clientMocks.get : clientMocks.patch
        const call = () =>
          method === 'get'
            ? favoriteService.get(favorite.id)
            : favoriteService.update(favorite.id, { notes: 'Saved' })
        for (const response of [null, {}, { ...favorite, id: unrelatedPost.id }]) {
          request.mockResolvedValueOnce(response)
          await expect(call()).rejects.toThrow('Invalid favorite response')
        }
        const response = { ...favorite, id: favorite.id.toLowerCase(), post: unrelatedPost }
        request.mockResolvedValueOnce(response)
        await expect(call()).resolves.toEqual(favorite)
        expect(response.id).toBe(favorite.id.toLowerCase())
        expect(response.post).toBe(unrelatedPost)
      }
    )
  })

  describe('removeByPostId', () => {
    const favoriteId = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11')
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

      const requestConfig = {
        skipErrorToast: true,
        signal: expect.any(AbortSignal),
      }
      expect(clientMocks.get.mock.calls).toEqual([
        ['/favorites?limit=100', requestConfig],
        ['/favorites?limit=100&cursor=page-2%2B%2F%3D', requestConfig],
      ])
      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(
        '/favorites/' + favoriteId,
        requestConfig
      )
      const lookupSignal = clientMocks.get.mock.calls[0]?.[1]?.signal
      expect(lookupSignal).not.toBe(signal)
      expect(clientMocks.get.mock.calls[1]?.[1]?.signal).toBe(lookupSignal)
      expect(clientMocks.delete.mock.calls[0]?.[1]?.signal).toBe(lookupSignal)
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
      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/favorites/' + favoriteId, {
        ...config,
        signal: expect.any(AbortSignal),
      })
    })

    it.each([null, '', ' '])(
      'rejects an unusable continuation cursor (%j)',
      async (next_cursor) => {
        clientMocks.get
          .mockResolvedValueOnce({ items: [anotherFavorite], has_more: true, next_cursor })
          .mockRejectedValueOnce(new Error('Unexpected extra page'))

        await expect(favoriteService.removeByPostId(postId)).rejects.toThrow(
          'Invalid favorite lookup cursor'
        )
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

      await expect(favoriteService.removeByPostId(postId)).rejects.toThrow(
        'Invalid favorite lookup cursor'
      )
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
