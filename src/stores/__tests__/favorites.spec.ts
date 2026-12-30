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

describe('favorites store', () => {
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

  it.each([null, '  ', 'opaque:initial-page'])(
    'rejects continuation cursor %j before changing saved favorites',
    async (cursor) => {
      const first = favoriteFixture(10, 1)
      const store = await seedFavorites([first])
      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [favoriteFixture(11, 2)],
        next_cursor: cursor,
        has_more: true,
      })

      expect(await store.loadMore()).toBe(false)
      expect(store.items).toEqual([first])
      expect(store.nextCursor).toBe('opaque:initial-page')
      expect(store.hasMore).toBe(true)
      expect(store.error).toBe('favorite.error.fetchFailed')
      expect(store.isLoading).toBe(false)
    }
  )

  it.each([{}, { has_more: 0 }, { has_more: 'false' }])(
    'keeps the retry cursor when a continuation has invalid pagination %j',
    async (pagination) => {
      const first = favoriteFixture(10, 1)
      const store = await seedFavorites([first])
      favoriteServiceMocks.list
        .mockResolvedValueOnce({
          items: [favoriteFixture(11, 2)],
          next_cursor: 'discard',
          ...pagination,
        })
        .mockResolvedValueOnce({ items: [], has_more: false })

      expect(await store.loadMore()).toBe(false)
      expect(store.items).toEqual([first])
      expect(store.error).toBe('favorite.error.fetchFailed')
      expect(await store.loadMore()).toBe(true)
      expect(favoriteServiceMocks.list.mock.calls.map(([query]) => query.cursor)).toEqual([
        null,
        'opaque:initial-page',
        'opaque:initial-page',
      ])
    }
  )

  it('starts a fresh cursor history on reload and preserves opaque tokens until the last page', async () => {
    const store = await seedFavorites([])
    const opaque = ' opaque:next== '
    favoriteServiceMocks.list
      .mockResolvedValueOnce({ items: [], next_cursor: opaque, has_more: true })
      .mockResolvedValueOnce({ items: [], next_cursor: 'opaque:initial-page', has_more: true })
      .mockResolvedValueOnce({ items: [], next_cursor: opaque, has_more: true })
      .mockResolvedValueOnce({ items: [], next_cursor: 'ignored', has_more: false })

    expect(await store.loadMore()).toBe(true)
    expect(await store.fetchFavorites(true)).toBe(true)
    expect(await store.loadMore()).toBe(true)
    expect(await store.loadMore()).toBe(true)
    expect(favoriteServiceMocks.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: opaque }),
      expect.anything()
    )
    expect(store.nextCursor).toBeNull()
    expect(store.hasMore).toBe(false)
  })

  it('keeps the first occurrence of each favorite within and across pages', async () => {
    const first = favoriteFixture(10, 1)
    const second = favoriteFixture(11, 2)
    const older = { ...first, notes: 'Older notes' }
    const store = await seedFavorites([first, older])
    expect(store.items).toEqual([first])
    favoriteServiceMocks.list.mockResolvedValueOnce({
      items: [older, second, second],
      next_cursor: null,
      has_more: false,
    })

    expect(await store.loadMore()).toBe(true)
    expect(store.items).toEqual([first, second])
  })

  it('uses post identities for missing favorite IDs without shadowing real favorite IDs', async () => {
    const id = assertUuidV7String('01900000-0000-7000-8000-000000000abc')
    const original = favoriteFixture(10, 1, { id })
    const legacy = { post_id: id, notes: 'Saved note' }
    const another = { id: null, post: { id: postId(3), title: 'Nested post' } }
    const separate = favoriteFixture(11, 1)
    const store = useFavoritesStore()
    favoriteServiceMocks.list
      .mockResolvedValueOnce({
        items: [original, legacy, legacy],
        next_cursor: 'more',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [{ post_id: id.toUpperCase() }, another, { id: ' ', post_id: postId(3) }, separate],
        has_more: false,
      })

    expect(await store.fetchFavorites(true)).toBe(true)
    expect(await store.loadMore()).toBe(true)
    expect(store.items).toEqual([original, legacy, { ...another, post_id: postId(3) }, separate])
    expect(another).not.toHaveProperty('post_id')
    expect(store.items[1]).not.toHaveProperty('id')
    expect(store.hasMore).toBe(false)
  })

  it.each([{}, { post_id: ' ' }, { post_id: 3 }, { post: { id: null } }])(
    'keeps the retry cursor when a row has no usable post identity: %j',
    async (broken) => {
      const first = favoriteFixture(10, 1)
      const next = favoriteFixture(11, 2)
      const store = await seedFavorites([first])
      favoriteServiceMocks.list
        .mockResolvedValueOnce({ items: [next, broken], has_more: false })
        .mockResolvedValueOnce({ items: [next], has_more: false })
      expect(await store.loadMore()).toBe(false)
      expect(store.items).toEqual([first])
      expect(store.nextCursor).toBe('opaque:initial-page')
      expect(store.error).toBe('favorite.error.fetchFailed')
      expect(await store.loadMore()).toBe(true)
      expect(favoriteServiceMocks.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ cursor: 'opaque:initial-page' }),
        expect.anything()
      )
      expect(store.items).toEqual([first, next])
    }
  )

  describe('equivalent favorite UUIDs in pagination', () => {
    const first = favoriteFixture(10, 1, {
      id: assertUuidV7String('01900000-0000-7000-8000-000000000abc'),
    })
    const duplicate = {
      ...first,
      id: assertUuidV7String(first.id.toUpperCase()),
      notes: 'Duplicate notes',
    }

    it('keeps the first record within a page', async () => {
      favoriteServiceMocks.getSummary.mockResolvedValueOnce({ total: 7 })
      const store = await seedFavorites([first, duplicate])

      expect(store.items).toEqual([first])
      expect(store.nextCursor).toBe('opaque:initial-page')
      expect(store.hasMore).toBe(true)
      expect(store.total).toBe(7)
    })

    it('keeps the first record and advances a duplicate-only continuation', async () => {
      favoriteServiceMocks.getSummary.mockResolvedValueOnce({ total: 7 })
      const store = await seedFavorites([first])
      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [duplicate],
        next_cursor: 'opaque:after-duplicate',
        has_more: true,
      })

      expect(await store.loadMore()).toBe(true)
      expect(store.items).toEqual([first])
      expect(store.nextCursor).toBe('opaque:after-duplicate')
      expect(store.hasMore).toBe(true)
      expect(store.total).toBe(7)
    })
  })

  it.each([
    { order: 'before', uppercase: false },
    { order: 'after', uppercase: false },
    { order: 'before', uppercase: true },
    { order: 'after', uppercase: true },
  ])(
    'counts a refreshed favorite once when its summary settles $order the create response (uppercase: $uppercase)',
    async ({ order, uppercase }) => {
      const retained = favoriteFixture(10, 1)
      const added = favoriteFixture(11, 2, {
        id: assertUuidV7String('01900000-0000-7000-8000-000000000abc'),
      })
      const store = await seedFavorites([retained])
      const created = Promise.withResolvers<FavoriteResponse>()
      favoriteServiceMocks.create.mockReturnValueOnce(created.promise)
      const adding = store.addFavorite(added.post_id)

      const summary = Promise.withResolvers<{ total: number }>()
      favoriteServiceMocks.getSummary.mockReturnValueOnce(summary.promise)
      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [added, retained],
        next_cursor: 'more',
        has_more: true,
      })
      expect(await store.fetchFavorites(true)).toBe(true)
      if (order === 'before') {
        summary.resolve({ total: 7 })
        await summary.promise
      }
      created.resolve({
        id: uppercase ? assertUuidV7String(added.id.toUpperCase()) : added.id,
        post_id: added.post_id,
        created_at: added.created_at,
      })
      expect(await adding).toMatchObject({ success: true })
      if (order === 'after') {
        summary.resolve({ total: 7 })
        await summary.promise
      }

      expect(store.items).toEqual([added, retained])
      expect(store.total).toBe(7)
      expect(await store.checkFavorited(added.post_id)).toBe(true)
      expect(favoriteServiceMocks.check).not.toHaveBeenCalled()
    }
  )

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
    expect(await store.getFavoriteStatus(id.toUpperCase())).toBe(true)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(3)
  })

  it('rejects invalid identifiers before calling the API', async () => {
    const store = useFavoritesStore()
    expect(await store.checkFavorited('invalid')).toBe(false)
    expect(await store.addFavorite('invalid')).toEqual({
      success: false,
      error: 'favorite.error.addFailed',
      cause: expect.any(Error),
    })
    expect(await store.removeFavorite('invalid')).toEqual({
      success: false,
      error: 'favorite.error.removeFailed',
    })
    expect(await store.removeFavoriteByPostId('invalid')).toEqual({
      success: false,
      cause: expect.any(TypeError),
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
    const receipt = { id: postId(1), post_id: id, created_at: '2026-11-07' } as FavoriteResponse
    store.items = [receipt]
    store.total = 4
    favoriteServiceMocks.check.mockResolvedValue({ is_favorited: true })
    favoriteServiceMocks.removeByPostId
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce(undefined)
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
    expect(await store.checkFavorited(id.toUpperCase())).toBe(false)
    expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
  })

  it('keeps an unrelated total intact if the target is already absent', async () => {
    const store = useFavoritesStore()
    store.total = 14
    favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(undefined)
    expect(await store.removeFavoriteByPostId(postId(2))).toEqual({ success: true })
    expect(store.total).toBe(14)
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
      Array(requests.length).fill({
        success: false,
        error: 'favorite.error.addFailed',
        cause: expect.any(Error),
      })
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

  it('clears a stale local row without decrementing the total when the server finds no favorite', async () => {
    const original = favoriteFixture(10, 1)
    const store = await seedFavorites([original])
    store.total = 4
    favoriteServiceMocks.getSummary.mockResolvedValueOnce({ total: 4 })
    favoriteServiceMocks.removeByPostId.mockResolvedValueOnce(undefined)

    expect(await store.removeFavoriteByPostId(original.post_id)).toEqual({
      success: true,
    })
    expect(store.items).toEqual([])
    expect(store.total).toBe(4)
    expect(await store.checkFavorited(original.post_id)).toBe(false)
    expect(favoriteServiceMocks.removeByPostId).toHaveBeenCalledOnce()
  })

  it('shares a concurrent removal request and decrements the total only once', async () => {
    const original = favoriteFixture(10, 1)
    const store = await seedFavorites([original])
    store.total = 4
    const removal = Promise.withResolvers<FavoriteResponse>()
    favoriteServiceMocks.removeByPostId.mockReturnValueOnce(removal.promise)

    const first = store.removeFavoriteByPostId(original.post_id)
    const second = store.removeFavoriteByPostId(original.post_id)
    expect(favoriteServiceMocks.removeByPostId).toHaveBeenCalledOnce()

    const removed = { ...original, notes: 'Latest notes' }
    removal.resolve(removed)
    expect(await Promise.all([first, second])).toEqual([
      { success: true, data: removed },
      { success: true, data: removed },
    ])
    expect(store.items).toEqual([])
    expect(store.total).toBe(3)
  })

  describe('equivalent post UUIDs', () => {
    const id = assertUuidV7String('018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')
    const uppercase = assertUuidV7String(id.toUpperCase())
    const row = favoriteFixture(10, 1, {
      post_id: uppercase,
      post: { id: uppercase, title: 'Post' },
    })

    it('shares a failed addition across equivalent post IDs and allows a retry', async () => {
      const store = await seedFavorites([])
      const created = Promise.withResolvers<FavoriteResponse>()
      favoriteServiceMocks.create.mockReturnValue(created.promise)
      const first = store.addFavorite(uppercase)
      const second = store.addFavorite(id)
      created.reject(new Error('Offline'))
      const failure = {
        success: false,
        error: 'favorite.error.addFailed',
        cause: expect.any(Error),
      }
      expect(await Promise.all([first, second])).toEqual([failure, failure])
      expect(favoriteServiceMocks.create).toHaveBeenCalledExactlyOnceWith(uppercase, undefined)
      expect(store.total).toBe(0)

      favoriteServiceMocks.create.mockResolvedValueOnce(row)
      expect(await store.addFavorite(id)).toEqual({ success: true, data: row })
      expect(favoriteServiceMocks.create).toHaveBeenCalledTimes(2)
      expect(store.items).toEqual([row])
      expect(store.total).toBe(1)
    })

    it('keeps a new session addition shared after an earlier session settles', async () => {
      const store = useFavoritesStore()
      const previous = Promise.withResolvers<FavoriteResponse>()
      const current = Promise.withResolvers<FavoriteResponse>()
      favoriteServiceMocks.create
        .mockReturnValueOnce(previous.promise)
        .mockReturnValue(current.promise)
      const old = store.addFavorite(id)
      store.$reset()
      const first = store.addFavorite(id)
      previous.resolve(row)
      expect(await old).toEqual({ success: false })
      expect(store.items).toEqual([])

      const second = store.addFavorite(uppercase)
      current.resolve(row)
      const saved = { success: true, data: row }
      expect(await Promise.all([first, second])).toEqual([saved, saved])
      expect(favoriteServiceMocks.create).toHaveBeenCalledTimes(2)
      expect(store.items).toEqual([row])
    })

    it('does not discard distinct favorite metadata while a plain addition is pending', async () => {
      const store = useFavoritesStore()
      const options = { folder_name: 'Reading', notes: 'Read later' }
      const annotated = { ...row, ...options }
      favoriteServiceMocks.create.mockResolvedValueOnce(row).mockResolvedValueOnce(annotated)
      const plain = store.addFavorite(id)
      const withNotes = store.addFavorite(uppercase, options)

      expect(await plain).toEqual({ success: true, data: row })
      expect(await withNotes).toEqual({ success: true, data: annotated })
      expect(favoriteServiceMocks.create).toHaveBeenNthCalledWith(2, uppercase, options)
    })

    it('shares the removal and clears the row even when its UUID casing differs', async () => {
      const store = await seedFavorites([row])
      const results = await Promise.all([
        store.removeFavoriteByPostId(id),
        store.removeFavoriteByPostId(uppercase),
      ])

      expect(results).toEqual([
        { success: true, data: row },
        { success: true, data: row },
      ])
      expect(favoriteServiceMocks.removeByPostId).toHaveBeenCalledExactlyOnceWith(id, {
        signal: expect.any(AbortSignal),
      })
      expect(store.items).toEqual([])
      expect(store.total).toBe(0)
    })

    it('keeps an earlier page and status check from undoing a confirmed removal', async () => {
      const store = await seedFavorites([row])
      const page = Promise.withResolvers<FavoritePage>()
      const status = Promise.withResolvers<{ is_favorited: boolean }>()
      favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
      favoriteServiceMocks.check.mockReturnValueOnce(status.promise)
      const loading = store.loadMore()
      const checking = store.checkFavorited(uppercase)

      expect(await store.removeFavoriteByPostId(id)).toEqual({ success: true, data: row })
      page.resolve({ items: [row], has_more: false, next_cursor: null })
      status.resolve({ is_favorited: true })
      expect(await loading).toBe(true)
      expect(store.items).toEqual([])
      expect(await checking).toBe(false)
      expect(await store.checkFavorited(uppercase)).toBe(false)
      expect(favoriteServiceMocks.check).toHaveBeenCalledOnce()
    })

    it('uses the loaded row on a failed check and rechecks a reappearing favorite', async () => {
      const store = await seedFavorites([row])
      favoriteServiceMocks.check.mockRejectedValueOnce(new Error('offline'))
      expect(await store.checkFavorited(id)).toBe(true)
      await store.removeFavoriteByPostId(id)

      favoriteServiceMocks.list.mockResolvedValueOnce({ items: [row], has_more: false })
      expect(await store.fetchFavorites(true)).toBe(true)
      favoriteServiceMocks.check.mockResolvedValueOnce({ is_favorited: true })
      expect(await store.checkFavorited(id)).toBe(true)
      expect(await store.checkFavorited(uppercase)).toBe(true)
      expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(2)
    })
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

  it.each([true, false])(
    'uses a concurrent check result of %s over the loaded list when an older check fails',
    async (saved) => {
      const original = favoriteFixture(10, 1)
      const store = await seedFavorites(saved ? [] : [original])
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

  it('keeps unknown favorite status distinct from a confirmed negative on a partial list', async () => {
    const original = favoriteFixture(10, 1)
    const store = await seedFavorites([original])
    favoriteServiceMocks.check.mockRejectedValue(new Error('Offline'))

    expect(await store.getFavoriteStatus(original.post_id)).toBe(true)
    expect(await store.getFavoriteStatus(postId(2))).toBeUndefined()
    favoriteServiceMocks.check.mockResolvedValueOnce({ is_favorited: false })
    expect(await store.getFavoriteStatus(postId(2))).toBe(false)
    expect(await store.getFavoriteStatus(postId(2))).toBe(false)
    expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(3)
  })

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
      const store = await seedFavorites(expected ? [] : [original])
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
    const store = await seedFavorites([])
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
    const store = await seedFavorites([])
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
    const store = await seedFavorites([])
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

  it.each(['resolve', 'reject'] as const)(
    'keeps a confirmed removal when an older reset summary later %ss',
    async (outcome) => {
      const original = favoriteFixture(10, 1)
      const store = await seedFavorites([original])
      const summary = Promise.withResolvers<{ total: number }>()
      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [original],
        next_cursor: null,
        has_more: false,
      })
      favoriteServiceMocks.getSummary.mockReturnValueOnce(summary.promise)

      expect(await store.fetchFavorites(true)).toBe(true)
      expect(store.total).toBe(1)
      expect(await store.removeFavorite(original.id)).toEqual({ success: true })
      expect(store.total).toBe(0)

      if (outcome === 'resolve') summary.resolve({ total: 1 })
      else summary.reject(new Error('Summary became unavailable'))
      await summary.promise.catch(() => undefined)
      await Promise.resolve()

      expect(store.total).toBe(0)
    }
  )

  it.each([
    { summaryCount: 'missing', summary: {}, expectedTotal: 8 },
    { summaryCount: 'valid zero', summary: { total: 0 }, expectedTotal: 0 },
  ])('handles a $summaryCount count in the restore summary', async ({ summary, expectedTotal }) => {
    const original = favoriteFixture(10, 1)
    const retained = favoriteFixture(11, 2)
    favoriteServiceMocks.getSummary.mockResolvedValueOnce({ total: 7 })
    const store = await seedFavorites([retained])
    expect(store.total).toBe(7)
    favoriteServiceMocks.create.mockResolvedValueOnce(original)
    favoriteServiceMocks.getSummary.mockResolvedValueOnce(summary)

    expect(await store.restoreFavorite(original)).toEqual({ success: true })
    expect(store.items).toEqual([original, retained])
    expect(store.total).toBe(expectedTotal)
  })

  it('keeps the confirmed total when the restore summary fails on a partial list', async () => {
    const original = favoriteFixture(10, 1)
    const store = await seedFavorites([favoriteFixture(11, 2)])
    store.total = 7
    favoriteServiceMocks.create.mockResolvedValueOnce(original)
    favoriteServiceMocks.getSummary.mockRejectedValueOnce(new Error('Summary unavailable'))

    expect(await store.restoreFavorite(original)).toEqual({ success: true })
    expect(store.total).toBe(8)
  })

  it.each(['missing', 'rejected'] as const)(
    'keeps an unknown total after restoring an item with a %s summary',
    async (outcome) => {
      const original = favoriteFixture(10, 1)
      const retained = favoriteFixture(11, 2)
      const store = useFavoritesStore()
      favoriteServiceMocks.list.mockResolvedValueOnce({
        items: [retained],
        next_cursor: 'opaque:initial-page',
        has_more: true,
      })
      favoriteServiceMocks.getSummary.mockResolvedValueOnce({})
      expect(await store.fetchFavorites(true)).toBe(true)
      expect(store.total).toBeNull()
      favoriteServiceMocks.create.mockResolvedValueOnce(original)
      if (outcome === 'missing') favoriteServiceMocks.getSummary.mockResolvedValueOnce({})
      else favoriteServiceMocks.getSummary.mockRejectedValueOnce(new Error('Summary unavailable'))

      expect(await store.restoreFavorite(original)).toEqual({ success: true })
      expect(store.items).toEqual([original, retained])
      expect(store.total).toBeNull()
    }
  )

  it('isolates pending checks across reset even when an old check settles first', async () => {
    const original = favoriteFixture(10, 1)
    const store = await seedFavorites([])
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

  it.each(['add', 'restore', 'removeById', 'removeByPost'] as const)(
    'accepts a check response after a failed %s mutation',
    async (action) => {
      const original = favoriteFixture(10, 1)
      const expected = action === 'removeById' || action === 'removeByPost'
      const store = await seedFavorites(expected ? [original] : [])
      const check = Promise.withResolvers<{ is_favorited: boolean }>()
      favoriteServiceMocks.check.mockReturnValueOnce(check.promise)
      const read = store.checkFavorited(original.post_id)
      const failure = new Error('Expected mutation failure')
      favoriteServiceMocks.create.mockRejectedValueOnce(failure)
      favoriteServiceMocks.remove.mockRejectedValueOnce(failure)
      favoriteServiceMocks.removeByPostId.mockRejectedValueOnce(failure)
      const mutation =
        action === 'add'
          ? store.addFavorite(original.post_id)
          : action === 'restore'
            ? store.restoreFavorite(original)
            : action === 'removeById'
              ? store.removeFavorite(original.id)
              : store.removeFavoriteByPostId(original.post_id)
      expect(await mutation).toMatchObject({ success: false })

      check.resolve({ is_favorited: expected })
      expect(await read).toBe(expected)
      expect(await store.checkFavorited(original.post_id)).toBe(expected)
      expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(1)
    }
  )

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

  it.each([
    { folder: 'Archive', tag: 'live', visible: false },
    { folder: 'Tour', tag: 'studio', visible: false },
    { folder: 'Tour', tag: 'live', visible: true },
  ])(
    'applies the latest folder and tag to a pending addition ($folder, $tag)',
    async ({ folder, tag, visible }) => {
      const retained = favoriteFixture(20, 2)
      const added = favoriteFixture(10, 1, { folder_name: folder, tags: [tag] })
      const store = await seedFavorites([retained])
      const created = Promise.withResolvers<FavoriteResponse>()
      favoriteServiceMocks.create.mockReturnValueOnce(created.promise)
      const adding = store.addFavorite(added.post_id)
      store.currentFolder = 'Tour'
      store.currentTag = 'live'
      const page = Promise.withResolvers<FavoritePage>()
      favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
      const loading = store.loadMore()

      created.resolve(added)
      expect(await adding).toEqual({ success: true, data: added })
      const expected = visible ? [added, retained] : [retained]
      expect(store.items).toEqual(expected)
      expect(store.total).toBe(2)
      expect(await store.checkFavorited(added.post_id)).toBe(true)
      expect(favoriteServiceMocks.check).not.toHaveBeenCalled()

      page.resolve({ items: [favoriteFixture(10, 1)], next_cursor: null, has_more: false })
      expect(await loading).toBe(true)
      expect(store.items).toEqual(expected)
    }
  )

  it.each(['notes', 'folder'] as const)(
    'keeps the confirmed %s edit when an older list refresh finishes',
    async (field) => {
      const original = favoriteFixture(10, 1)
      const retained = favoriteFixture(20, 2)
      const store = await seedFavorites([original, retained])
      store.currentFolder = 'Tour'
      store.currentTag = 'live'
      const page = Promise.withResolvers<FavoritePage>()
      favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
      const read = store.fetchFavorites(true)
      const changes = field === 'folder' ? { folder_name: 'Archive' } : { notes: 'Saved' }
      const edited = { ...original, ...changes }
      favoriteServiceMocks.update.mockResolvedValueOnce(edited)
      expect(await store.updateFavorite(original.id, changes)).toEqual({
        success: true,
        data: edited,
      })
      const expected = field === 'folder' ? [retained] : [edited, retained]
      expect(store.items).toEqual(expected)
      expect(store.total).toBe(2)

      page.resolve({ items: [original, retained], next_cursor: 'after-edit', has_more: true })
      expect(await read).toBe(true)
      expect(store.items).toEqual(expected)
      expect(store.nextCursor).toBe('after-edit')
    }
  )

  it('rejects an edit for a different post without changing the saved favorite', async () => {
    const original = favoriteFixture(10, 1)
    const wrongPost = favoriteFixture(10, 2, { notes: 'Wrong post' })
    const store = await seedFavorites([original])
    favoriteServiceMocks.update.mockResolvedValueOnce(wrongPost)

    expect(await store.updateFavorite(original.id, { notes: 'Saved' })).toEqual({
      success: false,
      error: 'favorite.error.updateFailed',
    })
    expect(store.items).toEqual([original])
  })

  it('accepts equivalent post IDs in edits without changing the saved post ID', async () => {
    const postId = assertUuidV7String('01900000-0000-7000-8000-000000000abc')
    const original = favoriteFixture(10, 1, {
      post_id: postId,
      post: { id: postId, title: 'Post' },
    })
    const store = await seedFavorites([original])
    const response = {
      ...original,
      post_id: assertUuidV7String(postId.toUpperCase()),
      notes: 'Saved',
    }
    favoriteServiceMocks.update.mockResolvedValueOnce(response)

    expect(await store.updateFavorite(original.id, { notes: 'Saved' })).toEqual({
      success: true,
      data: response,
    })
    expect(store.items).toEqual([{ ...original, notes: 'Saved' }])
  })

  it('preserves cached tags and preview when an edit omits them but clears explicit nulls', async () => {
    const original = favoriteFixture(10, 1)
    const store = await seedFavorites([original])
    store.currentTag = 'live'
    const response = {
      id: original.id,
      post_id: original.post_id,
      created_at: original.created_at,
      notes: null,
    }
    favoriteServiceMocks.update.mockResolvedValueOnce(response)
    expect(await store.updateFavorite(original.id, { notes: null })).toMatchObject({
      success: true,
    })
    expect(store.items).toEqual([{ ...original, notes: null }])
    favoriteServiceMocks.update.mockResolvedValueOnce({ ...response, tags: null })
    expect(await store.updateFavorite(original.id, { notes: null })).toMatchObject({
      success: true,
    })
    expect(store.items).toEqual([])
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

  it.each([
    { mode: 'reset', method: 'favoriteId' },
    { mode: 'reset', method: 'postId' },
    { mode: 'append', method: 'favoriteId' },
    { mode: 'append', method: 'postId' },
  ] as const)(
    'keeps a confirmed $method removal when an older $mode page settles',
    async ({ mode, method }) => {
      const original = favoriteFixture(10, 1)
      const cachedOnly = favoriteFixture(20, 2)
      const serverFirst = favoriteFixture(30, 3, { notes: 'Server first' })
      const serverLast = favoriteFixture(40, 4, { notes: 'Server last' })
      const store = await seedFavorites([original, cachedOnly])
      const page = Promise.withResolvers<FavoritePage>()
      favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
      const read = mode === 'reset' ? store.fetchFavorites(true) : store.loadMore()

      expect(
        await (method === 'favoriteId'
          ? store.removeFavorite(original.id)
          : store.removeFavoriteByPostId(original.post_id))
      ).toEqual(method === 'favoriteId' ? { success: true } : { success: true, data: original })
      expect(store.items).toEqual([cachedOnly])

      page.resolve({
        items: [serverFirst, { ...original, notes: 'Old snapshot' }, serverLast],
        next_cursor: 'opaque:after-removal==',
        has_more: true,
      })
      expect(await read).toBe(true)
      expect(store.items).toEqual(
        mode === 'reset' ? [serverFirst, serverLast] : [cachedOnly, serverFirst, serverLast]
      )
      expect(await store.checkFavorited(original.post_id)).toBe(false)
      expect(favoriteServiceMocks.check).not.toHaveBeenCalled()
      expect(store.nextCursor).toBe('opaque:after-removal==')
      expect(store.hasMore).toBe(true)
      expect(store.isLoading).toBe(false)
      expect(store.error).toBeNull()
    }
  )

  describe('removing equivalent favorite UUIDs', () => {
    const original = favoriteFixture(10, 1, {
      id: assertUuidV7String('01900000-0000-7000-8000-000000000abc'),
    })
    const uppercaseId = assertUuidV7String(original.id.toUpperCase())

    it('shares a concurrent removal and decrements the summary once', async () => {
      const store = await seedFavorites([original])
      store.total = 4
      const removal = Promise.withResolvers<void>()
      favoriteServiceMocks.remove.mockReturnValueOnce(removal.promise)

      const first = store.removeFavorite(uppercaseId)
      const second = store.removeFavorite(original.id)
      removal.resolve()

      expect(await Promise.all([first, second])).toEqual([{ success: true }, { success: true }])
      expect(favoriteServiceMocks.remove).toHaveBeenCalledExactlyOnceWith(uppercaseId)
      expect(store.items).toEqual([])
      expect(store.total).toBe(3)
    })

    it('allows another removal after a shared failure', async () => {
      const store = await seedFavorites([original])
      const removal = Promise.withResolvers<void>()
      favoriteServiceMocks.remove.mockReturnValueOnce(removal.promise)

      const first = store.removeFavorite(original.id)
      const second = store.removeFavorite(uppercaseId)
      removal.reject(new Error('unavailable'))

      const failed = { success: false, error: 'favorite.error.removeFailed' }
      expect(await Promise.all([first, second])).toEqual([failed, failed])
      expect(store.items).toEqual([original])
      expect(store.total).toBe(1)
      expect(await store.removeFavorite(uppercaseId)).toEqual({ success: true })
      expect(favoriteServiceMocks.remove.mock.calls).toEqual([[original.id], [uppercaseId]])
      expect(store.items).toEqual([])
    })

    it('removes the loaded row and confirms its post is no longer saved', async () => {
      const store = await seedFavorites([original])

      expect(await store.removeFavorite(uppercaseId)).toEqual({ success: true })
      expect(favoriteServiceMocks.remove).toHaveBeenCalledWith(uppercaseId)
      expect(store.items).toEqual([])
      expect(store.total).toBe(0)
      expect(await store.checkFavorited(original.post_id)).toBe(false)
      expect(favoriteServiceMocks.check).not.toHaveBeenCalled()
    })

    it('omits an unloaded favorite from an older continuation', async () => {
      const retained = favoriteFixture(20, 2)
      const store = await seedFavorites([retained])
      const page = Promise.withResolvers<FavoritePage>()
      favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
      const read = store.loadMore()

      expect(await store.removeFavorite(uppercaseId)).toEqual({ success: true })
      page.resolve({
        items: [original],
        next_cursor: 'opaque:past-removed-favorite',
        has_more: true,
      })
      expect(await read).toBe(true)
      expect(store.items).toEqual([retained])
      expect(store.nextCursor).toBe('opaque:past-removed-favorite')
      expect(store.hasMore).toBe(true)
    })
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
    { mode: 'reset', method: 'favoriteId' },
    { mode: 'append', method: 'postId' },
  ] as const)(
    'accepts the server $mode page after a failed $method removal',
    async ({ mode, method }) => {
      const original = favoriteFixture(10, 1)
      const cachedOnly = favoriteFixture(20, 2)
      const serverRow = favoriteFixture(30, 3, { notes: 'Server row' })
      const refreshedOriginal = { ...original, notes: 'Authoritative server notes' }
      const store = await seedFavorites([original, cachedOnly])
      favoriteServiceMocks.check.mockResolvedValueOnce({ is_favorited: true })
      expect(await store.checkFavorited(original.post_id)).toBe(true)
      const page = Promise.withResolvers<FavoritePage>()
      favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
      const read = mode === 'reset' ? store.fetchFavorites(true) : store.loadMore()
      const removeMock =
        method === 'favoriteId' ? favoriteServiceMocks.remove : favoriteServiceMocks.removeByPostId
      removeMock.mockRejectedValueOnce(new Error('Expected removal failure'))

      const errorCause = expect.any(Error)
      expect(
        await (method === 'favoriteId'
          ? store.removeFavorite(original.id)
          : store.removeFavoriteByPostId(original.post_id))
      ).toEqual({
        success: false,
        error: 'favorite.error.removeFailed',
        ...(method === 'postId' ? { cause: errorCause } : {}),
      })
      page.resolve({
        items: [serverRow, refreshedOriginal],
        next_cursor: 'opaque:after-failure',
        has_more: true,
      })
      expect(await read).toBe(true)
      expect(store.items).toEqual(
        mode === 'reset' ? [serverRow, refreshedOriginal] : [original, cachedOnly, serverRow]
      )
      expect(await store.checkFavorited(original.post_id)).toBe(true)
      expect(favoriteServiceMocks.check).toHaveBeenCalledTimes(1)
      expect(store.nextCursor).toBe('opaque:after-failure')
      expect(store.hasMore).toBe(true)
    }
  )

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

  it('allows a subsequent authoritative read to include a previously removed post', async () => {
    const original = favoriteFixture(10, 1)
    const retained = favoriteFixture(20, 2)
    const authoritative = { ...original, notes: 'Later server state' }
    const store = await seedFavorites([original, retained])
    const page = Promise.withResolvers<FavoritePage>()
    favoriteServiceMocks.list.mockReturnValueOnce(page.promise)
    const read = store.fetchFavorites(true)
    expect(await store.removeFavoriteByPostId(original.post_id)).toEqual({
      success: true,
      data: original,
    })
    page.resolve({ items: [original, retained], next_cursor: null, has_more: false })
    expect(await read).toBe(true)
    const afterOldRead = [...store.items]
    expect(await store.checkFavorited(original.post_id)).toBe(false)
    expect(favoriteServiceMocks.check).not.toHaveBeenCalled()

    favoriteServiceMocks.list.mockResolvedValueOnce({
      items: [authoritative, retained],
      next_cursor: null,
      has_more: false,
    })
    expect(await store.fetchFavorites(true)).toBe(true)
    expect({ afterOldRead, afterNewRead: store.items }).toEqual({
      afterOldRead: [retained],
      afterNewRead: [authoritative, retained],
    })
    favoriteServiceMocks.check.mockResolvedValueOnce({ is_favorited: true })
    expect(await store.checkFavorited(original.post_id)).toBe(true)
    expect(favoriteServiceMocks.check).toHaveBeenCalledExactlyOnceWith(original.post_id)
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
