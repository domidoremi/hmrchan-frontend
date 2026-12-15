import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useFavoritesStore } from '../favorites'
import { useSettingsStore } from '../settings'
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

  it.each([null, ' ', 'page-2+/='])(
    'preserves the last valid cursor for retry when the next cursor is unusable (%j)',
    async (next_cursor) => {
      const store = useFavoritesStore()
      const first = { id: postId(10), post_id: postId(1), created_at: '2026-11-07' }
      const second = { ...first, id: postId(20), post_id: postId(2) }
      const third = { ...first, id: postId(30), post_id: postId(3) }
      favoriteServiceMocks.list
        .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'page-2+/=' })
        .mockResolvedValueOnce({ items: [second], has_more: true, next_cursor: 'page-3' })
        .mockResolvedValueOnce({ items: [third], has_more: true, next_cursor })
        .mockResolvedValueOnce({ items: [third], has_more: false })
      favoriteServiceMocks.getSummary.mockResolvedValue({ total: 3 })

      expect(await store.fetchFavorites(true)).toBe(true)
      expect(await store.loadMore()).toBe(true)
      expect(await store.loadMore()).toBe(false)
      expect(store.error).toBe('favorite.error.fetchFailed')
      expect(store.items).toEqual([first, second])
      expect(store.hasMore).toBe(true)
      expect(await store.loadMore()).toBe(true)
      expect(favoriteServiceMocks.list.mock.calls.map(([params]) => params.cursor)).toEqual([
        null,
        'page-2+/=',
        'page-3',
        'page-3',
      ])
      expect(store.items).toEqual([first, second, third])
      expect(store.error).toBeNull()
      expect(store.hasMore).toBe(false)
    }
  )

  it('keeps the first copy of overlapping favorites and accepts reused cursors on refresh', async () => {
    const store = useFavoritesStore()
    const first = { id: postId(10), post_id: postId(1), created_at: '2026-11-07' }
    const second = { ...first, id: postId(20), post_id: postId(2) }
    const newer = { ...first, notes: 'Updated' }
    favoriteServiceMocks.list
      .mockResolvedValueOnce({ items: [first, newer], has_more: true, next_cursor: 'page-2' })
      .mockResolvedValueOnce({
        items: [newer, second, second],
        has_more: true,
        next_cursor: 'page-3',
      })
      .mockResolvedValueOnce({ items: [newer], has_more: true, next_cursor: 'page-2' })
      .mockResolvedValueOnce({ items: [second], has_more: true, next_cursor: 'page-3' })
    favoriteServiceMocks.getSummary.mockResolvedValue({ total: 3 })

    await store.fetchFavorites(true)
    expect(store.items).toEqual([first])
    await store.loadMore()
    expect(store.items).toEqual([first, second])
    expect(await store.fetchFavorites(true)).toBe(true)
    expect(await store.loadMore()).toBe(true)
    expect(store.items).toEqual([newer, second])
  })

  it('restarts an initial favorites request when the preferred page size changes', async () => {
    const store = useFavoritesStore()
    const settings = useSettingsStore()
    const initialPage = Promise.withResolvers<{
      items: FavoriteResponse[]
      has_more: boolean
      next_cursor: string | null
    }>()
    const refreshedPage = Promise.withResolvers<{
      items: FavoriteResponse[]
      has_more: boolean
      next_cursor: string | null
    }>()
    const favorite = {
      id: postId(10),
      post_id: postId(1),
      created_at: '2026-11-07',
    } as FavoriteResponse
    favoriteServiceMocks.list
      .mockReturnValueOnce(initialPage.promise)
      .mockReturnValueOnce(refreshedPage.promise)

    const initialRequest = store.fetchFavorites(true)
    const initialSignal = favoriteServiceMocks.list.mock.calls[0]?.[1]?.signal as
      AbortSignal | undefined
    expect(favoriteServiceMocks.list.mock.calls[0]?.[0]).toMatchObject({ limit: 20, cursor: null })

    settings.settings.postsPerPage = 30
    await nextTick()

    const refreshedSignal = favoriteServiceMocks.list.mock.calls[1]?.[1]?.signal as
      AbortSignal | undefined
    expect(initialSignal?.aborted).toBe(true)
    expect(favoriteServiceMocks.list.mock.calls[1]?.[0]).toMatchObject({ limit: 30, cursor: null })

    refreshedPage.resolve({ items: [favorite], has_more: false, next_cursor: null })
    await vi.waitFor(() => expect(store.items).toEqual([favorite]))
    initialPage.resolve({ items: [], has_more: false, next_cursor: null })
    await initialRequest

    expect(refreshedSignal?.aborted).toBe(false)
    expect(store.items).toEqual([favorite])
  })

  it('distinguishes a failed favorite check from a confirmed absence and retries the failure', async () => {
    const store = useFavoritesStore()
    favoriteServiceMocks.check
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ is_favorited: false })

    const status = store.getFavoriteStatus(postId(1))
    const fallback = store.checkFavorited(postId(1))
    expect(await status).toBeUndefined()
    expect(await fallback).toBe(false)
    expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
    expect(await store.getFavoriteStatus(postId(1))).toBe(false)
    expect(await store.getFavoriteStatus(postId(1))).toBe(false)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(2)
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

  it.each(['add', 'remove'] as const)(
    'keeps the confirmed %s state when an earlier check settles late',
    async (action) => {
      const store = useFavoritesStore()
      let resolveCheck!: (value: { is_favorited: boolean }) => void
      favoriteServiceMocks.check.mockReturnValueOnce(
        new Promise<{ is_favorited: boolean }>((resolve) => {
          resolveCheck = resolve
        })
      )
      favoriteServiceMocks.create.mockResolvedValueOnce({
        id: postId(10),
        post_id: postId(1),
        created_at: '2026-12-12',
      })
      favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(undefined)

      const check = store.checkFavorited(postId(1))
      const duplicateCheck = store.checkFavorited(postId(1))
      await Promise.resolve()
      expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(1)

      const confirmed =
        action === 'add'
          ? await store.addFavorite(postId(1))
          : await store.removeFavoriteByPostId(postId(1))
      expect(confirmed.success).toBe(true)

      resolveCheck({ is_favorited: action === 'remove' })
      await expect(Promise.all([check, duplicateCheck])).resolves.toEqual([
        action === 'add',
        action === 'add',
      ])
      expect(await store.checkFavorited(postId(1))).toBe(action === 'add')
      expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(1)
    }
  )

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

  it.each([
    ['add', 'resolve', 8],
    ['remove', 'reject', 6],
  ] as const)(
    'preserves the confirmed total after %s when the earlier summary %s',
    async (action, outcome, expectedTotal) => {
      const store = useFavoritesStore()
      const favorite = {
        id: postId(10),
        post_id: postId(1),
        created_at: '2026-11-07',
      } as FavoriteResponse
      const pendingSummary = Promise.withResolvers<{ total: number }>()
      store.total = 7
      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [favorite],
        has_more: false,
        next_cursor: null,
      })
      favoriteServiceMocks.getSummary.mockReturnValueOnce(pendingSummary.promise)
      expect(await store.fetchFavorites(true)).toBe(true)

      let succeeded: boolean
      if (action === 'add') {
        favoriteServiceMocks.create.mockResolvedValueOnce({
          ...favorite,
          id: postId(20),
          post_id: postId(2),
        })
        succeeded = (await store.addFavorite(postId(2))).success
      } else {
        favoriteServiceMocks.remove.mockResolvedValueOnce(undefined)
        succeeded = (await store.removeFavorite(favorite.id)).success
      }
      expect(succeeded).toBe(true)
      expect(store.total).toBe(expectedTotal)

      if (outcome === 'resolve') pendingSummary.resolve({ total: 7 })
      else pendingSummary.reject(new Error('Summary unavailable'))
      await pendingSummary.promise.catch(() => undefined)
      await nextTick()

      expect(store.total).toBe(expectedTotal)
    }
  )

  it('keeps the newer undo summary when an earlier refresh finishes later', async () => {
    const store = useFavoritesStore()
    const favorite = {
      id: postId(10),
      post_id: postId(1),
      created_at: '2026-11-07',
    } as FavoriteResponse
    const original = {
      ...favorite,
      id: postId(20),
      post_id: postId(2),
    } as FavoriteResponse
    const oldSummary = Promise.withResolvers<{ total: number }>()
    const undoSummary = Promise.withResolvers<{ total: number }>()
    store.items = [favorite]
    store.total = 7
    favoriteServiceMocks.list.mockResolvedValueOnce({
      items: [favorite],
      has_more: false,
      next_cursor: null,
    })
    favoriteServiceMocks.getSummary
      .mockReturnValueOnce(oldSummary.promise)
      .mockReturnValueOnce(undoSummary.promise)
    expect(await store.fetchFavorites(true)).toBe(true)

    favoriteServiceMocks.create.mockResolvedValueOnce({
      ...original,
      id: postId(30),
    })
    const restoring = store.restoreFavorite(original)
    await Promise.resolve()
    expect(favoriteServiceMocks.getSummary).toHaveBeenCalledTimes(2)

    undoSummary.resolve({ total: 8 })
    expect(await restoring).toEqual({ success: true })
    expect(store.total).toBe(8)
    oldSummary.resolve({ total: 7 })
    await oldSummary.promise
    await nextTick()

    expect(store.total).toBe(8)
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

  it('does not restore a removed favorite from a pending page load', async () => {
    const store = useFavoritesStore()
    const favorite = {
      id: postId(10),
      post_id: postId(1),
      created_at: '2026-11-07',
    } as FavoriteResponse
    const pendingPage = Promise.withResolvers<{
      items: FavoriteResponse[]
      has_more: boolean
      next_cursor: string | null
    }>()
    favoriteServiceMocks.list
      .mockResolvedValueOnce({ items: [favorite], has_more: true, next_cursor: 'cursor-2' })
      .mockReturnValueOnce(pendingPage.promise)
    favoriteServiceMocks.getSummary.mockResolvedValue({ total: 1 })
    favoriteServiceMocks.remove.mockResolvedValue(undefined)

    await store.fetchFavorites(true)
    const pendingLoad = store.loadMore()
    expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(2)

    const pendingPageSignal = favoriteServiceMocks.list.mock.calls[1]?.[1]?.signal as
      AbortSignal | undefined
    expect(await store.removeFavorite(favorite.id)).toEqual({ success: true })

    pendingPage.resolve({ items: [favorite], has_more: false, next_cursor: null })
    await pendingLoad

    expect(store.items).toEqual([])
    expect(pendingPageSignal?.aborted).toBe(true)
  })

  it('does not restore a removed post favorite from a pending page load', async () => {
    const store = useFavoritesStore()
    const favorite = {
      id: postId(10),
      post_id: postId(1),
      created_at: '2026-11-07',
    } as FavoriteResponse
    const pendingPage = Promise.withResolvers<{
      items: FavoriteResponse[]
      has_more: boolean
      next_cursor: string | null
    }>()
    favoriteServiceMocks.list
      .mockResolvedValueOnce({ items: [favorite], has_more: true, next_cursor: 'cursor-2' })
      .mockReturnValueOnce(pendingPage.promise)
    favoriteServiceMocks.getSummary.mockResolvedValue({ total: 1 })
    favoriteServiceMocks.removeByPostId.mockResolvedValue(undefined)

    await store.fetchFavorites(true)
    const pendingLoad = store.loadMore()
    expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(2)

    const pendingPageSignal = favoriteServiceMocks.list.mock.calls[1]?.[1]?.signal as
      AbortSignal | undefined
    expect(await store.removeFavoriteByPostId(favorite.post_id)).toEqual({ success: true })

    pendingPage.resolve({ items: [favorite], has_more: false, next_cursor: null })
    expect(await pendingLoad).toBe(false)

    expect(store.items).toEqual([])
    expect(pendingPageSignal?.aborted).toBe(true)
    expect(store.error).toBeNull()
    expect(store.nextCursor).toBe('cursor-2')
  })
})
