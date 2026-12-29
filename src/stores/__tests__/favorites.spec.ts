import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useFavoritesStore } from '../favorites'
import type { FavoriteResponse } from '@/api/favoriteService'

const favoriteServiceMocks = vi.hoisted(() => ({
  check: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  removeByPostId: vi.fn(),
  list: vi.fn(),
  getFolders: vi.fn(),
  getTags: vi.fn(),
  getSummary: vi.fn(),
  update: vi.fn(),
}))

vi.mock('@/api/favoriteService', () => ({
  favoriteService: favoriteServiceMocks,
}))

const postId = (index: number) => `01900000-0000-7000-8000-${String(index).padStart(12, '0')}`

describe('favorites store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    for (const mock of Object.values(favoriteServiceMocks)) {
      mock.mockReset()
    }
  })

  it('bounds checked post cache and evicts the oldest entries', async () => {
    const store = useFavoritesStore()
    favoriteServiceMocks.check.mockResolvedValue({ is_favorited: true })

    for (let i = 0; i < 301; i += 1) {
      await store.checkFavorited(postId(i))
    }

    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(301)
    await store.checkFavorited(postId(0))

    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(302)
    await store.checkFavorited(postId(300))

    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(302)
  })

  it.each([true, false])(
    'keeps a confirmed favorite=%s when an earlier read arrives late',
    async (saved) => {
      const store = useFavoritesStore()
      const check = Promise.withResolvers<{ is_favorited: boolean }>()
      favoriteServiceMocks.check.mockReturnValueOnce(check.promise)
      const id = postId(1)
      const pending = store.checkFavorited(id)
      favoriteServiceMocks.create.mockResolvedValueOnce({ id: postId(2), post_id: id })
      const change = saved ? await store.addFavorite(id) : await store.removeFavoriteByPostId(id)
      expect(change.success).toBe(true)
      check.resolve({ is_favorited: !saved })
      expect(await pending).toBe(saved)
      expect(await store.checkFavorited(id)).toBe(saved)
      expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
    }
  )

  it('shares only the active status read and can retry unknown or rejected results', async () => {
    const store = useFavoritesStore()
    const id = '019abcde-0000-7000-8000-000000000001'
    const check = Promise.withResolvers<{ is_favorited: boolean }>()
    favoriteServiceMocks.check
      .mockReturnValueOnce(check.promise)
      .mockRejectedValueOnce(new Error('Invalid favorite status'))
      .mockResolvedValueOnce({ is_favorited: true })
    const read = () => store.checkFavorited(id, { preserveUnknown: true })
    const first = read()
    const second = store.checkFavorited(id.toUpperCase())
    check.reject(new Error('offline'))
    expect(await Promise.all([first, second])).toEqual([null, false])
    expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
    expect(await read()).toBeNull()
    expect(await read()).toBe(true)
    expect(await store.checkFavorited(id.toUpperCase())).toBe(true)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(3)
  })

  it('rejects invalid identifiers before calling the API', async () => {
    const store = useFavoritesStore()
    expect(await store.checkFavorited('invalid')).toBe(false)
    expect(await store.addFavorite('invalid')).toEqual({
      success: false,
      error: 'favorite.error.addFailed',
    })
    expect(await store.removeFavorite('invalid')).toEqual({
      success: false,
      error: 'favorite.error.removeFailed',
    })
    expect(await store.removeFavoriteByPostId('invalid')).toEqual({
      success: false,
      error: 'favorite.error.removeFailed',
    })
    expect(await store.updateFavorite('invalid', {})).toEqual({
      success: false,
      error: 'favorite.error.updateFailed',
    })
    for (const method of ['check', 'create', 'remove', 'removeByPostId', 'update'] as const) {
      expect(favoriteServiceMocks[method]).not.toHaveBeenCalled()
    }
  })

  it('removes and invalidates both UUID spellings without subtracting twice', async () => {
    const store = useFavoritesStore()
    const id = '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'
    store.items = [{ id: postId(1), post_id: id, created_at: '2026-11-07' } as FavoriteResponse]
    store.total = 4
    favoriteServiceMocks.check.mockResolvedValue({ is_favorited: true })
    favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect(await store.checkFavorited(id)).toBe(true)
    expect(await store.removeFavoriteByPostId(id.toUpperCase())).toEqual({ success: true })
    expect(store.items).toEqual([])
    expect(store.total).toBe(3)
    expect(await store.checkFavorited(id)).toBe(false)
    expect(await store.removeFavoriteByPostId(id)).toEqual({ success: true })
    expect(store.total).toBe(3)
    expect(await store.checkFavorited(id.toUpperCase())).toBe(false)
    expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
  })

  it('keeps an unrelated total intact if the target is already absent', async () => {
    const store = useFavoritesStore()
    store.total = 14
    favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(false)
    expect(await store.removeFavoriteByPostId(postId(2))).toEqual({ success: true })
    expect(store.total).toBe(14)
  })

  it('clears checked post cache on reset', async () => {
    const store = useFavoritesStore()
    favoriteServiceMocks.check.mockResolvedValue({ is_favorited: true })

    await store.checkFavorited(postId(1))
    await store.checkFavorited(postId(1))
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(1)

    store.$reset()
    await store.checkFavorited(postId(1))

    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(2)
  })

  it('restores the original collection metadata and keeps a usable preview', async () => {
    const store = useFavoritesStore()
    const original = {
      id: postId(10),
      post_id: postId(1),
      created_at: '2026-11-07',
      folder_name: 'Tour',
      tags: ['live'],
      notes: 'Encore',
      post: { id: postId(1), title: 'Original' },
    } as FavoriteResponse
    favoriteServiceMocks.create.mockResolvedValue({
      id: postId(11),
      post_id: postId(1),
      folder_name: 'Tour',
      tags: ['live'],
      notes: 'Encore',
    })
    favoriteServiceMocks.getSummary.mockResolvedValue({ total: 1 })
    expect(await store.restoreFavorite(original)).toEqual({ success: true })
    expect(favoriteServiceMocks.create).toHaveBeenCalledWith(postId(1), {
      folder_name: 'Tour',
      tags: ['live'],
      notes: 'Encore',
    })
    expect(store.items[0]?.post?.title).toBe('Original')
    expect(store.total).toBe(1)
    expect(await store.checkFavorited(postId(1))).toBe(true)
  })

  it('does not repopulate private state after an account reset during undo', async () => {
    const store = useFavoritesStore()
    let resolve!: (value: unknown) => void
    favoriteServiceMocks.create.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    const promise = store.restoreFavorite({
      id: postId(10),
      post_id: postId(1),
      created_at: '2026-11-07',
    } as FavoriteResponse)
    store.$reset()
    resolve({ id: postId(11), post_id: postId(1) })
    expect(await promise).toEqual({ success: false })
    expect(store.items).toEqual([])
    expect(favoriteServiceMocks.getSummary).not.toHaveBeenCalled()
  })

  it('keeps a failed undo removed and respects an active folder filter', async () => {
    const store = useFavoritesStore()
    const original = {
      id: postId(10),
      post_id: postId(1),
      created_at: '2026-11-07',
      folder_name: 'Tour',
    } as FavoriteResponse
    favoriteServiceMocks.create.mockRejectedValueOnce(new Error('offline'))
    expect(await store.restoreFavorite(original)).toEqual({ success: false })
    expect(store.items).toEqual([])
    store.currentFolder = 'Other'
    favoriteServiceMocks.create.mockResolvedValue(original)
    favoriteServiceMocks.getSummary.mockResolvedValue({ total: 1 })
    expect(await store.restoreFavorite(original)).toEqual({ success: true })
    expect(store.items).toEqual([])
    expect(store.total).toBe(1)
  })
})
