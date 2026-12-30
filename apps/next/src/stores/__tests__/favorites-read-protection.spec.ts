import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFavoritesStore } from '../favorites'
import type { FavoriteResponse } from '@/api/favoriteService'
import { assertUuidV7String, matchesPublicId } from '@/types/publicId'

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

type FavoritePage = {
  items: FavoriteResponse[]
  next_cursor: string | null
  has_more: boolean
}

function favoriteFixture(
  favoriteIndex: number,
  postIndex: number,
  overrides: Partial<FavoriteResponse> = {}
): FavoriteResponse {
  return {
    id: postId(favoriteIndex),
    post_id: postId(postIndex),
    created_at: '2026-12-11T00:00:00.000Z',
    folder_name: 'Tour',
    tags: ['live'],
    notes: `Favorite ${favoriteIndex}`,
    post: { id: postId(postIndex), title: `Post ${postIndex}` },
    ...overrides,
  }
}

async function seedFavorites(items: FavoriteResponse[]) {
  const store = useFavoritesStore()
  favoriteServiceMocks.list.mockResolvedValueOnce({
    items,
    next_cursor: 'opaque:initial-page',
    has_more: true,
  })
  favoriteServiceMocks.getSummary.mockResolvedValue({ total: items.length })
  favoriteServiceMocks.remove.mockResolvedValue(undefined)
  favoriteServiceMocks.removeByPostId.mockImplementation(
    async (id: string) => store.items.find((row) => matchesPublicId(row.post_id, id)) ?? undefined
  )
  expect(await store.fetchFavorites(true)).toBe(true)
  return store
}

let pinia: ReturnType<typeof createPinia>
// Directly supplied rows have not yet been confirmed by a list response.
function seedUnconfirmedFavorites(rows: FavoriteResponse[]) {
  const store = useFavoritesStore()
  store.items = rows
  store.total = rows.length
  store.nextCursor = 'opaque:initial-page'
  favoriteServiceMocks.getSummary.mockResolvedValue({ total: rows.length })
  favoriteServiceMocks.remove.mockResolvedValue(undefined)
  favoriteServiceMocks.removeByPostId.mockImplementation(async (id: string) =>
    store.items.find((row) => matchesPublicId(row.post_id, id))
  )
  return store
}

describe('favorites independent reads and pending list protections', () => {
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    for (const mock of Object.values(favoriteServiceMocks)) {
      mock.mockReset()
    }
  })

  afterEach(() => {
    disposePinia(pinia)
  })

  it.each([true, false])(
    'uses a concurrent check result of %s over the loaded list when an older check fails',
    async (saved) => {
      const original = favoriteFixture(10, 1)
      const store = await seedUnconfirmedFavorites(saved ? [] : [original])
      const older = Promise.withResolvers<{ is_favorited: boolean }>()
      favoriteServiceMocks.check
        .mockReturnValueOnce(older.promise)
        .mockResolvedValueOnce({ is_favorited: saved })

      const read = store.checkFavorited(original.post_id)
      expect(await store.checkFavorited(original.post_id)).toBe(saved)
      older.reject(new Error('Earlier check failed'))
      expect(await read).toBe(saved)
    }
  )

  it.each([true, false])(
    'keeps the latest successful check of %s when an older response arrives last',
    async (saved) => {
      const store = useFavoritesStore()
      const id = postId(1)
      const first = Promise.withResolvers<{ is_favorited: boolean }>()
      const middle = Promise.withResolvers<{ is_favorited: boolean }>()
      const last = Promise.withResolvers<{ is_favorited: boolean }>()
      favoriteServiceMocks.check
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(middle.promise)
        .mockReturnValueOnce(last.promise)

      const older = store.checkFavorited(id)
      const intermediate = store.checkFavorited(id)
      const latest = store.checkFavorited(id)
      middle.resolve({ is_favorited: !saved })
      expect(await intermediate).toBe(!saved)
      last.resolve({ is_favorited: saved })
      expect(await latest).toBe(saved)
      first.resolve({ is_favorited: !saved })
      expect(await older).toBe(saved)
      expect(await store.checkFavorited(id)).toBe(saved)
      expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(3)
    }
  )

  it('accepts a pending check when the later request fails without a result', async () => {
    const store = useFavoritesStore()
    const id = postId(1)
    const first = Promise.withResolvers<{ is_favorited: boolean }>()
    favoriteServiceMocks.check
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(new Error('Offline'))

    const older = store.checkFavorited(id)
    expect(await store.checkFavorited(id)).toBe(false)
    first.resolve({ is_favorited: true })
    expect(await older).toBe(true)
    expect(await store.checkFavorited(id)).toBe(true)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(2)
  })

  describe.each([
    ['readFavoriteStatus', 'getFavoriteStatus'],
    ['getFavoriteStatus', 'readFavoriteStatus'],
  ] as const)('a pending %s followed by %s', (olderApi, newerApi) => {
    it.each([
      { saved: true, failure: false },
      { saved: false, failure: false },
      { saved: true, failure: true },
      { saved: false, failure: true },
    ])(
      'retains the newer $saved result when the older read fails: $failure',
      async ({ saved, failure }) => {
        const store = useFavoritesStore()
        const id = postId(1)
        const earlier = Promise.withResolvers<{ is_favorited: boolean }>()
        favoriteServiceMocks.check
          .mockReturnValueOnce(earlier.promise)
          .mockResolvedValueOnce({ is_favorited: saved })

        const older = store[olderApi](id)
        expect(await store[newerApi](id)).toBe(saved)
        if (failure) earlier.reject(new Error('Earlier check failed'))
        else earlier.resolve({ is_favorited: !saved })

        expect(await older).toBe(saved)
        expect(await store.readFavoriteStatus(id)).toBe(saved)
        expect(await store.getFavoriteStatus(id)).toBe(saved)
        expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(2)
      }
    )
  })

  it('does not read favorites from a new session when an old check fails', async () => {
    const store = useFavoritesStore()
    const original = favoriteFixture(10, 1)
    const older = Promise.withResolvers<{ is_favorited: boolean }>()
    favoriteServiceMocks.check.mockReturnValueOnce(older.promise)
    const read = store.checkFavorited(original.post_id)

    store.$reset()
    store.items = [original]
    older.reject(new Error('Earlier check failed'))
    expect(await read).toBe(false)
  })

  it.each([
    { action: 'add', settle: 'success', expected: true },
    { action: 'add', settle: 'failure', expected: true },
    { action: 'restore', settle: 'success', expected: true },
    { action: 'restore', settle: 'failure', expected: true },
    { action: 'removeById', settle: 'success', expected: false },
    { action: 'removeById', settle: 'failure', expected: false },
    { action: 'removeByPost', settle: 'success', expected: false },
    { action: 'removeByPost', settle: 'failure', expected: false },
  ] as const)(
    'returns the confirmed $action state when an older check ends in $settle',
    async ({ action, settle, expected }) => {
      const original = favoriteFixture(10, 1)
      const store = await seedUnconfirmedFavorites(expected ? [] : [original])
      const first = Promise.withResolvers<{ is_favorited: boolean }>()
      const second = Promise.withResolvers<{ is_favorited: boolean }>()
      favoriteServiceMocks.check
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
      const reads = [store.checkFavorited(original.post_id), store.checkFavorited(original.post_id)]
      favoriteServiceMocks.create.mockResolvedValueOnce(original)

      const mutation =
        action === 'add'
          ? store.addFavorite(original.post_id)
          : action === 'restore'
            ? store.restoreFavorite(original)
            : action === 'removeById'
              ? store.removeFavorite(original.id)
              : store.removeFavoriteByPostId(original.post_id)
      expect(await mutation).toMatchObject({ success: true })

      for (const check of [first, second]) {
        if (settle === 'success') check.resolve({ is_favorited: !expected })
        else check.reject(new Error('Expected check failure'))
      }
      expect(await Promise.all(reads)).toEqual([expected, expected])
      expect(await store.checkFavorited(original.post_id)).toBe(expected)
      expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(2)
      expect(store.items.some((item) => item.post_id === original.post_id)).toBe(expected)
    }
  )

  it('retains the latest confirmed change even after its cache entry is evicted', async () => {
    const original = favoriteFixture(10, 1)
    const store = await seedUnconfirmedFavorites([])
    const check = Promise.withResolvers<{ is_favorited: boolean }>()
    favoriteServiceMocks.check.mockReturnValueOnce(check.promise)
    const read = store.checkFavorited(original.post_id)
    favoriteServiceMocks.create.mockResolvedValueOnce(original)
    expect(await store.addFavorite(original.post_id)).toMatchObject({ success: true })
    expect(await store.removeFavoriteByPostId(original.post_id)).toEqual({
      success: true,
      data: original,
    })
    favoriteServiceMocks.check.mockResolvedValue({ is_favorited: false })
    for (let index = 100; index < 400; index++) await store.checkFavorited(postId(index))

    check.resolve({ is_favorited: true })
    expect(await read).toBe(false)
    expect(await store.checkFavorited(original.post_id)).toBe(false)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(302)
  })

  it('keeps newer authoritative checks independent from an older confirmed read', async () => {
    const original = favoriteFixture(10, 1)
    const store = await seedUnconfirmedFavorites([])
    const check = Promise.withResolvers<{ is_favorited: boolean }>()
    favoriteServiceMocks.check.mockReturnValueOnce(check.promise)
    const read = store.checkFavorited(original.post_id)
    favoriteServiceMocks.create.mockResolvedValueOnce(original)
    expect(await store.addFavorite(original.post_id)).toMatchObject({ success: true })
    favoriteServiceMocks.check.mockResolvedValue({ is_favorited: false })
    for (let index = 100; index < 400; index++) await store.checkFavorited(postId(index))
    expect(await store.checkFavorited(original.post_id)).toBe(false)

    check.resolve({ is_favorited: false })
    expect(await read).toBe(true)
    expect(await store.checkFavorited(original.post_id)).toBe(false)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(302)
  })

  it('protects a confirmed restoration while its summary remains pending', async () => {
    const original = favoriteFixture(10, 1)
    const store = await seedUnconfirmedFavorites([])
    const check = Promise.withResolvers<{ is_favorited: boolean }>()
    const summary = Promise.withResolvers<{ total: number }>()
    favoriteServiceMocks.check.mockReturnValueOnce(check.promise)
    favoriteServiceMocks.create.mockResolvedValueOnce(original)
    favoriteServiceMocks.getSummary.mockReturnValueOnce(summary.promise)
    const read = store.checkFavorited(original.post_id)
    const restore = store.restoreFavorite(original)
    await Promise.resolve()

    check.resolve({ is_favorited: false })
    const checked = await read
    summary.resolve({ total: 1 })
    expect(await restore).toEqual({ success: true })
    expect(checked).toBe(true)
    expect(await store.checkFavorited(original.post_id)).toBe(true)
  })

  it('isolates pending checks across reset even when an old check settles first', async () => {
    const original = favoriteFixture(10, 1)
    const store = await seedUnconfirmedFavorites([])
    const oldCheck = Promise.withResolvers<{ is_favorited: boolean }>()
    const currentCheck = Promise.withResolvers<{ is_favorited: boolean }>()
    favoriteServiceMocks.check
      .mockReturnValueOnce(oldCheck.promise)
      .mockReturnValueOnce(currentCheck.promise)
    const oldRead = store.checkFavorited(original.post_id)
    favoriteServiceMocks.create.mockResolvedValue(original)
    expect(await store.addFavorite(original.post_id)).toMatchObject({ success: true })
    store.$reset()
    const currentRead = store.checkFavorited(original.post_id)
    oldCheck.resolve({ is_favorited: true })
    expect(await oldRead).toBe(false)

    expect(await store.addFavorite(original.post_id)).toMatchObject({ success: true })
    currentCheck.resolve({ is_favorited: false })
    expect(await currentRead).toBe(true)
    expect(await store.checkFavorited(original.post_id)).toBe(true)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(2)
  })

  it('omits an unloaded favorite ID from an older continuation without cancelling it', async () => {
    const retained = favoriteFixture(20, 2)
    const removed = favoriteFixture(10, 1, {
      id: assertUuidV7String('019abcde-0000-7000-8000-000000000abc'),
    })
    const store = await seedFavorites([retained])
    const page = Promise.withResolvers<FavoritePage>()
    favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
    const read = store.loadMore()
    const signal = favoriteServiceMocks.list.mock.lastCall?.[1]?.signal as AbortSignal
    expect(await store.removeFavorite(removed.id.toUpperCase())).toEqual({ success: true })
    expect(signal.aborted).toBe(false)
    page.resolve({
      items: [removed],
      next_cursor: 'opaque:past-removed-favorite',
      has_more: true,
    })
    expect(await read).toBe(true)
    expect(store.items).toEqual([retained])
    expect(store.nextCursor).toBe('opaque:past-removed-favorite')
    expect(store.hasMore).toBe(true)
  })
  it('omits a removed post from an unloaded page and follows its opaque cursor even when empty', async () => {
    const retained = favoriteFixture(20, 2)
    const unloaded = favoriteFixture(10, 1)
    const nextRow = favoriteFixture(30, 3, { notes: 'Next server page' })
    const store = await seedFavorites([retained])
    const page = Promise.withResolvers<FavoritePage>()
    favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
    const read = store.loadMore()

    favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(unloaded)
    expect(await store.removeFavoriteByPostId(unloaded.post_id)).toEqual({
      success: true,
      data: unloaded,
    })
    page.resolve({
      items: [unloaded],
      next_cursor: 'opaque:past-unloaded-target==',
      has_more: true,
    })
    expect(await read).toBe(true)
    const filteredPage = [...store.items]
    const cursorAfterFiltering = store.nextCursor
    const moreAfterFiltering = store.hasMore

    favoriteServiceMocks.list.mockResolvedValueOnce({
      items: [nextRow],
      next_cursor: null,
      has_more: false,
    })
    expect(await store.loadMore()).toBe(true)
    expect(favoriteServiceMocks.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'opaque:past-unloaded-target==' }),
      expect.objectContaining({ skipErrorToast: true })
    )
    expect({ filteredPage, cursorAfterFiltering, moreAfterFiltering }).toEqual({
      filteredPage: [retained],
      cursorAfterFiltering: 'opaque:past-unloaded-target==',
      moreAfterFiltering: true,
    })
    expect(store.items).toEqual([retained, nextRow])
    expect(await store.checkFavorited(unloaded.post_id)).toBe(false)
    expect(store.hasMore).toBe(false)
  })

  it.each([
    { action: 'add', identity: 'new', mode: 'reset' },
    { action: 'add', identity: 'reused', mode: 'append' },
    { action: 'restore', identity: 'new', mode: 'append' },
    { action: 'restore', identity: 'reused', mode: 'reset' },
  ] as const)(
    'keeps only the confirmed $action row with a $identity ID when an older $mode page settles',
    async ({ action, identity, mode }) => {
      const original = favoriteFixture(10, 1)
      const cachedOnly = favoriteFixture(20, 2)
      const cachedTail = favoriteFixture(50, 5)
      const serverFirst = favoriteFixture(30, 3, { notes: 'Server first' })
      const serverLast = favoriteFixture(40, 4, { notes: 'Server last' })
      const confirmed = favoriteFixture(identity === 'new' ? 11 : 10, 1, {
        notes: 'Confirmed notes',
        tags: ['confirmed'],
        post: { id: original.post_id, title: 'Confirmed preview' },
        author: { id: postId(90), username: 'Confirmed author' },
      })
      const store = await seedFavorites([original, cachedOnly, cachedTail])
      const page = Promise.withResolvers<FavoritePage>()
      favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
      const read = mode === 'reset' ? store.fetchFavorites(true) : store.loadMore()

      expect(await store.removeFavorite(original.id)).toEqual({ success: true })
      favoriteServiceMocks.create.mockResolvedValueOnce(confirmed)
      expect(
        await (action === 'add'
          ? store.addFavorite(original.post_id, { notes: 'Confirmed notes' })
          : store.restoreFavorite(original, 1))
      ).toMatchObject({ success: true })
      const confirmedLocalRows =
        action === 'add' ? [confirmed, cachedOnly, cachedTail] : [cachedOnly, confirmed, cachedTail]
      expect(store.items).toEqual(confirmedLocalRows)

      page.resolve({
        items: [serverFirst, { ...original, notes: 'Old notes' }, serverLast],
        next_cursor: 'opaque:after-recreation==',
        has_more: true,
      })
      expect(await read).toBe(true)
      expect(store.items).toEqual(
        mode === 'append'
          ? [...confirmedLocalRows, serverFirst, serverLast]
          : action === 'add'
            ? [confirmed, serverFirst, serverLast]
            : [serverFirst, confirmed, serverLast]
      )
      expect(store.items.filter((item) => item.post_id === original.post_id)).toEqual([confirmed])
      expect(await store.checkFavorited(original.post_id)).toBe(true)
      expect(store.nextCursor).toBe('opaque:after-recreation==')
      expect(store.hasMore).toBe(true)
    }
  )

  it('protects a restored row as soon as create succeeds while its summary is still pending', async () => {
    const original = favoriteFixture(10, 1)
    const retained = favoriteFixture(20, 2)
    const serverFirst = favoriteFixture(30, 3)
    const serverLast = favoriteFixture(40, 4)
    const confirmed = favoriteFixture(11, 1, { notes: 'Confirmed before summary' })
    const store = await seedFavorites([original, retained])
    const page = Promise.withResolvers<FavoritePage>()
    favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
    const read = store.loadMore()
    expect(await store.removeFavorite(original.id)).toEqual({ success: true })
    const summary = Promise.withResolvers<{ total: number }>()
    favoriteServiceMocks.getSummary.mockReturnValueOnce(summary.promise)
    favoriteServiceMocks.create.mockResolvedValueOnce(confirmed)
    let restoreFinished = false
    const restoration = store.restoreFavorite(original).then((result) => {
      restoreFinished = true
      return result
    })
    await Promise.resolve()
    expect(favoriteServiceMocks.getSummary).toHaveBeenCalledTimes(2)

    page.resolve({
      items: [serverFirst, original, serverLast],
      next_cursor: 'opaque:summary-pending',
      has_more: true,
    })
    const readSucceeded = await read
    const beforeSummary = {
      items: [...store.items],
      readSucceeded,
      restoreFinished,
      checked: await store.checkFavorited(original.post_id),
      cursor: store.nextCursor,
    }
    summary.resolve({ total: 4 })
    expect(await restoration).toEqual({ success: true })
    expect(beforeSummary).toEqual({
      items: [confirmed, retained, serverFirst, serverLast],
      readSucceeded: true,
      restoreFinished: false,
      checked: true,
      cursor: 'opaque:summary-pending',
    })
    expect(store.total).toBe(4)
  })

  it.each([
    { mismatch: 'folder', favoriteIndex: 11, folder: 'Archive', tags: ['live'] },
    { mismatch: 'tag', favoriteIndex: 10, folder: 'Tour', tags: ['studio'] },
  ] as const)(
    'omits the old matching row after restoring outside the active $mismatch filter',
    async ({ mismatch, favoriteIndex, folder, tags }) => {
      const original = favoriteFixture(10, 1)
      const retained = favoriteFixture(20, 2)
      const serverFirst = favoriteFixture(30, 3, { notes: 'First matching server row' })
      const serverLast = favoriteFixture(40, 4, { notes: 'Last matching server row' })
      const restored = favoriteFixture(favoriteIndex, 1, {
        folder_name: folder,
        tags: [...tags],
        notes: 'Confirmed outside the active filter',
      })
      const store = await seedFavorites([original, retained])
      store.currentFolder = 'Tour'
      store.currentTag = 'live'
      const page = Promise.withResolvers<FavoritePage>()
      favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
      const read = store.fetchFavorites(true)
      expect(favoriteServiceMocks.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ cursor: null, folder_name: 'Tour', tag: 'live' }),
        expect.objectContaining({ skipErrorToast: true })
      )
      expect(await store.removeFavorite(original.id)).toEqual({ success: true })
      favoriteServiceMocks.create.mockResolvedValueOnce(restored)
      expect(await store.restoreFavorite(original, 1)).toEqual({ success: true })
      expect(store.items).toEqual([retained])

      page.resolve({
        items: [serverFirst, original, serverLast],
        next_cursor: `opaque:filtered-${mismatch}==`,
        has_more: true,
      })
      expect(await read).toBe(true)
      expect(store.items).toEqual([serverFirst, serverLast])
      expect(await store.checkFavorited(original.post_id)).toBe(true)
      expect(favoriteServiceMocks.check).not.toHaveBeenCalled()
      expect(store.nextCursor).toBe(`opaque:filtered-${mismatch}==`)
      expect(store.hasMore).toBe(true)
    }
  )

  it('keeps the current read protections when an aborted older read finally settles', async () => {
    const firstRemoved = favoriteFixture(10, 1)
    const secondRemoved = favoriteFixture(20, 2)
    const retained = favoriteFixture(30, 3)
    const serverRow = favoriteFixture(40, 4, { notes: 'Current server row' })
    const store = await seedFavorites([firstRemoved, secondRemoved, retained])
    const oldPage = Promise.withResolvers<FavoritePage>()
    const currentPage = Promise.withResolvers<FavoritePage>()
    favoriteServiceMocks.list
      .mockReturnValueOnce(oldPage.promise)
      .mockReturnValueOnce(currentPage.promise)
    const oldRead = store.fetchFavorites(true)
    const currentRead = store.fetchFavorites(true)
    expect(await store.removeFavorite(firstRemoved.id)).toEqual({ success: true })

    oldPage.resolve({
      items: [firstRemoved, secondRemoved],
      next_cursor: 'opaque:aborted',
      has_more: true,
    })
    expect(await oldRead).toBe(false)
    expect(store.isLoading).toBe(true)
    expect(favoriteServiceMocks.list.mock.calls[1]?.[1]?.signal.aborted).toBe(true)
    expect(favoriteServiceMocks.list.mock.calls[2]?.[1]?.signal.aborted).toBe(false)
    expect(await store.removeFavoriteByPostId(secondRemoved.post_id)).toEqual({
      success: true,
      data: secondRemoved,
    })
    currentPage.resolve({
      items: [firstRemoved, serverRow, secondRemoved, retained],
      next_cursor: 'opaque:current-read',
      has_more: true,
    })
    expect(await currentRead).toBe(true)
    expect(store.items).toEqual([serverRow, retained])
    expect(await store.checkFavorited(firstRemoved.post_id)).toBe(false)
    expect(await store.checkFavorited(secondRemoved.post_id)).toBe(false)
    expect(store.nextCursor).toBe('opaque:current-read')
    expect(store.isLoading).toBe(false)
  })

  it('preserves a newer status check when an earlier list returns the post', async () => {
    const original = favoriteFixture(10, 1)
    const store = await seedFavorites([])
    const page = Promise.withResolvers<FavoritePage>()
    favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
    const read = store.loadMore()
    favoriteServiceMocks.check.mockResolvedValueOnce({ is_favorited: false })
    expect(await store.checkFavorited(original.post_id)).toBe(false)

    page.resolve({ items: [original], next_cursor: null, has_more: false })
    expect(await read).toBe(true)
    expect(await store.checkFavorited(original.post_id)).toBe(false)
    expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
  })

  it('keeps a confirmed removal when restoring it fails before the old page settles', async () => {
    const original = favoriteFixture(10, 1)
    const retained = favoriteFixture(20, 2)
    const serverRow = favoriteFixture(30, 3)
    const store = await seedFavorites([original, retained])
    const page = Promise.withResolvers<FavoritePage>()
    favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
    const read = store.fetchFavorites(true)
    expect(await store.removeFavorite(original.id)).toEqual({ success: true })
    favoriteServiceMocks.create.mockRejectedValueOnce(new Error('Expected restore failure'))
    expect(await store.restoreFavorite(original)).toEqual({ success: false })

    page.resolve({ items: [serverRow, original], next_cursor: null, has_more: false })
    expect(await read).toBe(true)
    expect(store.items).toEqual([serverRow])
    expect(await store.checkFavorited(original.post_id)).toBe(false)
    expect(store.nextCursor).toBeNull()
    expect(store.hasMore).toBe(false)
  })
})
