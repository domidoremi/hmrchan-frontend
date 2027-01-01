import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useFavoritesStore } from '../favorites'
import { useSettingsStore } from '../settings'
import type { CursorCollectionResponse } from '@/api/client'
import type { FavoriteResponse } from '@/api/favoriteService'
import { assertUuidV7String } from '@/types/publicId'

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

const postId = (index: number) =>
  assertUuidV7String(`01900000-0000-7000-8000-${String(index).padStart(12, '0')}`)

describe('favorites store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    for (const mock of Object.values(favoriteServiceMocks)) {
      mock.mockReset()
    }
  })

  it('matches only unnamed favorites and the selected tag while refreshing or confirming a save', async () => {
    const store = useFavoritesStore()
    const rows = [null, '', ' ', 'Stage', null].map((folder_name, index) => ({
      id: postId(index + 1),
      post_id: postId(index + 11),
      folder_name,
      tags: [index === 4 ? 'other' : 'live'],
      created_at: '2026-11-07',
    }))
    store.items = rows
    store.setFilter({ folder: '', tag: 'live' }, false)
    expect(store.items).toEqual(rows.slice(0, 2))
    const saved = { ...rows[0]!, id: postId(30), post_id: postId(31) }
    favoriteServiceMocks.create.mockResolvedValueOnce(saved)
    await store.addFavorite(saved.post_id)
    expect(store.items[0]).toEqual(saved)
    favoriteServiceMocks.update.mockResolvedValueOnce({ ...saved, folder_name: ' ' })
    await store.updateFavorite(saved.id, { folder_name: ' ' })
    expect(store.items).toEqual(rows.slice(0, 2))
  })

  it('deduplicates legacy and mixed-case rows without confusing favorite IDs with post IDs', async () => {
    const store = useFavoritesStore()
    const id = assertUuidV7String('019abcde-0000-7000-8000-000000000001')
    const legacy = {
      post: { id, title: 'Legacy summary' },
      created_at: '2026-11-07',
    } as unknown as FavoriteResponse
    const receipt = { id, post_id: postId(2), created_at: '2026-11-07' }
    favoriteServiceMocks.list.mockResolvedValueOnce({
      items: [
        legacy,
        { ...legacy, post: { ...legacy.post, id: id.toUpperCase() } },
        receipt,
        { ...receipt, id: id.toUpperCase() },
      ],
      has_more: false,
    })

    expect(await store.fetchFavorites(true)).toBe(true)
    expect(store.items).toEqual([{ ...legacy, post_id: id }, receipt])
    expect(await store.getFavoriteStatus(id.toUpperCase())).toBe(true)
    expect(favoriteServiceMocks.check).not.toHaveBeenCalled()
  })

  it('preserves the current page and cursor when a legacy row has no usable post identity', async () => {
    const store = useFavoritesStore()
    const first = { id: postId(10), post_id: postId(1), created_at: '2026-11-07' }
    const second = { ...first, id: postId(20), post_id: postId(2) }
    favoriteServiceMocks.list
      .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'page-2' })
      .mockResolvedValueOnce({
        items: [{ id: postId(20), created_at: '2026-11-07' }],
        has_more: true,
        next_cursor: 'page-3',
      })
      .mockResolvedValueOnce({ items: [second], has_more: false })

    expect(await store.fetchFavorites(true)).toBe(true)
    expect(await store.loadMore()).toBe(false)
    expect(store.items).toEqual([first])
    expect(store.nextCursor).toBe('page-2')
    expect(store.hasPaginationError).toBe(true)
    expect(await store.loadMore()).toBe(true)
    expect(favoriteServiceMocks.list.mock.calls.map(([params]) => params.cursor)).toEqual([
      null,
      'page-2',
      'page-2',
    ])
    expect(store.items).toEqual([first, second])
  })

  it('keeps a loaded favorite known on check failure without treating a partial-list absence as false', async () => {
    const store = useFavoritesStore()
    const id = assertUuidV7String('019abcde-0000-7000-8000-000000000001')
    store.items = [{ id: postId(10), post_id: id, created_at: '2026-11-07' }]
    store.nextCursor = 'page-2'
    favoriteServiceMocks.check.mockRejectedValue(new Error('Offline'))

    expect(await store.getFavoriteStatus(id.toUpperCase())).toBe(true)
    expect(await store.getFavoriteStatus(postId(2))).toBeUndefined()
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(2)
  })

  it.each(['check', 'confirmation'] as const)(
    'does not replace a newer %s with an older list snapshot',
    async (statusSource) => {
      const store = useFavoritesStore()
      const favorite = { id: postId(10), post_id: postId(1), created_at: '2026-11-07' }
      const page = Promise.withResolvers<{ items: FavoriteResponse[]; has_more: boolean }>()
      favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
      favoriteServiceMocks.check.mockResolvedValueOnce({ is_favorited: false })
      const reading = store.fetchFavorites(true)
      if (statusSource === 'check') {
        await store.getFavoriteStatus(favorite.post_id)
      } else {
        store.setKnownFavoriteStatus(favorite.post_id, false)
      }
      expect(await store.getFavoriteStatus(favorite.post_id)).toBe(false)
      page.resolve({ items: [favorite], has_more: false })

      expect(await reading).toBe(true)
      expect(await store.getFavoriteStatus(favorite.post_id)).toBe(false)
      expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(statusSource === 'check' ? 1 : 0)
    }
  )

  it('shares concurrent favorite-ID removals across UUID spellings and subtracts once', async () => {
    const store = useFavoritesStore()
    const id = assertUuidV7String('019abcde-0000-7000-8000-000000000001')
    const favorite = { id, post_id: postId(1), created_at: '2026-11-07' }
    const pending = Promise.withResolvers<void>()
    store.items = [favorite]
    store.total = 4
    favoriteServiceMocks.remove.mockReturnValueOnce(pending.promise)

    const first = store.removeFavorite(id)
    const alias = store.removeFavorite(id.toUpperCase())
    pending.resolve()
    expect(await Promise.all([first, alias])).toEqual([{ success: true }, { success: true }])
    expect(favoriteServiceMocks.remove).toHaveBeenCalledExactlyOnceWith(id)
    expect(store.items).toEqual([])
    expect(store.total).toBe(3)
    expect(await store.getFavoriteStatus(favorite.post_id)).toBe(false)
  })

  it('merges a metadata-only patch without losing the post, tags or unrelated fields', async () => {
    const store = useFavoritesStore()
    const row = {
      id: postId(1),
      post_id: postId(2),
      post: { id: postId(2), title: 'Favorite' },
      created_at: '2026-11-07',
      folder_name: 'Live',
      tags: ['tour'],
      notes: 'Old',
    }
    store.items = [row]
    const receipt = { id: row.id, created_at: row.created_at, notes: 'Server value' }
    favoriteServiceMocks.update.mockResolvedValueOnce(receipt)
    const feedback = { skipErrorToast: true, idempotencyKey: 'edit-1' }
    const result = await store.updateFavorite(row.id, { notes: 'New' }, feedback)
    expect(result.success).toBe(true)
    expect(favoriteServiceMocks.update).toHaveBeenCalledExactlyOnceWith(
      row.id,
      { notes: 'New' },
      feedback
    )
    expect(store.items).toEqual([{ ...row, notes: 'Server value' }])
  })

  it('moves a favorite out of the selected folder without losing the next cursor or changing the global count', async () => {
    const store = useFavoritesStore()
    const row = { id: postId(1), post_id: postId(2), created_at: '2026-11-07', folder_name: 'Live' }
    store.items = [row]
    store.setFilter({ folder: 'Live' }, false)
    store.nextCursor = 'page-2'
    store.total = 12
    favoriteServiceMocks.update.mockResolvedValueOnce({ id: row.id, created_at: row.created_at })
    expect((await store.updateFavorite(row.id, { folder_name: null })).success).toBe(true)
    expect(store.items).toEqual([])
    expect(store.nextCursor).toBe('page-2')
    expect(store.total).toBe(12)
  })

  it('rejects an update that changes the saved post identity', async () => {
    const store = useFavoritesStore()
    const favorite = { id: postId(10), post_id: postId(1), created_at: '2026-11-07' }
    store.items = [favorite]
    favoriteServiceMocks.update.mockResolvedValueOnce({ ...favorite, post_id: postId(2) })

    expect(await store.updateFavorite(favorite.id, { notes: 'Edited' })).toEqual({
      success: false,
      error: 'favorite.error.updateFailed',
    })
    expect(store.items).toEqual([favorite])
  })

  it.each([false, true])(
    'preserves response-omitted metadata while respecting explicit nulls: %s',
    async (clear) => {
      const store = useFavoritesStore()
      const id = assertUuidV7String('019abcde-0000-7000-8000-000000000001')
      const savedPostId = assertUuidV7String('019abcde-0000-7000-8000-000000000002')
      const favorite = {
        id,
        post_id: savedPostId,
        created_at: '2026-11-07',
        notes: 'Saved note',
        tags: ['saved'],
        post: { id: savedPostId, title: 'Saved summary' },
      }
      const response = {
        id: assertUuidV7String(id.toUpperCase()),
        post_id: assertUuidV7String(savedPostId.toUpperCase()),
        created_at: favorite.created_at,
        folder_name: 'Moved',
        ...(clear ? { notes: null, tags: null } : {}),
      }
      store.items = [favorite]
      favoriteServiceMocks.update.mockResolvedValueOnce(response)

      const data = { folder_name: 'Moved', ...(clear ? { notes: null } : {}) }
      expect((await store.updateFavorite(id.toUpperCase(), data)).success).toBe(true)
      expect(store.items).toEqual([
        {
          ...favorite,
          folder_name: 'Moved',
          ...(clear ? { notes: null, tags: null } : {}),
        },
      ])
      expect(favoriteServiceMocks.update).toHaveBeenCalledExactlyOnceWith(id.toUpperCase(), data)
    }
  )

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
      expect(store.hasPaginationError).toBe(true)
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
      expect(store.hasPaginationError).toBe(false)
      expect(store.hasMore).toBe(false)
    }
  )

  describe.each(['add', 'restore'] as const)('confirmed %s metadata', (action) => {
    it.each([
      { folder: 'Archive', tag: 'live', visible: false },
      { folder: 'Tour', tag: 'studio', visible: false },
      { folder: 'Tour', tag: 'live', visible: true },
    ])(
      'keeps the latest folder and tag when an older continuation arrives ($folder, $tag)',
      async ({ folder, tag, visible }) => {
        const store = useFavoritesStore()
        const oldRow: FavoriteResponse = {
          id: postId(10),
          post_id: postId(1),
          created_at: '2026-11-07',
          folder_name: 'Tour',
          tags: ['live'],
        }
        const retained: FavoriteResponse = { ...oldRow, id: postId(20), post_id: postId(2) }
        const confirmed = { ...oldRow, folder_name: folder, tags: [tag] }
        store.items = [retained]
        store.total = 1
        store.nextCursor = 'page-2'
        const created = Promise.withResolvers<FavoriteResponse>()
        favoriteServiceMocks.create.mockReturnValueOnce(created.promise)
        favoriteServiceMocks.getSummary.mockResolvedValue({ total: 2 })
        const writing =
          action === 'add' ? store.addFavorite(confirmed.post_id) : store.restoreFavorite(oldRow)
        store.currentFolder = 'Tour'
        store.currentTag = 'live'
        const page = Promise.withResolvers<CursorCollectionResponse<FavoriteResponse>>()
        favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
        const loading = store.loadMore()

        created.resolve(confirmed)
        expect(await writing).toMatchObject({ success: true })
        const expected = visible ? [confirmed, retained] : [retained]
        expect(store.items).toEqual(expected)
        expect(store.total).toBe(2)
        expect(await store.getFavoriteStatus(confirmed.post_id)).toBe(true)
        expect(favoriteServiceMocks.check).not.toHaveBeenCalled()

        page.resolve({ items: [oldRow], next_cursor: null, has_more: false })
        expect(await loading).toBe(true)
        expect(store.items).toEqual(expected)
      }
    )
  })

  it.each(['folder', 'tag'] as const)(
    'invalidates mismatched rows and pagination before a new %s filter settles',
    async (filter) => {
      const store = useFavoritesStore()
      const previous = {
        id: postId(10),
        post_id: postId(1),
        created_at: '2026-11-07',
        folder_name: 'Other',
        tags: ['other'],
      } as FavoriteResponse
      const matching = {
        ...previous,
        id: postId(20),
        post_id: postId(2),
        folder_name: 'Selected',
        tags: ['selected'],
      }
      const filteredPage = Promise.withResolvers<{
        items: FavoriteResponse[]
        has_more: boolean
        next_cursor: string | null
      }>()
      favoriteServiceMocks.list
        .mockResolvedValueOnce({
          items: [previous, matching],
          has_more: true,
          next_cursor: 'previous-page-2',
        })
        .mockReturnValueOnce(filteredPage.promise)
      favoriteServiceMocks.getSummary.mockResolvedValue({ total: 2 })
      await store.fetchFavorites(true)

      store.setFilter(filter === 'folder' ? { folder: 'Selected' } : { tag: 'selected' })
      expect(store.items).toEqual([matching])
      expect(store.nextCursor).toBeNull()
      expect(store.hasMore).toBe(false)
      expect(store.isLoading).toBe(true)

      filteredPage.reject(new Error('Filter unavailable'))
      await filteredPage.promise.catch(() => undefined)
      await nextTick()
      expect(store.items).toEqual([matching])
      expect(store.error).toBe('favorite.error.fetchFailed')
      expect(store.hasPaginationError).toBe(false)
      expect(await store.loadMore()).toBe(false)
      expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(2)

      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [matching],
        has_more: true,
        next_cursor: 'previous-page-2',
      })
      expect(await store.fetchFavorites(true)).toBe(true)
      expect(favoriteServiceMocks.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          cursor: null,
          ...(filter === 'folder' ? { folder_name: 'Selected' } : { tag: 'selected' }),
        }),
        expect.any(Object)
      )
      expect(store.nextCursor).toBe('previous-page-2')
      expect(store.hasMore).toBe(true)
      expect(store.error).toBeNull()
    }
  )

  it('preserves the current feed and retry cursor when filters do not change', async () => {
    const store = useFavoritesStore()
    const first = { id: postId(10), post_id: postId(1), created_at: '2026-11-07' }
    const second = { ...first, id: postId(20), post_id: postId(2) }
    favoriteServiceMocks.list
      .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'page-2' })
      .mockRejectedValueOnce(new Error('Refresh unavailable'))
      .mockResolvedValueOnce({ items: [second], has_more: false })
    favoriteServiceMocks.getSummary.mockResolvedValue({ total: 2 })
    await store.fetchFavorites(true)

    store.setFilter({})
    expect(store.items).toEqual([first])
    expect(store.nextCursor).toBe('page-2')
    await nextTick()
    expect(store.error).toBe('favorite.error.fetchFailed')
    expect(await store.loadMore()).toBe(true)
    expect(favoriteServiceMocks.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'page-2' }),
      expect.any(Object)
    )
    expect(store.items).toEqual([first, second])
  })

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

  it.each(['before', 'after'] as const)(
    'keeps the total unknown when the summary fails %s loading another page',
    async (failureTiming) => {
      const store = useFavoritesStore()
      const first = { id: postId(10), post_id: postId(1), created_at: '2026-11-07' }
      const second = { ...first, id: postId(20), post_id: postId(2) }
      const summary = Promise.withResolvers<{ total: number }>()
      favoriteServiceMocks.list
        .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'page-2' })
        .mockResolvedValueOnce({ items: [second], has_more: false })
      favoriteServiceMocks.getSummary.mockReturnValueOnce(summary.promise)

      const rejectSummary = async () => {
        summary.reject(new Error('Summary unavailable'))
        await summary.promise.catch(() => undefined)
      }

      expect(await store.fetchFavorites(true)).toBe(true)
      if (failureTiming === 'before') await rejectSummary()
      expect(await store.loadMore()).toBe(true)
      if (failureTiming === 'after') await rejectSummary()

      expect(store.items).toEqual([first, second])
      expect(store.total).toBeNull()
      expect(store.hasMore).toBe(false)
      expect(store.error).toBeNull()
      expect(favoriteServiceMocks.list.mock.calls.map(([params]) => params.cursor)).toEqual([
        null,
        'page-2',
      ])
      expect(favoriteServiceMocks.getSummary).toHaveBeenCalledWith({ skipErrorToast: true })
    }
  )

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
    const fallback = store.getFavoriteStatus(postId(1))
    expect(await status).toBeUndefined()
    expect(await fallback).toBeUndefined()
    expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
    expect(await store.getFavoriteStatus(postId(1))).toBe(false)
    expect(await store.getFavoriteStatus(postId(1))).toBe(false)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(2)
  })

  it('replaces a cached absence only for posts returned by an accepted favorites page', async () => {
    const store = useFavoritesStore()
    const item = { id: postId(10), post_id: postId(1), created_at: '2026-11-07' }
    favoriteServiceMocks.check
      .mockResolvedValueOnce({ is_favorited: false })
      .mockResolvedValueOnce({ is_favorited: true })
    favoriteServiceMocks.list
      .mockResolvedValueOnce({ items: [item], has_more: true, next_cursor: null })
      .mockResolvedValueOnce({ items: [item], has_more: false })

    expect(await store.getFavoriteStatus(item.post_id)).toBe(false)
    expect(await store.getFavoriteStatus(postId(2))).toBe(true)
    expect(await store.fetchFavorites(true)).toBe(false)
    expect(await store.getFavoriteStatus(item.post_id)).toBe(false)

    expect(await store.fetchFavorites(true)).toBe(true)
    expect(await store.getFavoriteStatus(item.post_id)).toBe(true)
    expect(await store.getFavoriteStatus(postId(2))).toBe(true)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(2)
  })

  it('ignores a stale negative check after the next page confirms a favorite', async () => {
    const store = useFavoritesStore()
    const first = { id: postId(10), post_id: postId(1), created_at: '2026-11-07' }
    const second = { ...first, id: postId(20), post_id: postId(2) }
    const pending = Promise.withResolvers<{ is_favorited: boolean }>()
    favoriteServiceMocks.check.mockReturnValueOnce(pending.promise)
    favoriteServiceMocks.list
      .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'page-2' })
      .mockResolvedValueOnce({ items: [second], has_more: false })

    expect(await store.fetchFavorites(true)).toBe(true)
    const check = store.getFavoriteStatus(second.post_id)
    await Promise.resolve()
    expect(favoriteServiceMocks.check).toHaveBeenCalledExactlyOnceWith(second.post_id)
    expect(await store.loadMore()).toBe(true)
    pending.resolve({ is_favorited: false })

    expect(await check).toBe(true)
    expect(await store.getFavoriteStatus(second.post_id)).toBe(true)
    expect(await store.getFavoriteStatus(first.post_id)).toBe(true)
    expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
  })

  it('does not turn an invalid post ID from a list into a confirmed favorite', async () => {
    const store = useFavoritesStore()
    favoriteServiceMocks.list.mockResolvedValueOnce({
      items: [{ id: postId(10), post_id: 'invalid', created_at: '2026-11-07' }],
      has_more: false,
    })

    await store.fetchFavorites(true)
    expect(await store.getFavoriteStatus('invalid')).toBeUndefined()
    expect(favoriteServiceMocks.check).not.toHaveBeenCalled()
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
    const read = () => store.getFavoriteStatus(id)
    const first = read()
    const second = store.getFavoriteStatus(id.toUpperCase())
    check.reject(new Error('offline'))
    expect(await Promise.all([first, second])).toEqual([undefined, undefined])
    expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
    expect(await read()).toBeUndefined()
    expect(await read()).toBe(true)
    expect(await store.checkFavorited(id.toUpperCase())).toBe(true)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(3)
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
      const favorite = {
        id: postId(10),
        post_id: postId(1),
        created_at: '2026-12-12',
      }
      favoriteServiceMocks.create.mockResolvedValueOnce(favorite)
      favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(favorite)

      const check = store.getFavoriteStatus(postId(1))
      const duplicateCheck = store.getFavoriteStatus(postId(1))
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

  describe('overlapping favorite actions on a card and its detail', () => {
    const favorite = {
      id: assertUuidV7String(postId(10)),
      post_id: assertUuidV7String(postId(1)),
      created_at: '2026-11-07',
    }
    const id = favorite.post_id

    it('reconciles a stale favorite without decrementing a total that may already exclude it', async () => {
      const store = useFavoritesStore()
      const other = { ...favorite, id: postId(20), post_id: postId(2) }
      favoriteServiceMocks.list.mockResolvedValueOnce({ items: [favorite, other], has_more: false })
      favoriteServiceMocks.getSummary.mockResolvedValueOnce({ total: 1 })
      await store.fetchFavorites(true)
      expect(await store.getFavoriteStatus(id)).toBe(true)
      const summary = Promise.withResolvers<{ total: number }>()
      favoriteServiceMocks.getSummary.mockReturnValueOnce(summary.promise)
      favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(undefined)

      expect(await store.removeFavoriteByPostId(id)).toEqual({ success: true })
      expect(store.items).toEqual([other])
      expect(await store.getFavoriteStatus(id)).toBe(false)
      expect(store.total).toBe(1)
      summary.resolve({ total: 1 })
      await summary.promise
      expect(store.total).toBe(1)
      expect(favoriteServiceMocks.getSummary).toHaveBeenCalledTimes(2)
    })

    it('offers undo with the removed record instead of stale local metadata', async () => {
      const store = useFavoritesStore()
      store.items = [{ ...favorite, notes: 'Old', tags: ['old'] }]
      const removed = { ...favorite, notes: 'New', tags: ['live'], folder_name: 'Tour' }
      favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(removed)
      expect(await store.removeFavoriteByPostId(id)).toEqual({ success: true, data: removed })
      expect(store.items).toEqual([])
    })

    it.each(['add', 'remove'] as const)(
      'shares the %s request and waits for confirmation before returning status',
      async (action) => {
        const store = useFavoritesStore()
        const adding = action === 'add'
        const service = adding ? favoriteServiceMocks.create : favoriteServiceMocks.removeByPostId
        const submit = () => (adding ? store.addFavorite(id) : store.removeFavoriteByPostId(id))
        const response = Promise.withResolvers<typeof favorite>()
        service.mockReturnValue(response.promise)
        favoriteServiceMocks.check.mockResolvedValue({ is_favorited: !adding })
        expect(await store.getFavoriteStatus(id)).toBe(!adding)
        store.total = 7
        store.items = adding ? [] : [favorite]

        const first = submit()
        const repeated = submit()
        const duringWrite = store.getFavoriteStatus(id)
        response.resolve(favorite)
        const results = await Promise.all([first, repeated])
        expect.soft(service).toHaveBeenCalledOnce()
        expect(results[0]?.success).toBe(true)
        expect(results[1]).toEqual(results[0])
        expect.soft(await duringWrite).toBe(adding)
        expect(store.items).toEqual(adding ? [favorite] : [])
        expect(store.total).toBe(adding ? 8 : 6)
        expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
      }
    )

    it('keeps a replacement and its count when undo of an earlier addition is rejected', async () => {
      const store = useFavoritesStore()
      const replacement = { ...favorite, id: assertUuidV7String(postId(20)), notes: 'Keep' }
      store.items = [replacement]
      store.total = 7
      store.setKnownFavoriteStatus(id, true)
      const feedback = { skipErrorToast: true }
      favoriteServiceMocks.removeByPostId.mockRejectedValueOnce(new Error('Favorite changed'))

      const result = await store.removeFavoriteByPostId(id, feedback, favorite.id)
      expect(result.success).toBe(false)
      expect(favoriteServiceMocks.removeByPostId).toHaveBeenCalledExactlyOnceWith(
        id,
        { ...feedback, signal: expect.any(AbortSignal) },
        favorite.id
      )
      expect(store.items).toEqual([replacement])
      expect(store.total).toBe(7)
      expect(await store.getFavoriteStatus(id)).toBe(true)
    })

    it('does not share an undo with an unguarded removal or another undo', async () => {
      const store = useFavoritesStore()
      const pending = Promise.withResolvers<typeof favorite>()
      favoriteServiceMocks.removeByPostId.mockReturnValueOnce(pending.promise)
      const undo = store.removeFavoriteByPostId(id, undefined, favorite.id)
      const removal = store.removeFavoriteByPostId(id)
      const otherId = assertUuidV7String(postId(20))
      const otherUndo = store.removeFavoriteByPostId(id, undefined, otherId)
      pending.resolve(favorite)
      expect(await removal).toEqual({ success: false })
      expect(await otherUndo).toEqual({ success: false })
      expect(await undo).toEqual({ success: true, data: favorite })
      expect(favoriteServiceMocks.removeByPostId).toHaveBeenCalledOnce()
    })

    it('keeps conflicting changes from sharing a restore with metadata', async () => {
      const store = useFavoritesStore()
      const original = { ...favorite, folder_name: 'Trip', tags: ['park'] }
      const response = Promise.withResolvers<typeof original>()
      favoriteServiceMocks.create.mockReturnValueOnce(response.promise)
      favoriteServiceMocks.getSummary.mockResolvedValue({ total: 8 })
      const restoring = store.restoreFavorite(original)
      const status = store.getFavoriteStatus(id)
      expect(await store.addFavorite(id)).toEqual({ success: false })
      expect(await store.addFavorite(id, { notes: 'Different' })).toEqual({ success: false })
      expect(await store.removeFavoriteByPostId(id)).toEqual({ success: false })
      response.resolve(original)
      expect(await restoring).toEqual({ success: true })
      expect(await status).toBe(true)
      expect(favoriteServiceMocks.create.mock.calls).toEqual([
        [id, { folder_name: 'Trip', tags: ['park'] }],
      ])
      expect(favoriteServiceMocks.removeByPostId).not.toHaveBeenCalled()
      expect(store.items).toEqual([original])
    })

    it('does not reuse a failed write or return stale status to a competing action', async () => {
      const store = useFavoritesStore()
      favoriteServiceMocks.check.mockResolvedValue({ is_favorited: true })
      expect(await store.getFavoriteStatus(id)).toBe(true)
      const removal = Promise.withResolvers<void>()
      favoriteServiceMocks.removeByPostId.mockReturnValueOnce(removal.promise)
      store.total = 7
      const first = store.removeFavoriteByPostId(id)
      const status = store.getFavoriteStatus(id)
      removal.reject(new Error('unavailable'))
      expect(await first).toMatchObject({ success: false })
      expect(await status).toBeUndefined()
      expect(await store.getFavoriteStatus(id)).toBe(true)
      expect(store.total).toBe(7)
      favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(favorite)
      expect(await store.removeFavoriteByPostId(id)).toEqual({ success: true, data: favorite })
      expect(store.total).toBe(6)
      expect(favoriteServiceMocks.removeByPostId).toHaveBeenCalledTimes(2)
    })

    it('allows unrelated posts and keeps a new session write separate from the old one', async () => {
      const store = useFavoritesStore()
      const old = Promise.withResolvers<typeof favorite>()
      const current = Promise.withResolvers<typeof favorite>()
      const other = { ...favorite, id: postId(20), post_id: postId(2) }
      favoriteServiceMocks.removeByPostId
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(current.promise)
        .mockResolvedValueOnce(other)
      const first = store.removeFavoriteByPostId(id)
      const status = store.getFavoriteStatus(id)
      store.$reset()
      store.total = 7
      const second = store.removeFavoriteByPostId(id)
      old.resolve(favorite)
      expect(await first).toMatchObject({ success: false })
      expect(await status).toBeUndefined()
      const repeated = store.removeFavoriteByPostId(id)
      expect(await store.removeFavoriteByPostId(postId(2))).toEqual({ success: true, data: other })
      expect(store.total).toBe(6)
      current.resolve(favorite)
      expect(await Promise.all([second, repeated])).toEqual([
        { success: true, data: favorite },
        { success: true, data: favorite },
      ])
      expect(favoriteServiceMocks.removeByPostId.mock.calls).toEqual([
        [id, { signal: expect.any(AbortSignal) }],
        [id, { signal: expect.any(AbortSignal) }],
        [postId(2), { signal: expect.any(AbortSignal) }],
      ])
      const signals = favoriteServiceMocks.removeByPostId.mock.calls.map(
        ([, config]) => config.signal
      )
      expect(signals[0].aborted).toBe(true)
      expect(signals[1].aborted).toBe(false)
      expect(signals[1]).not.toBe(signals[0])
      expect(signals[2]).toBe(signals[1])
      expect(store.total).toBe(5)
    })
  })

  it('rejects invalid identifiers before calling the API', async () => {
    const store = useFavoritesStore()
    expect(await store.checkFavorited('invalid')).toBe(false)
    expect(await store.addFavorite('invalid')).toEqual({
      success: false,
      error: 'favorite.error.addFailed',
      cause: new TypeError('favorite post id must be a UUIDv7 string'),
    })
    expect(await store.removeFavorite('invalid')).toEqual({
      success: false,
      error: 'favorite.error.removeFailed',
    })
    expect(await store.removeFavoriteByPostId('invalid')).toEqual({
      success: false,
      error: 'favorite.error.removeFailed',
      cause: new TypeError('favorite post id must be a UUIDv7 string'),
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
    const receipt = { id: postId(1), post_id: id, created_at: '2026-11-07' } as FavoriteResponse
    store.items = [receipt]
    store.total = 4
    favoriteServiceMocks.check.mockResolvedValue({ is_favorited: true })
    favoriteServiceMocks.removeByPostId
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce(undefined)
    const summary = Promise.withResolvers<{ total: number }>()
    favoriteServiceMocks.getSummary.mockReturnValueOnce(summary.promise)
    expect(await store.checkFavorited(id)).toBe(true)
    expect(await store.removeFavoriteByPostId(id.toUpperCase())).toEqual({
      success: true,
      data: receipt,
    })
    expect(store.items).toEqual([])
    expect(store.total).toBe(3)
    expect(await store.checkFavorited(id)).toBe(false)
    expect(await store.removeFavoriteByPostId(id)).toEqual({ success: true })
    expect(store.total).toBe(3)
    summary.resolve({ total: 3 })
    await nextTick()
    expect(store.total).toBe(3)
    expect(await store.checkFavorited(id.toUpperCase())).toBe(false)
    expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
  })

  it('revalidates the total without subtracting a nonexistent removal', async () => {
    const store = useFavoritesStore()
    store.total = 14
    const summary = Promise.withResolvers<{ total: number }>()
    favoriteServiceMocks.getSummary.mockReturnValueOnce(summary.promise)
    favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(undefined)
    expect(await store.removeFavoriteByPostId(postId(2))).toEqual({ success: true })
    expect(store.total).toBe(14)
    summary.resolve({ total: 14 })
    await nextTick()
    expect(store.total).toBe(14)
    expect(favoriteServiceMocks.getSummary).toHaveBeenCalledExactlyOnceWith({
      skipErrorToast: true,
    })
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
    favoriteServiceMocks.getSummary.mockResolvedValue({ total: 1 })
    const request = store.addFavorite(postId(1))
    await store.fetchFavorites(true)
    pending.resolve(receipt)
    expect(await request).toEqual({ success: true, data: receipt })
    expect(store.items).toEqual([receipt])
    expect(store.total).toBe(1)
    expect(favoriteServiceMocks.getSummary).toHaveBeenCalledTimes(2)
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
    const cause = new Error('offline')
    pending.reject(cause)
    expect(await Promise.all(requests)).toEqual(
      Array(requests.length).fill({ success: false, error: 'favorite.error.addFailed', cause })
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

  describe('editing filtered favorites', () => {
    let store: ReturnType<typeof useFavoritesStore>
    let favorite: FavoriteResponse
    let other: FavoriteResponse

    function pendingList() {
      return Promise.withResolvers<{
        items: FavoriteResponse[]
        has_more: boolean
        next_cursor: string | null
      }>()
    }

    beforeEach(async () => {
      store = useFavoritesStore()
      favorite = {
        id: postId(10),
        post_id: postId(1),
        created_at: '2026-11-07',
        folder_name: 'Selected',
        tags: ['live'],
        notes: 'Original notes',
      } as FavoriteResponse
      other = { ...favorite, id: postId(20), post_id: postId(2), notes: 'Untouched' }
      store.currentFolder = 'Selected'
      store.currentTag = 'live'
      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [favorite, other],
        has_more: true,
        next_cursor: 'page-2',
      })
      favoriteServiceMocks.getSummary.mockResolvedValue({ total: 7 })
      if (!(await store.fetchFavorites(true))) throw new Error('Failed to load favorite fixtures')
    })

    it.each(['Other', null])(
      'removes an edited favorite outside the current folder (%j) without changing pagination or total',
      async (folder_name) => {
        const updated = { ...favorite, folder_name, notes: 'Edited notes' }
        favoriteServiceMocks.update.mockResolvedValueOnce(updated)

        expect(
          await store.updateFavorite(favorite.id, { folder_name, notes: updated.notes })
        ).toEqual({
          success: true,
          data: updated,
        })

        expect({
          items: store.items,
          total: store.total,
          cursor: store.nextCursor,
          hasMore: store.hasMore,
        }).toEqual({ items: [other], total: 7, cursor: 'page-2', hasMore: true })
      }
    )

    it.each([
      { change: 'notes', data: { folder_name: 'Selected', notes: 'Edited notes' } },
      {
        change: 'folder without a folder filter',
        data: { folder_name: 'Other', notes: 'Edited notes' },
      },
    ])('updates $change while preserving the rest of the list', async ({ change, data }) => {
      if (change === 'folder without a folder filter') store.currentFolder = undefined
      const updated = { ...favorite, ...data }
      favoriteServiceMocks.update.mockResolvedValueOnce(updated)

      expect(await store.updateFavorite(favorite.id, data)).toEqual({
        success: true,
        data: updated,
      })

      expect(store.items).toEqual([updated, other])
      expect(store.total).toBe(7)
      expect(store.nextCursor).toBe('page-2')
      expect(store.hasMore).toBe(true)
    })

    it('keeps the later saved notes when an earlier edit responds after the list refresh', async () => {
      const earlier = Promise.withResolvers<FavoriteResponse>()
      const later = Promise.withResolvers<FavoriteResponse>()
      const replacement = pendingList()
      const earlierSaved = { ...favorite, notes: 'Earlier notes' }
      const laterSaved = { ...favorite, notes: 'Later notes' }
      favoriteServiceMocks.update
        .mockReturnValueOnce(earlier.promise)
        .mockReturnValueOnce(later.promise)

      const firstSave = store.updateFavorite(favorite.id, { notes: earlierSaved.notes })
      const secondSave = store.updateFavorite(favorite.id, { notes: laterSaved.notes })
      later.resolve(laterSaved)
      expect(await secondSave).toEqual({ success: true, data: laterSaved })

      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [laterSaved, other],
        has_more: false,
        next_cursor: null,
      })
      expect(await store.fetchFavorites(true)).toBe(true)
      favoriteServiceMocks.list.mockReturnValueOnce(replacement.promise)

      earlier.resolve(earlierSaved)
      expect(await firstSave).toEqual({ success: true, data: earlierSaved })
      expect.soft(store.items).toEqual([laterSaved, other])
      expect.soft(favoriteServiceMocks.list).toHaveBeenCalledTimes(3)

      replacement.resolve({ items: [laterSaved, other], has_more: false, next_cursor: null })
      await replacement.promise
      await nextTick()
      expect(store.items).toEqual([laterSaved, other])

      const finalSaved = { ...favorite, notes: 'Final notes' }
      favoriteServiceMocks.update.mockResolvedValueOnce(finalSaved)
      expect(await store.updateFavorite(favorite.id, { notes: finalSaved.notes })).toMatchObject({
        success: true,
      })
      expect(store.items).toEqual([finalSaved, other])
      expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(3)
    })

    it.each([false, true])(
      'reconciles overlapping edits with the server after the later edit succeeds: %s',
      async (succeeds) => {
        const earlier = Promise.withResolvers<FavoriteResponse>()
        const later = Promise.withResolvers<FavoriteResponse>()
        const stale = pendingList()
        const replacement = pendingList()
        const earlierSaved = { ...favorite, notes: 'Earlier notes' }
        const laterSaved = { ...favorite, notes: 'Later notes' }
        favoriteServiceMocks.update
          .mockReturnValueOnce(earlier.promise)
          .mockReturnValueOnce(later.promise)
        favoriteServiceMocks.list
          .mockReturnValueOnce(stale.promise)
          .mockReturnValueOnce(replacement.promise)

        const firstSave = store.updateFavorite(favorite.id, { notes: earlierSaved.notes })
        const secondSave = store.updateFavorite(favorite.id, { notes: laterSaved.notes })
        earlier.resolve(earlierSaved)
        expect(await firstSave).toMatchObject({ success: true })
        expect(store.items).toEqual([favorite, other])
        expect(favoriteServiceMocks.list).toHaveBeenCalledOnce()
        const reading = store.fetchFavorites(true)
        const signal = favoriteServiceMocks.list.mock.lastCall?.[1]?.signal as
          AbortSignal | undefined
        if (succeeds) later.resolve(laterSaved)
        else later.reject(new Error('Save unavailable'))
        expect(await secondSave).toMatchObject({ success: succeeds })
        expect(store.items).toEqual([succeeds ? laterSaved : favorite, other])
        expect.soft(favoriteServiceMocks.list).toHaveBeenCalledTimes(3)
        expect(signal?.aborted).toBe(true)

        // The earlier request may have been processed last, regardless of response order.
        replacement.resolve({ items: [earlierSaved, other], has_more: false, next_cursor: null })
        await replacement.promise
        await nextTick()
        stale.resolve({ items: [favorite, other], has_more: false, next_cursor: null })
        expect(await reading).toBe(false)
        expect(store.items).toEqual([earlierSaved, other])
        expect(store.isLoading).toBe(false)
      }
    )

    it('saves different favorites independently without an extra list refresh', async () => {
      const earlier = Promise.withResolvers<FavoriteResponse>()
      const later = Promise.withResolvers<FavoriteResponse>()
      const firstSaved = { ...favorite, notes: 'First favorite edited' }
      const otherSaved = { ...other, notes: 'Other favorite edited' }
      favoriteServiceMocks.update
        .mockReturnValueOnce(earlier.promise)
        .mockReturnValueOnce(later.promise)

      const firstSave = store.updateFavorite(favorite.id, { notes: firstSaved.notes })
      const otherSave = store.updateFavorite(other.id, { notes: otherSaved.notes })
      later.resolve(otherSaved)
      expect(await otherSave).toMatchObject({ success: true })
      earlier.resolve(firstSaved)
      expect(await firstSave).toMatchObject({ success: true })

      expect(store.items).toEqual([firstSaved, otherSaved])
      expect(favoriteServiceMocks.list).toHaveBeenCalledOnce()
    })

    it.each([
      { read: 'refresh', data: { folder_name: 'Selected', notes: 'Edited notes' } },
      { read: 'next page', data: { folder_name: 'Other', notes: 'Edited notes' } },
    ])('protects a successful edit from an older $read response', async ({ read, data }) => {
      const page = pendingList()
      favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
      const reading = read === 'refresh' ? store.fetchFavorites(true) : store.loadMore()
      const signal = favoriteServiceMocks.list.mock.lastCall?.[1]?.signal as AbortSignal
      const updated = { ...favorite, ...data }
      const expected = read === 'refresh' ? [updated, other] : [other]
      favoriteServiceMocks.update.mockResolvedValueOnce(updated)

      expect(await store.updateFavorite(favorite.id, data)).toEqual({
        success: true,
        data: updated,
      })
      expect.soft(store.items).toEqual(expected)

      const fresh = { ...other, id: postId(30), post_id: postId(3) }
      expect(signal.aborted).toBe(false)
      expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(2)
      page.resolve({
        items: [favorite, other, fresh],
        has_more: true,
        next_cursor: 'page-3',
      })
      expect(await reading).toBe(true)

      expect(store.items).toEqual([...expected, fresh])
      expect(store.total).toBe(7)
      expect(store.nextCursor).toBe('page-3')
      expect(store.hasMore).toBe(true)
      expect(store.isLoading).toBe(false)
      expect(store.error).toBeNull()
      expect(store.hasPaginationError).toBe(false)
    })

    it.each(['refresh', 'next page'] as const)(
      'keeps the original rows and lets a valid %s finish after an edit fails',
      async (read) => {
        const page = pendingList()
        const edit = Promise.withResolvers<FavoriteResponse>()
        favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
        favoriteServiceMocks.update.mockReturnValueOnce(edit.promise)
        const reading = read === 'refresh' ? store.fetchFavorites(true) : store.loadMore()
        const signal = favoriteServiceMocks.list.mock.lastCall?.[1]?.signal as
          AbortSignal | undefined
        const updating = store.updateFavorite(favorite.id, { folder_name: 'Other' })

        edit.reject(new Error('Offline'))
        expect(await updating).toEqual({ success: false, error: 'favorite.error.updateFailed' })
        expect(store.items).toEqual([favorite, other])
        expect(store.total).toBe(7)
        expect(store.nextCursor).toBe('page-2')
        expect(signal?.aborted).toBe(false)
        expect(store.isLoading).toBe(true)

        const added = { ...other, id: postId(30), post_id: postId(3) }
        page.resolve({
          items: read === 'refresh' ? [favorite, other, added] : [added],
          has_more: true,
          next_cursor: 'page-3',
        })
        expect(await reading).toBe(true)
        expect(store.items).toEqual([favorite, other, added])
        expect(store.nextCursor).toBe('page-3')
        expect(store.error).toBeNull()
      }
    )

    it.each(['folder', 'tag'] as const)(
      'finishes loading the new %s filter when an earlier edit succeeds',
      async (filter) => {
        const edit = Promise.withResolvers<FavoriteResponse>()
        const page = pendingList()
        const replacement = pendingList()
        favoriteServiceMocks.update.mockReturnValueOnce(edit.promise)
        const updating = store.updateFavorite(favorite.id, { notes: 'Edited notes' })
        favoriteServiceMocks.list
          .mockReturnValueOnce(page.promise)
          .mockReturnValueOnce(replacement.promise)
        store.setFilter(
          filter === 'folder'
            ? { folder: 'Other', tag: 'live' }
            : { folder: 'Selected', tag: 'saved' }
        )
        expect(store.items).toEqual([])

        edit.resolve({ ...favorite, notes: 'Edited notes' })
        expect(await updating).toMatchObject({ success: true })
        expect(store.isLoading).toBe(true)

        const matching = {
          ...other,
          folder_name: filter === 'folder' ? 'Other' : 'Selected',
          tags: [filter === 'folder' ? 'live' : 'saved'],
        }
        const response = { items: [matching], has_more: true, next_cursor: 'filtered-page-2' }
        replacement.resolve(response)
        await replacement.promise
        await nextTick()
        page.resolve(response)
        await page.promise
        await nextTick()

        expect(store.items).toEqual([matching])
        expect(store.nextCursor).toBe('filtered-page-2')
        expect(store.total).toBe(7)
        expect(store.isLoading).toBe(false)
        expect(store.error).toBeNull()
      }
    )

    it('loads a moved favorite into a new folder whose earlier response omitted it', async () => {
      const edit = Promise.withResolvers<FavoriteResponse>()
      const replacement = pendingList()
      const updated = { ...favorite, folder_name: 'Other', notes: 'Edited notes' }
      const matching = { ...other, folder_name: 'Other' }
      favoriteServiceMocks.update.mockReturnValueOnce(edit.promise)
      const updating = store.updateFavorite(favorite.id, {
        folder_name: 'Other',
        notes: 'Edited notes',
      })
      favoriteServiceMocks.list
        .mockResolvedValueOnce({ items: [matching], has_more: false, next_cursor: null })
        .mockReturnValueOnce(replacement.promise)

      store.setFilter({ folder: 'Other', tag: 'live' })
      await nextTick()
      expect(store.items).toEqual([matching])
      expect(store.isLoading).toBe(false)

      edit.resolve(updated)
      expect(await updating).toEqual({ success: true, data: updated })
      replacement.resolve({ items: [updated, matching], has_more: false, next_cursor: null })
      await replacement.promise
      await nextTick()

      expect(store.items).toEqual([updated, matching])
      expect(store.currentFolder).toBe('Other')
      expect(store.currentTag).toBe('live')
      expect(store.total).toBe(7)
      expect(store.isLoading).toBe(false)
      expect(store.error).toBeNull()
    })

    it.each([1, 2])(
      'ignores %i old session edits without interrupting the new session list load',
      async (count) => {
        const edits = Array.from({ length: count }, () => Promise.withResolvers<FavoriteResponse>())
        const updating = edits.map((edit) => {
          favoriteServiceMocks.update.mockReturnValueOnce(edit.promise)
          return store.updateFavorite(favorite.id, { notes: 'Edited notes' })
        })
        store.$reset()
        const page = pendingList()
        favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
        const reading = store.fetchFavorites(true)
        const signal = favoriteServiceMocks.list.mock.lastCall?.[1]?.signal as
          AbortSignal | undefined
        const currentEdit = Promise.withResolvers<FavoriteResponse>()
        favoriteServiceMocks.update.mockReturnValueOnce(currentEdit.promise)
        const currentSave = store.updateFavorite(favorite.id, { notes: 'Current session edit' })

        for (const edit of edits) edit.resolve({ ...favorite, notes: 'Old session edit' })
        expect(await Promise.all(updating)).toEqual(edits.map(() => ({ success: false })))
        expect(signal?.aborted).toBe(false)
        expect(store.items).toEqual([])
        expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(2)

        page.resolve({ items: [favorite, other], has_more: false, next_cursor: null })
        expect(await reading).toBe(true)
        expect(store.items).toEqual([favorite, other])
        const currentSaved = { ...favorite, notes: 'Current session edit' }
        currentEdit.resolve(currentSaved)
        expect(await currentSave).toEqual({ success: true, data: currentSaved })
        expect(store.items).toEqual([currentSaved, other])
        expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(2)
        expect(store.error).toBeNull()
      }
    )
  })

  describe.each([false, true])(
    'when the late refresh includes the new favorite: %s',
    (included) => {
      it.each(['add', 'restore'] as const)(
        'preserves a confirmed %s while replacing stale rows with the refreshed snapshot',
        async (action) => {
          const store = useFavoritesStore()
          const oldFavorite = {
            id: postId(10),
            post_id: postId(1),
            created_at: '2026-11-07',
          } as FavoriteResponse
          const favorite = { ...oldFavorite, id: postId(20), post_id: postId(2) }
          const confirmedFavorite =
            action === 'restore'
              ? ({
                  ...favorite,
                  post: { id: favorite.post_id, title: 'Restored preview' },
                } as FavoriteResponse)
              : favorite
          const refreshedFavorite = { ...oldFavorite, id: postId(30), post_id: postId(3) }
          const refresh = Promise.withResolvers<{
            items: FavoriteResponse[]
            has_more: boolean
            next_cursor: string
          }>()
          favoriteServiceMocks.list
            .mockResolvedValueOnce({
              items: [oldFavorite],
              has_more: true,
              next_cursor: 'old-page-2',
            })
            .mockReturnValueOnce(refresh.promise)
          favoriteServiceMocks.getSummary
            .mockResolvedValueOnce({ total: 7 })
            .mockResolvedValue({ total: 8 })
          expect(await store.fetchFavorites(true)).toBe(true)
          await nextTick()
          expect(store.total).toBe(7)
          const refreshing = store.fetchFavorites(true)
          expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(2)

          favoriteServiceMocks.create.mockResolvedValueOnce(favorite)
          const result =
            action === 'add'
              ? await store.addFavorite(favorite.post_id)
              : await store.restoreFavorite(confirmedFavorite)
          expect(result).toMatchObject({ success: true })
          expect(store.items).toEqual([confirmedFavorite, oldFavorite])
          expect(store.total).toBe(8)
          expect(await store.getFavoriteStatus(favorite.post_id)).toBe(true)

          refresh.resolve({
            items: included ? [favorite, refreshedFavorite] : [refreshedFavorite],
            has_more: true,
            next_cursor: 'refreshed-page-2',
          })
          expect(await refreshing).toBe(true)
          await nextTick()

          expect({
            items: store.items,
            total: store.total,
            checked: await store.getFavoriteStatus(favorite.post_id),
            nextCursor: store.nextCursor,
            hasMore: store.hasMore,
          }).toEqual({
            items: [confirmedFavorite, refreshedFavorite],
            total: 8,
            checked: true,
            nextCursor: 'refreshed-page-2',
            hasMore: true,
          })
          expect(favoriteServiceMocks.check).not.toHaveBeenCalled()
        }
      )
    }
  )

  it('keeps one favorite when a refresh includes an addition before its confirmation', async () => {
    const store = useFavoritesStore()
    const favorite = {
      id: postId(10),
      post_id: postId(1),
      created_at: '2026-11-07',
    } as FavoriteResponse
    const addition = Promise.withResolvers<FavoriteResponse>()
    store.total = 7
    favoriteServiceMocks.create.mockReturnValueOnce(addition.promise)
    const adding = store.addFavorite(favorite.post_id)
    expect(favoriteServiceMocks.create).toHaveBeenCalledTimes(1)
    favoriteServiceMocks.list.mockResolvedValueOnce({
      items: [favorite],
      has_more: false,
      next_cursor: null,
    })
    favoriteServiceMocks.getSummary.mockResolvedValue({ total: 8 })

    expect(await store.fetchFavorites(true)).toBe(true)
    await nextTick()
    expect(store.items).toEqual([favorite])
    expect(store.total).toBe(7)
    addition.resolve(favorite)
    expect(await adding).toMatchObject({ success: true })

    expect({ items: store.items, total: store.total }).toEqual({
      items: [favorite],
      total: 8,
    })
  })

  it.each(['folder', 'tag'] as const)(
    'keeps a pending addition outside a newly selected %s filter',
    async (filter) => {
      const store = useFavoritesStore()
      const favorite = {
        id: postId(10),
        post_id: postId(1),
        created_at: '2026-11-07',
        folder_name: 'Other',
        tags: ['other'],
      } as FavoriteResponse
      const matching = {
        ...favorite,
        id: postId(20),
        post_id: postId(2),
        folder_name: 'Tour',
        tags: ['live'],
      }
      const addition = Promise.withResolvers<FavoriteResponse>()
      store.total = 7
      favoriteServiceMocks.create.mockReturnValueOnce(addition.promise)
      const adding = store.addFavorite(favorite.post_id)
      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [matching],
        has_more: false,
        next_cursor: null,
      })
      favoriteServiceMocks.getSummary.mockResolvedValueOnce({ total: 8 })

      store.setFilter(filter === 'folder' ? { folder: 'Tour' } : { tag: 'live' })
      await nextTick()
      expect(store.items).toEqual([matching])
      expect(store.total).toBe(7)
      addition.resolve(favorite)
      expect(await adding).toMatchObject({ success: true })
      const checked = await store.getFavoriteStatus(favorite.post_id)

      expect({ items: store.items, total: store.total, checked }).toEqual({
        items: [matching],
        total: 8,
        checked: true,
      })
      expect(favoriteServiceMocks.check).not.toHaveBeenCalled()
    }
  )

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

  it.each([
    ['add', 7, 8],
    ['restore', 7, 8],
    ['remove', 7, 6],
    ['removeByPost', 7, 6],
    ['add', null, null],
    ['restore', null, null],
    ['remove', null, null],
    ['removeByPost', null, null],
  ] as const)(
    'counts %s once when a newer server summary arrives before confirmation (initial total %s)',
    async (action, initialTotal, expectedTotal) => {
      const store = useFavoritesStore()
      const favorite = {
        id: postId(10),
        post_id: postId(1),
        created_at: '2026-11-07',
      } as FavoriteResponse
      const addedFavorite = { ...favorite, id: postId(20), post_id: postId(2) }
      const summary = Promise.withResolvers<{ total: number }>()
      const change = Promise.withResolvers<FavoriteResponse | undefined>()
      store.total = initialTotal
      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [favorite],
        has_more: false,
        next_cursor: null,
      })
      favoriteServiceMocks.getSummary
        .mockReturnValueOnce(summary.promise)
        .mockRejectedValue(new Error('Summary unavailable'))
      expect(await store.fetchFavorites(true)).toBe(true)

      favoriteServiceMocks.create.mockReturnValueOnce(change.promise)
      favoriteServiceMocks.remove.mockReturnValueOnce(change.promise)
      favoriteServiceMocks.removeByPostId.mockReturnValueOnce(change.promise)
      const mutation =
        action === 'add'
          ? store.addFavorite(addedFavorite.post_id)
          : action === 'restore'
            ? store.restoreFavorite(addedFavorite)
            : action === 'remove'
              ? store.removeFavorite(favorite.id)
              : store.removeFavoriteByPostId(favorite.post_id)

      const adding = action === 'add' || action === 'restore'
      summary.resolve({ total: adding ? 8 : 6 })
      await summary.promise
      await nextTick()
      const totalBeforeConfirmation = store.total
      change.resolve(adding ? addedFavorite : action === 'removeByPost' ? favorite : undefined)
      expect(await mutation).toMatchObject({ success: true })

      expect({ before: totalBeforeConfirmation, after: store.total }).toEqual({
        before: initialTotal,
        after: expectedTotal,
      })
    }
  )

  it('counts concurrent removals once when a refresh runs while both confirmations are pending', async () => {
    const store = useFavoritesStore()
    const first = {
      id: postId(10),
      post_id: postId(1),
      created_at: '2026-11-07',
    } as FavoriteResponse
    const second = { ...first, id: postId(20), post_id: postId(2) }
    const firstRemoval = Promise.withResolvers<void>()
    const secondRemoval = Promise.withResolvers<void>()
    const summary = Promise.withResolvers<{ total: number }>()
    store.items = [first, second]
    store.total = 7
    favoriteServiceMocks.remove
      .mockReturnValueOnce(firstRemoval.promise)
      .mockReturnValueOnce(secondRemoval.promise)
    const removingFirst = store.removeFavorite(first.id)
    const removingSecond = store.removeFavorite(second.id)
    favoriteServiceMocks.list.mockResolvedValueOnce({
      items: [first, second],
      has_more: false,
      next_cursor: null,
    })
    favoriteServiceMocks.getSummary.mockReturnValueOnce(summary.promise)
    expect(await store.fetchFavorites(true)).toBe(true)

    summary.resolve({ total: 5 })
    await summary.promise
    await nextTick()
    const totalBeforeConfirmation = store.total
    firstRemoval.resolve()
    expect(await removingFirst).toEqual({ success: true })
    const totalAfterFirst = store.total
    secondRemoval.resolve()
    expect(await removingSecond).toEqual({ success: true })

    expect([totalBeforeConfirmation, totalAfterFirst, store.total]).toEqual([7, 6, 5])
    expect(store.items).toEqual([])
  })

  it.each(['add', 'restore', 'remove', 'removeByPost'] as const)(
    'resumes summary updates after a failed %s without applying a pending fallback count',
    async (action) => {
      const store = useFavoritesStore()
      const favorite = {
        id: postId(10),
        post_id: postId(1),
        created_at: '2026-11-07',
      } as FavoriteResponse
      const change = Promise.withResolvers<FavoriteResponse | undefined>()
      store.items = [favorite]
      store.total = 7
      favoriteServiceMocks.create.mockReturnValueOnce(change.promise)
      favoriteServiceMocks.remove.mockReturnValueOnce(change.promise)
      favoriteServiceMocks.removeByPostId.mockReturnValueOnce(change.promise)
      const mutation =
        action === 'add'
          ? store.addFavorite(favorite.post_id)
          : action === 'restore'
            ? store.restoreFavorite(favorite)
            : action === 'remove'
              ? store.removeFavorite(favorite.id)
              : store.removeFavoriteByPostId(favorite.post_id)
      favoriteServiceMocks.list.mockResolvedValue({
        items: [favorite],
        has_more: false,
        next_cursor: null,
      })
      favoriteServiceMocks.getSummary
        .mockRejectedValueOnce(new Error('Summary unavailable'))
        .mockResolvedValueOnce({ total: 8 })
      expect(await store.fetchFavorites(true)).toBe(true)
      const totalWhilePending = store.total
      change.reject(new Error('Mutation failed'))
      expect(await mutation).toMatchObject({ success: false })
      expect(totalWhilePending).toBe(7)
      expect(store.total).toBe(7)

      expect(await store.fetchFavorites(true)).toBe(true)
      expect(store.total).toBe(8)
    }
  )

  it('keeps a new session mutation pending when an old session confirmation arrives', async () => {
    const store = useFavoritesStore()
    const favorite = {
      id: postId(10),
      post_id: postId(1),
      created_at: '2026-11-07',
    } as FavoriteResponse
    const addition = Promise.withResolvers<FavoriteResponse>()
    favoriteServiceMocks.create.mockReturnValueOnce(addition.promise)
    const oldAddition = store.addFavorite(favorite.post_id)
    store.$reset()
    favoriteServiceMocks.list.mockResolvedValue({
      items: [favorite],
      has_more: false,
      next_cursor: null,
    })
    favoriteServiceMocks.getSummary
      .mockResolvedValueOnce({ total: 7 })
      .mockResolvedValueOnce({ total: 6 })
      .mockResolvedValueOnce({ total: 9 })
    expect(await store.fetchFavorites(true)).toBe(true)
    expect(store.total).toBe(7)

    const removal = Promise.withResolvers<void>()
    favoriteServiceMocks.remove.mockReturnValueOnce(removal.promise)
    const currentRemoval = store.removeFavorite(favorite.id)
    addition.resolve(favorite)
    expect(await oldAddition).toEqual({ success: false })
    expect(await store.fetchFavorites(true)).toBe(true)
    const totalWhilePending = store.total
    removal.resolve()
    expect(await currentRemoval).toEqual({ success: true })
    expect([totalWhilePending, store.total]).toEqual([7, 6])

    expect(await store.fetchFavorites(true)).toBe(true)
    expect(store.total).toBe(9)
  })

  it.each(['resolve', 'reject'] as const)(
    'counts a newly restored receipt once while another removal blocks its summary (%s)',
    async (outcome) => {
      const store = useFavoritesStore()
      const removed = {
        id: postId(10),
        post_id: postId(1),
        created_at: '2026-11-07',
      } as FavoriteResponse
      const restored = { ...removed, id: postId(20), post_id: postId(2) }
      const addition = Promise.withResolvers<FavoriteResponse>()
      const removal = Promise.withResolvers<void>()
      const undoSummary = Promise.withResolvers<{ total: number }>()
      store.items = [removed]
      store.total = 7
      favoriteServiceMocks.create.mockReturnValueOnce(addition.promise)
      favoriteServiceMocks.remove.mockReturnValueOnce(removal.promise)
      const restoring = store.restoreFavorite(restored)
      const removing = store.removeFavorite(removed.id)
      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [removed, restored],
        has_more: false,
        next_cursor: null,
      })
      favoriteServiceMocks.getSummary
        .mockResolvedValueOnce({ total: 8 })
        .mockReturnValueOnce(undoSummary.promise)
      expect(await store.fetchFavorites(true)).toBe(true)

      addition.resolve(restored)
      await nextTick()
      if (outcome === 'resolve') undoSummary.resolve({ total: 8 })
      else undoSummary.reject(new Error('Summary unavailable'))
      expect(await restoring).toEqual({ success: true })
      removal.resolve()
      expect(await removing).toEqual({ success: true })
      expect(store.items).toEqual([restored])
      expect(store.total).toBe(7)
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
    const unrelated = { ...favorite, id: postId(20), post_id: postId(2) }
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

    expect(pendingPageSignal?.aborted).toBe(false)
    expect(store.isLoading).toBe(true)
    pendingPage.resolve({ items: [favorite, unrelated], has_more: true, next_cursor: 'cursor-3' })
    expect(await pendingLoad).toBe(true)

    expect(store.items).toEqual([unrelated])
    expect(store.nextCursor).toBe('cursor-3')
    expect(store.hasMore).toBe(true)
    expect(pendingPageSignal?.aborted).toBe(false)
  })

  it('keeps an in-flight page and its cursor without restoring a removed post favorite', async () => {
    const store = useFavoritesStore()
    const favorite = {
      id: postId(10),
      post_id: postId(1),
      created_at: '2026-11-07',
    } as FavoriteResponse
    const kept = { ...favorite, id: postId(20), post_id: postId(2) }
    const next = { ...favorite, id: postId(30), post_id: postId(3) }
    type FavoritePage = CursorCollectionResponse<FavoriteResponse>
    const pendingPage = Promise.withResolvers<FavoritePage>()
    const retryPage = Promise.withResolvers<FavoritePage>()
    favoriteServiceMocks.list
      .mockResolvedValueOnce({ items: [favorite, kept], has_more: true, next_cursor: 'cursor-2' })
      .mockReturnValueOnce(pendingPage.promise)
      .mockReturnValueOnce(retryPage.promise)
    favoriteServiceMocks.getSummary.mockResolvedValue({ total: 3 })
    favoriteServiceMocks.removeByPostId.mockResolvedValue(favorite)

    await store.fetchFavorites(true)
    const pendingLoad = store.loadMore()
    expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(2)

    const pendingPageSignal = favoriteServiceMocks.list.mock.calls[1]?.[1]?.signal as
      AbortSignal | undefined
    expect(await store.removeFavoriteByPostId(favorite.post_id)).toEqual({
      success: true,
      data: favorite,
    })
    expect(pendingPageSignal?.aborted).toBe(false)
    expect(store.isLoading).toBe(true)
    expect(await store.loadMore()).toBe(false)
    expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(2)
    expect(store.items).toEqual([kept])
    expect(await store.getFavoriteStatus(favorite.post_id)).toBe(false)
    expect(store.error).toBeNull()
    expect(store.nextCursor).toBe('cursor-2')

    pendingPage.resolve({ items: [favorite, next], has_more: true, next_cursor: 'cursor-3' })
    expect(await pendingLoad).toBe(true)
    expect(store.items).toEqual([kept, next])
    expect(store.nextCursor).toBe('cursor-3')
    const retry = store.loadMore()
    expect(favoriteServiceMocks.list.mock.calls[2]?.[0]).toMatchObject({ cursor: 'cursor-3' })
    retryPage.resolve({ items: [], has_more: false, next_cursor: null })
    expect(await retry).toBe(true)
    expect(store.items).toEqual([kept, next])
    expect(store.isLoading).toBe(false)
    expect(store.hasMore).toBe(false)
  })

  it.each([
    { operation: 'removeFavorite', filter: 'folder' },
    { operation: 'removeFavorite', filter: 'tag' },
    { operation: 'removeFavoriteByPostId', filter: 'folder' },
    { operation: 'removeFavoriteByPostId', filter: 'tag' },
  ] as const)(
    'keeps the active $filter page and cursor when $operation confirms a removal',
    async ({ operation, filter }) => {
      const removed = {
        id: postId(10),
        post_id: postId(1),
        created_at: '2026-11-07',
        folder_name: 'Selected',
        tags: ['selected'],
      } as FavoriteResponse
      const replacement = {
        ...removed,
        id: postId(20),
        post_id: postId(2),
      } as FavoriteResponse
      type FavoritePage = {
        items: FavoriteResponse[]
        has_more: boolean
        next_cursor: string | null
      }
      const stalePage = Promise.withResolvers<FavoritePage>()
      const replacementPage = Promise.withResolvers<FavoritePage>()
      const pendingRemoval = Promise.withResolvers<void>()
      const store = useFavoritesStore()
      const filterOptions = filter === 'folder' ? { folder: 'Selected' } : { tag: 'selected' }
      const requestParams = filter === 'folder' ? { folder_name: 'Selected' } : { tag: 'selected' }

      favoriteServiceMocks.list
        .mockResolvedValueOnce({
          items: [removed],
          has_more: true,
          next_cursor: 'initial-page-2',
        })
        .mockReturnValueOnce(stalePage.promise)
        .mockReturnValueOnce(replacementPage.promise)
      favoriteServiceMocks.getSummary.mockResolvedValue({ total: 1 })
      if (operation === 'removeFavorite') {
        favoriteServiceMocks.remove.mockReturnValueOnce(pendingRemoval.promise)
      } else {
        favoriteServiceMocks.removeByPostId.mockReturnValueOnce(
          pendingRemoval.promise.then(() => removed)
        )
      }

      let removalRequest: Promise<{ success: boolean }> | undefined
      try {
        expect(await store.fetchFavorites(true)).toBe(true)

        removalRequest =
          operation === 'removeFavorite'
            ? store.removeFavorite(removed.id)
            : store.removeFavoriteByPostId(removed.post_id)
        store.setFilter(filterOptions)
        expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(2)
        expect(favoriteServiceMocks.list.mock.calls[1]?.[0]).toMatchObject({
          cursor: null,
          ...requestParams,
        })
        const staleSignal = favoriteServiceMocks.list.mock.calls[1]?.[1]?.signal as
          AbortSignal | undefined

        pendingRemoval.resolve()
        expect(await removalRequest).toMatchObject({ success: true })
        expect(staleSignal?.aborted).toBe(false)
        expect(favoriteServiceMocks.list).toHaveBeenCalledTimes(2)
        expect(store.isLoading).toBe(true)

        stalePage.resolve({
          items: [removed, replacement],
          has_more: true,
          next_cursor: 'filtered-page-2',
        })
        await stalePage.promise
        await nextTick()
        expect(store.items).toEqual([replacement])
        expect(store.nextCursor).toBe('filtered-page-2')
        expect(store.isLoading).toBe(false)
        const continuation = store.loadMore()
        expect(favoriteServiceMocks.list.mock.calls[2]?.[0]).toMatchObject({
          cursor: 'filtered-page-2',
          ...requestParams,
        })

        replacementPage.resolve({ items: [], has_more: false, next_cursor: null })
        expect(await continuation).toBe(true)
        await vi.waitFor(() => expect(store.items).toEqual([replacement]))
        expect(store.nextCursor).toBeNull()
        expect(store.error).toBeNull()
        expect(store.isLoading).toBe(false)
      } finally {
        pendingRemoval.resolve()
        stalePage.resolve({ items: [], has_more: false, next_cursor: null })
        replacementPage.resolve({ items: [], has_more: false, next_cursor: null })
        await removalRequest?.catch(() => undefined)
      }
    }
  )
})
