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

  it('shares a pending favorite creation across card and dialog without counting it twice', async () => {
    const store = useFavoritesStore()
    store.total = 4
    const id = '019abcde-0000-7000-8000-000000000001'
    const receipt = { id: postId(11), post_id: id, created_at: '2026-12-27' }
    const pending = Promise.withResolvers<typeof receipt>()
    favoriteServiceMocks.create.mockReturnValue(pending.promise)

    const card = store.addFavorite(id, undefined, { skipErrorToast: true })
    const dialog = store.addFavorite(id, undefined, { skipErrorToast: true })
    const alias = store.addFavorite(id.toUpperCase())
    pending.resolve(receipt)
    const results = await Promise.all([card, dialog, alias])
    expect(results).toEqual(Array(3).fill({ success: true, data: receipt }))
    expect(favoriteServiceMocks.create).toHaveBeenCalledExactlyOnceWith(id, undefined, {
      skipErrorToast: true,
    })
    expect(store.total).toBe(5)
    expect(store.items).toEqual([receipt])
    expect(await store.checkFavorited(id)).toBe(true)
    expect(await store.checkFavorited(id.toUpperCase())).toBe(true)
    expect(favoriteServiceMocks.check).not.toHaveBeenCalled()
  })

  it('keeps older checks and removals aligned with a mixed-case post id', async () => {
    const store = useFavoritesStore()
    const id = '019abcde-0000-7000-8000-000000000001'
    const receipt = { id: postId(11), post_id: id, created_at: '2026-12-27' }
    const older = Promise.withResolvers<{ is_favorited: boolean }>()
    favoriteServiceMocks.check.mockReturnValueOnce(older.promise)
    favoriteServiceMocks.create.mockResolvedValueOnce(receipt)
    favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(receipt)

    const check = store.checkFavorited(id)
    expect((await store.addFavorite(id.toUpperCase())).success).toBe(true)
    older.resolve({ is_favorited: false })
    expect(await check).toBe(true)
    expect(await store.checkFavorited(id)).toBe(true)

    expect((await store.removeFavoriteByPostId(id.toUpperCase())).success).toBe(true)
    expect(store.items).toEqual([])
    expect(await store.checkFavorited(id)).toBe(false)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(1)
  })

  it('does not count a creation twice when a refreshed list already has its receipt', async () => {
    const store = useFavoritesStore()
    const receipt = { id: postId(11), post_id: postId(1), created_at: '2026-12-27' }
    const pending = Promise.withResolvers<typeof receipt>()
    favoriteServiceMocks.create.mockReturnValueOnce(pending.promise)
    favoriteServiceMocks.list.mockResolvedValueOnce({ items: [receipt], has_more: false })
    favoriteServiceMocks.getSummary.mockResolvedValueOnce({ total: 1 })
    const request = store.addFavorite(postId(1))
    await store.fetchFavorites(true)
    pending.resolve(receipt)
    expect(await request).toEqual({ success: true, data: receipt })
    expect(store.items).toEqual([receipt])
    expect(store.total).toBe(1)
  })

  it('keeps a new creation pending when the previous session settles for the same post', async () => {
    const store = useFavoritesStore()
    const id = postId(1)
    const receipt = { id: postId(12), post_id: id, created_at: '2026-12-27' }
    const old = Promise.withResolvers<typeof receipt>()
    const current = Promise.withResolvers<typeof receipt>()
    favoriteServiceMocks.create.mockReturnValueOnce(old.promise).mockReturnValue(current.promise)

    const stale = store.addFavorite(id)
    store.$reset()
    store.total = 0
    const card = store.addFavorite(id)
    old.resolve({ ...receipt, id: postId(11) })
    expect(await stale).toEqual({ success: false })
    expect(store.items).toEqual([])
    const dialog = store.addFavorite(id)
    current.resolve(receipt)
    expect(await Promise.all([card, dialog])).toEqual(
      Array(2).fill({ success: true, data: receipt })
    )
    expect(favoriteServiceMocks.create).toHaveBeenCalledTimes(2)
    expect(store.items).toEqual([receipt])
    expect(store.total).toBe(1)
  })

  it('shares failures only for matching creation payloads and allows a later retry', async () => {
    const store = useFavoritesStore()
    const pending = Promise.withResolvers<never>()
    favoriteServiceMocks.create.mockReturnValue(pending.promise)
    const options = { folder_name: 'Tour', notes: 'One' }
    const requests = [
      store.addFavorite(postId(1), options),
      store.addFavorite(postId(1), { notes: 'One', folder_name: 'Tour' }),
      store.addFavorite(postId(1), { folder_name: 'Show', notes: 'One' }),
      store.addFavorite(postId(1), { folder_name: 'Tour', notes: 'Two' }),
      store.addFavorite(postId(2), options),
    ]
    pending.reject(new Error('offline'))
    expect(await Promise.all(requests)).toEqual(
      Array(requests.length).fill({ success: false, error: 'favorite.error.addFailed' })
    )
    expect(favoriteServiceMocks.create.mock.calls).toEqual([
      [postId(1), options],
      [postId(1), { folder_name: 'Show', notes: 'One' }],
      [postId(1), { folder_name: 'Tour', notes: 'Two' }],
      [postId(2), options],
    ])
    expect(store.items).toEqual([])
    const receipt = { id: postId(11), post_id: postId(1), created_at: '2026-12-27' }
    favoriteServiceMocks.create.mockResolvedValueOnce(receipt)
    const retry = await store.addFavorite(postId(1), options)
    expect(retry).toEqual({ success: true, data: receipt })
    expect(store.items).toEqual([receipt])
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
