import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFavoritesStore } from '../favorites'
import type { FavoriteResponse } from '@/api/favoriteService'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { assertUuidV7String } from '@/types/publicId'

const serviceMocks = vi.hoisted(() => ({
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

vi.mock('@/api/favoriteService', () => ({ favoriteService: serviceMocks }))

const id = (index: number) =>
  assertUuidV7String(`01900000-0000-7000-8000-${String(index).padStart(12, '0')}`)
const original: FavoriteResponse = {
  id: id(10),
  post_id: id(1),
  created_at: '2026-11-11',
  folder_name: 'Session A',
  notes: 'Session A',
}
let pinia: ReturnType<typeof createPinia>

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

function snapshotItems(items: FavoriteResponse[]) {
  return items.map((item) => ({
    id: item.id,
    post_id: item.post_id,
    folder_name: item.folder_name,
    notes: item.notes,
    tags: item.tags ? [...item.tags] : item.tags,
  }))
}

function replacePrivateSession(
  store: ReturnType<typeof useFavoritesStore>,
  resetMode: 'same-ID reset' | 'A→guest→B'
) {
  resetPrivateSessionState()
  expect({ items: store.items, total: store.total, loading: store.isLoading }).toEqual({
    items: [],
    total: null,
    loading: false,
  })
  if (resetMode === 'A→guest→B') resetPrivateSessionState()
  const label = resetMode === 'same-ID reset' ? 'Session A after reset' : 'Session B'
  store.items = [
    { ...original, folder_name: label, notes: label, tags: ['Current tag'] },
    { ...original, id: id(21), post_id: id(3), folder_name: label, notes: `${label} second` },
  ]
  store.total = 7
  store.currentFolder = label
  store.currentTag = 'Current tag'
  return snapshotItems(store.items)
}

describe('favorites deferred settlement across native private session resets', () => {
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    for (const mock of Object.values(serviceMocks)) mock.mockReset()
    serviceMocks.getSummary.mockResolvedValue({ total: 99 })
  })

  afterEach(() => {
    disposePinia(pinia)
  })

  it('cancels pending removal when the private session resets and allows a new removal', async () => {
    const store = useFavoritesStore()
    const pendingRemoval = deferred<FavoriteResponse>()
    serviceMocks.removeByPostId.mockReturnValueOnce(pendingRemoval.promise)
    const oldRequest = store.removeFavoriteByPostId(id(1))
    const oldSignal = serviceMocks.removeByPostId.mock.calls[0]?.[1]?.signal
    expect(oldSignal?.aborted).toBe(false)

    resetPrivateSessionState()
    expect(oldSignal?.aborted).toBe(true)
    pendingRemoval.reject(oldSignal.reason)
    expect(await oldRequest).toEqual({ success: false })

    serviceMocks.removeByPostId.mockResolvedValueOnce(original)
    expect(await store.removeFavoriteByPostId(id(1))).toEqual({ success: true, data: original })
    expect(serviceMocks.removeByPostId.mock.calls[1]?.[1]?.signal?.aborted).toBe(false)
  })

  it.each(['add', 'restore', 'remove'] as const)(
    'does not let the old %s request change new-session items, count or checked cache',
    async (action) => {
      const store = useFavoritesStore()
      store.items = [original]
      store.total = 1
      serviceMocks.check.mockResolvedValue({ is_favorited: true })
      expect(await store.checkFavorited(id(1))).toBe(true)
      let settle!: (value: FavoriteResponse) => void
      const pending = new Promise<FavoriteResponse>((resolve) => {
        settle = resolve
      })
      if (action === 'remove') serviceMocks.removeByPostId.mockReturnValueOnce(pending)
      else serviceMocks.create.mockReturnValueOnce(pending)
      const request =
        action === 'add'
          ? store.addFavorite(id(1), { notes: 'Session A' }, { skipErrorToast: true })
          : action === 'restore'
            ? store.restoreFavorite(original, 0, { skipErrorToast: true })
            : store.removeFavoriteByPostId(id(1), { skipErrorToast: true })

      resetPrivateSessionState()
      expect({ items: store.items, total: store.total }).toEqual({ items: [], total: null })
      resetPrivateSessionState()
      const nextItems = [
        {
          ...original,
          id: id(20),
          post_id: action === 'remove' ? id(1) : id(2),
          notes: 'Session B',
        },
        { ...original, id: id(21), post_id: id(3), notes: 'Session B second' },
      ]
      const expectedItems = nextItems.map((item) => ({
        id: item.id,
        post_id: item.post_id,
        notes: item.notes,
      }))
      store.items = nextItems
      store.total = 7
      store.currentFolder = 'Session B'
      store.currentTag = 'Session B tag'
      const nextCachedValue = action === 'remove'
      serviceMocks.check.mockResolvedValue({ is_favorited: nextCachedValue })
      expect(await store.checkFavorited(id(1))).toBe(nextCachedValue)
      settle(action === 'remove' ? original : { ...original, id: id(11) })
      expect(await request).toEqual({ success: false })
      const observed = {
        items: store.items.map((item) => ({
          id: item.id,
          post_id: item.post_id,
          notes: item.notes,
        })),
        total: store.total,
        folder: store.currentFolder,
        tag: store.currentTag,
        checked: await store.checkFavorited(id(1)),
        checks: serviceMocks.check.mock.calls.length,
        summaries: serviceMocks.getSummary.mock.calls.length,
      }
      expect(observed).toEqual({
        items: expectedItems,
        total: 7,
        folder: 'Session B',
        tag: 'Session B tag',
        checked: nextCachedValue,
        checks: 2,
        summaries: 0,
      })
    }
  )

  it.each(['stale response', 'failed response'] as const)(
    'keeps a confirmed save when a pending check finishes with a %s',
    async (outcome) => {
      const store = useFavoritesStore()
      const checked = deferred<{ is_favorited: boolean }>()
      serviceMocks.check.mockReturnValueOnce(checked.promise)
      serviceMocks.create.mockResolvedValueOnce(original)
      const request = store.checkFavorited(id(1))
      expect((await store.addFavorite(id(1))).success).toBe(true)

      if (outcome === 'stale response') checked.resolve({ is_favorited: false })
      else checked.reject(new Error('Check timed out'))

      expect(await request).toBe(true)
      expect(await store.checkFavorited(id(1))).toBe(true)
      expect(serviceMocks.check).toHaveBeenCalledTimes(1)
    }
  )

  it.each([
    ['stale response', 'independent'],
    ['failed response', 'independent'],
    ['stale response', 'shared'],
    ['failed response', 'shared'],
  ] as const)(
    'keeps the latest confirmed write after cache eviction and a %s for %s reads',
    async (outcome, mode) => {
      const store = useFavoritesStore()
      const checked = deferred<{ is_favorited: boolean }>()
      serviceMocks.check.mockReturnValue(checked.promise)
      serviceMocks.removeByPostId.mockResolvedValue(undefined)
      serviceMocks.create.mockResolvedValueOnce(original)
      const first =
        mode === 'shared'
          ? store.getFavoriteStatus(id(1))
          : store.checkFavorited(id(1), { preserveUnknown: true })
      const second =
        mode === 'shared' ? store.getFavoriteStatus(id(1)) : store.checkFavorited(id(1))
      const initialCalls = mode === 'shared' ? 1 : 2
      expect(serviceMocks.check).toHaveBeenCalledTimes(initialCalls)
      expect((await store.removeFavoriteByPostId(id(1))).success).toBe(true)
      expect((await store.addFavorite(id(1))).success).toBe(true)
      expect((await store.removeFavoriteByPostId(id(1))).success).toBe(true)

      // Fill the bounded cache with newer checks so the removed post is evicted.
      serviceMocks.check.mockResolvedValue({ is_favorited: false })
      for (let index = 2; index <= 301; index++) {
        await store.checkFavorited(id(index))
      }
      if (outcome === 'stale response') checked.resolve({ is_favorited: true })
      else checked.reject(new Error('Check timed out'))

      expect(await Promise.all([first, second])).toEqual([false, false])
      expect(serviceMocks.check).toHaveBeenCalledTimes(initialCalls + 300)
      expect(await store.checkFavorited(id(1))).toBe(false)
      expect(serviceMocks.check).toHaveBeenCalledTimes(initialCalls + 301)
    }
  )

  it.each(['same-ID reset', 'A→guest→B'] as const)(
    'prevents old check settlement after %s',
    async (resetMode) => {
      const store = useFavoritesStore()
      store.items = [{ ...original }]
      store.total = 1
      const checked = deferred<{ is_favorited: boolean }>()
      serviceMocks.check.mockReturnValueOnce(checked.promise)
      const request = store.checkFavorited(id(1))
      const expectedItems = replacePrivateSession(store, resetMode)
      serviceMocks.check.mockResolvedValueOnce({ is_favorited: false })
      expect(await store.checkFavorited(id(1))).toBe(false)
      checked.resolve({ is_favorited: true })
      expect({
        result: await request,
        items: snapshotItems(store.items),
        total: store.total,
        folder: store.currentFolder,
        tag: store.currentTag,
        checked: await store.checkFavorited(id(1)),
        checks: serviceMocks.check.mock.calls.length,
        summaries: serviceMocks.getSummary.mock.calls.length,
      }).toEqual({
        result: false,
        items: expectedItems,
        total: 7,
        folder: resetMode === 'same-ID reset' ? 'Session A after reset' : 'Session B',
        tag: 'Current tag',
        checked: false,
        checks: 2,
        summaries: 0,
      })
      serviceMocks.check.mockResolvedValueOnce({ is_favorited: true })
      expect(await store.checkFavorited(id(4))).toBe(true)
      expect(await store.checkFavorited(id(4))).toBe(true)
      expect(serviceMocks.check).toHaveBeenCalledTimes(3)
      serviceMocks.check.mockRejectedValueOnce(new Error('Current check failed'))
      expect(await store.checkFavorited(id(5))).toBe(false)
      serviceMocks.check.mockResolvedValueOnce({ is_favorited: true })
      expect(await store.checkFavorited(id(5))).toBe(true)
      expect(serviceMocks.check).toHaveBeenCalledTimes(5)
    }
  )

  it.each(['same-ID reset', 'A→guest→B'] as const)(
    'prevents old update settlement after %s',
    async (resetMode) => {
      const store = useFavoritesStore()
      store.items = [{ ...original }]
      store.total = 1
      serviceMocks.check.mockResolvedValueOnce({ is_favorited: true })
      expect(await store.checkFavorited(id(1))).toBe(true)
      const updated = deferred<FavoriteResponse>()
      serviceMocks.update.mockReturnValueOnce(updated.promise)
      const request = store.updateFavorite(original.id, { notes: 'Old edit' })
      const expectedItems = replacePrivateSession(store, resetMode)
      serviceMocks.check.mockResolvedValueOnce({ is_favorited: false })
      expect(await store.checkFavorited(id(1))).toBe(false)
      updated.resolve({ ...original, notes: 'Old edit', folder_name: 'Old folder' })
      const result = await request
      expect({
        result: result.success,
        items: snapshotItems(store.items),
        total: store.total,
        folder: store.currentFolder,
        tag: store.currentTag,
        checked: await store.checkFavorited(id(1)),
        checks: serviceMocks.check.mock.calls.length,
        summaries: serviceMocks.getSummary.mock.calls.length,
      }).toEqual({
        result: false,
        items: expectedItems,
        total: 7,
        folder: resetMode === 'same-ID reset' ? 'Session A after reset' : 'Session B',
        tag: 'Current tag',
        checked: false,
        checks: 2,
        summaries: 0,
      })
      expect(result).toEqual({ success: false })
      const currentEdit = { ...store.items[0]!, notes: 'Current edit' }
      serviceMocks.update.mockResolvedValueOnce(currentEdit)
      expect(await store.updateFavorite(original.id, { notes: 'Current edit' })).toEqual({
        success: true,
        data: currentEdit,
      })
      expect(store.items[0]?.notes).toBe('Current edit')
      const beforeFailure = snapshotItems(store.items)
      serviceMocks.update.mockRejectedValueOnce(new Error('Current update failed'))
      expect(await store.updateFavorite(original.id, { notes: 'Failed edit' })).toEqual({
        success: false,
        error: 'favorite.error.updateFailed',
      })
      expect(snapshotItems(store.items)).toEqual(beforeFailure)
    }
  )

  it.each([
    ['resolution', 'same-ID reset'],
    ['resolution', 'A→guest→B'],
    ['rejection', 'same-ID reset'],
    ['rejection', 'A→guest→B'],
  ] as const)('prevents old summary %s after %s', async (outcome, resetMode) => {
    const store = useFavoritesStore()
    store.items = [{ ...original }]
    store.total = 1
    serviceMocks.check.mockResolvedValueOnce({ is_favorited: true })
    expect(await store.checkFavorited(id(1))).toBe(true)
    const summary = deferred<{ total: number }>()
    serviceMocks.list.mockResolvedValueOnce({
      items: [{ ...original }],
      next_cursor: null,
      has_more: false,
    })
    serviceMocks.getSummary.mockReturnValueOnce(summary.promise)
    expect(await store.fetchFavorites(true)).toBe(true)
    expect(serviceMocks.getSummary).toHaveBeenCalledTimes(1)
    const expectedItems = replacePrivateSession(store, resetMode)
    serviceMocks.check.mockResolvedValueOnce({ is_favorited: false })
    expect(await store.checkFavorited(id(1))).toBe(false)
    if (outcome === 'resolution') summary.resolve({ total: 99 })
    else summary.reject(new Error('Old summary failed'))
    await summary.promise.catch(() => undefined)
    expect({
      items: snapshotItems(store.items),
      total: store.total,
      folder: store.currentFolder,
      tag: store.currentTag,
      checked: await store.checkFavorited(id(1)),
      checks: serviceMocks.check.mock.calls.length,
      loading: store.isLoading,
      summaries: serviceMocks.getSummary.mock.calls.length,
    }).toEqual({
      items: expectedItems,
      total: 7,
      folder: resetMode === 'same-ID reset' ? 'Session A after reset' : 'Session B',
      tag: 'Current tag',
      checked: false,
      checks: 2,
      loading: false,
      summaries: 1,
    })
    serviceMocks.list.mockResolvedValueOnce({
      items: [...store.items],
      next_cursor: null,
      has_more: false,
    })
    if (outcome === 'resolution') serviceMocks.getSummary.mockResolvedValueOnce({ total: 8 })
    else serviceMocks.getSummary.mockRejectedValueOnce(new Error('Current summary failed'))
    expect(await store.fetchFavorites(true)).toBe(true)
    expect(store.total).toBe(outcome === 'resolution' ? 8 : 7)
  })

  it.each([
    ['resolution', 'same-ID reset'],
    ['resolution', 'A→guest→B'],
    ['rejection', 'same-ID reset'],
    ['rejection', 'A→guest→B'],
  ] as const)(
    'keeps current fetch state when an aborted old %s settles after %s',
    async (outcome, resetMode) => {
      const store = useFavoritesStore()
      store.items = [{ ...original }]
      store.total = 1
      serviceMocks.check.mockResolvedValueOnce({ is_favorited: true })
      expect(await store.checkFavorited(id(1))).toBe(true)
      type Page = { items: FavoriteResponse[]; next_cursor: string | null; has_more: boolean }
      const oldPage = deferred<Page>()
      const currentPage = deferred<Page>()
      serviceMocks.list
        .mockReturnValueOnce(oldPage.promise)
        .mockReturnValueOnce(currentPage.promise)
      const oldRequest = store.fetchFavorites(true)
      expect(store.isLoading).toBe(true)
      const expectedItems = replacePrivateSession(store, resetMode)
      serviceMocks.check.mockResolvedValueOnce({ is_favorited: false })
      expect(await store.checkFavorited(id(1))).toBe(false)
      const currentRequest = store.fetchFavorites(true)
      expect(store.isLoading).toBe(true)
      expect(serviceMocks.list.mock.calls[0]?.[1]?.signal.aborted).toBe(true)
      expect(serviceMocks.list.mock.calls[1]?.[1]?.signal.aborted).toBe(false)
      if (outcome === 'resolution') {
        oldPage.resolve({ items: [{ ...original }], next_cursor: 'old-cursor', has_more: true })
      } else oldPage.reject(new Error('Old list failed'))
      expect(await oldRequest).toBe(false)
      expect({
        items: snapshotItems(store.items),
        total: store.total,
        loading: store.isLoading,
        error: store.error,
        cursor: store.nextCursor,
        checked: await store.checkFavorited(id(1)),
        summaries: serviceMocks.getSummary.mock.calls.length,
      }).toEqual({
        items: expectedItems,
        total: 7,
        loading: true,
        error: null,
        cursor: null,
        checked: false,
        summaries: 0,
      })
      serviceMocks.getSummary.mockResolvedValueOnce({ total: 7 })
      currentPage.resolve({
        items: [...store.items],
        next_cursor: 'current-cursor',
        has_more: true,
      })
      expect(await currentRequest).toBe(true)
      expect(store.isLoading).toBe(false)
      expect(store.error).toBe(null)
      expect(store.nextCursor).toBe('current-cursor')
      expect(store.hasMore).toBe(true)
      expect(store.total).toBe(7)
      expect(snapshotItems(store.items)).toEqual(expectedItems)
      expect(serviceMocks.getSummary).toHaveBeenCalledTimes(1)
    }
  )
})
