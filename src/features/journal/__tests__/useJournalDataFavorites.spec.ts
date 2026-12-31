import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, reactive, ref, watch, type EffectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import type { FavoriteResponse, ListFavoritesParams } from '@/api/favoriteService'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { useFavoritesStore } from '@/stores/favorites'
import { useSettingsStore } from '@/stores/settings'
import { assertUuidV7String } from '@/types/publicId'
import { useJournalData } from '../useJournalData'

const mocks = vi.hoisted(() => ({
  route: { query: {} as Record<string, string> },
  auth: { user: { id: 'account' } as { id: string } | undefined, isAuthenticated: true },
  list: vi.fn(),
  summary: vi.fn(),
  getPost: vi.fn(),
  posts: vi.fn(),
}))
vi.mock('vue-router', () => ({ useRoute: () => mocks.route }))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => useFavoritesStore(),
}))
vi.mock('@/api/favoriteService', () => ({
  favoriteService: { list: mocks.list, getSummary: mocks.summary },
}))
vi.mock('@/api/postService', () => ({
  postService: { listPosts: mocks.posts, getPost: mocks.getPost },
}))
vi.mock('@/api/searchService', () => ({ searchService: {} }))
vi.mock('@/api/scheduleService', () => ({ scheduleService: {} }))
vi.mock('@/api/discussionService', () => ({ discussionService: {} }))
vi.mock('../models', () => ({
  favoriteModel: (item: FavoriteResponse) => ({ id: item.post_id }),
  postModel: (item: unknown) => item,
}))

type FavoritePage = { items: FavoriteResponse[]; has_more: boolean; next_cursor: string | null }
function favorite(index: number): FavoriteResponse {
  const id = assertUuidV7String(`0195fe30-6f9d-7f31-9e6f-${String(index).padStart(12, '0')}`)
  return { id, post_id: id, created_at: '2026-11-07T12:00:00Z' }
}
function favoritePage(count: number, next: string | null = null, offset = 0): FavoritePage {
  return {
    items: Array.from({ length: count }, (_, index) => favorite(offset + index)),
    has_more: next !== null,
    next_cursor: next,
  }
}
function heldPage() {
  let complete!: (value: FavoritePage) => void
  let fail!: (cause: Error) => void
  const promise = new Promise<FavoritePage>((resolve, reject) => {
    complete = resolve
    fail = reject
  })
  return { promise, complete, fail }
}
let pinia: ReturnType<typeof createPinia>
let scope: EffectScope
function start(page = ref('favorites')) {
  scope = effectScope()
  return scope.run(() => useJournalData(page))!
}
beforeEach(() => {
  vi.resetAllMocks()
  pinia = createPinia()
  setActivePinia(pinia)
  mocks.route = reactive({ query: {} })
  mocks.auth = reactive({ user: { id: 'account' }, isAuthenticated: true })
  mocks.getPost.mockRejectedValue(new Error('Keep the saved summary'))
  mocks.summary.mockResolvedValue({ total: 25 })
  mocks.posts.mockResolvedValue({
    items: [{ id: 'public' }],
    has_more: true,
    next_cursor: 'public-next',
  })
})
afterEach(() => {
  scope?.stop()
  disposePinia(pinia)
})

describe('journal favorites store synchronization', () => {
  it('paginates the unnamed group with the exact tag and starts over when cleared', async () => {
    mocks.route.query = { uncategorized: 'true', tag: '写真, "live"' }
    mocks.list
      .mockResolvedValueOnce(favoritePage(1, 'next'))
      .mockResolvedValueOnce(favoritePage(1, null, 1))
      .mockResolvedValueOnce(favoritePage(3))
    const data = start()
    await flushPromises()
    await data.load(true)
    expect(data.posts.value).toHaveLength(2)
    mocks.route.query = { tag: '写真, "live"' }
    await flushPromises()
    expect(mocks.list.mock.calls.map(([params]) => params)).toEqual([
      { limit: 20, cursor: null, uncategorized: true, tag: '写真, "live"' },
      { limit: 20, cursor: 'next', uncategorized: true, tag: '写真, "live"' },
      { limit: 20, cursor: null, tag: '写真, "live"' },
    ])
    expect(data.posts.value).toHaveLength(3)
  })

  it('loads folder and tag from the URL and keeps both on every page', async () => {
    mocks.route.query = { folder: 'Photography / 2026', tag: 'live & stage' }
    mocks.list
      .mockResolvedValueOnce(favoritePage(1, 'folder-next'))
      .mockResolvedValueOnce(favoritePage(1, null, 1))
    const data = start()
    await flushPromises()
    await data.load(true)

    expect(mocks.list.mock.calls.map(([params]) => params)).toEqual([
      { limit: 20, cursor: null, folder_name: 'Photography / 2026', tag: 'live & stage' },
      { limit: 20, cursor: 'folder-next', folder_name: 'Photography / 2026', tag: 'live & stage' },
    ])
    expect(data.posts.value).toHaveLength(2)
    expect(data.hasMore.value).toBe(false)
  })

  it('restarts from the first page on classification changes and ignores the old continuation', async () => {
    const oldPage = heldPage()
    const filteredPage = heldPage()
    mocks.list
      .mockResolvedValueOnce(favoritePage(1, 'all-next'))
      .mockReturnValueOnce(oldPage.promise)
      .mockReturnValueOnce(filteredPage.promise)
    const data = start()
    await flushPromises()
    const more = data.load(true)
    mocks.route.query = { folder: 'Stage' }
    await flushPromises()
    expect(mocks.list.mock.calls[1]?.[1].signal.aborted).toBe(true)
    expect(mocks.list).toHaveBeenLastCalledWith(
      { limit: 20, cursor: null, folder_name: 'Stage' },
      expect.anything()
    )
    expect(data.resourceStates.value.posts).toBe('loading')
    expect(data.posts.value).toEqual([])
    filteredPage.complete(favoritePage(1, 'stage-next', 3))
    await flushPromises()
    oldPage.complete(favoritePage(1, 'stale-next', 2))
    await more
    await flushPromises()
    expect(data.posts.value.map(({ id }) => id)).toEqual([favorite(3).post_id])
    expect(data.hasMore.value).toBe(true)
    expect(data.resourceStates.value.posts).toBe('ready')
  })

  it('follows external URL changes and clears a previously active store filter', async () => {
    useFavoritesStore().setFilter({ folder: 'Not in this URL', tag: 'old' }, false)
    mocks.list.mockResolvedValue(favoritePage(1))
    const data = start()
    await flushPromises()
    expect(mocks.list).toHaveBeenLastCalledWith({ limit: 20, cursor: null }, expect.anything())
    mocks.route.query = { folder: 'Stage', tag: 'live' }
    await flushPromises()
    mocks.route.query = { tag: 'live' }
    await flushPromises()
    mocks.route.query = {}
    await flushPromises()
    expect(mocks.list.mock.calls.map(([params]) => [params.folder_name, params.tag])).toEqual([
      [undefined, undefined],
      ['Stage', 'live'],
      [undefined, 'live'],
      [undefined, undefined],
    ])
    expect(data.resourceStates.value.posts).toBe('ready')
  })

  it('retries a failed filtered first page without a stale continuation cursor', async () => {
    mocks.list
      .mockResolvedValueOnce(favoritePage(1, 'old-next'))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(favoritePage(1, null, 1))
    const data = start()
    await flushPromises()
    mocks.route.query = { tag: 'live' }
    await flushPromises()
    expect(data.resourceStates.value.posts).toBe('error')
    expect(data.hasMore.value).toBe(false)
    await data.load()
    expect(mocks.list).toHaveBeenLastCalledWith(
      { limit: 20, cursor: null, tag: 'live' },
      expect.anything()
    )
    expect(data.resourceStates.value.posts).toBe('ready')
  })

  it('does not reload public content for favorites-only URL filters', async () => {
    const data = start(ref('explore'))
    await flushPromises()
    mocks.route.query = { folder: 'Stage', tag: 'live' }
    await flushPromises()
    expect(mocks.posts).toHaveBeenCalledTimes(1)
    expect(mocks.list).not.toHaveBeenCalled()
    expect(data.resourceStates.value.posts).toBe('ready')
  })

  it('publishes hydrated details to shallow page watchers without replacing other records', async () => {
    const first = Promise.withResolvers<unknown>()
    const second = Promise.withResolvers<unknown>()
    mocks.list.mockResolvedValue(favoritePage(2))
    mocks.getPost.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const data = start()
    await flushPromises()
    const initial = data.posts.value
    const published = vi.fn()
    scope.run(() => watch(() => data.posts.value, published))

    second.resolve({})
    await flushPromises()
    expect(data.posts.value).not.toBe(initial)
    expect(data.posts.value[0]).toBe(initial[0])
    expect(data.posts.value[1]).not.toBe(initial[1])
    expect(published).toHaveBeenCalledOnce()
    const afterSecond = data.posts.value

    first.resolve({})
    await flushPromises()
    expect(data.posts.value).not.toBe(afterSecond)
    expect(data.posts.value[0]).not.toBe(initial[0])
    expect(data.posts.value[1]).toBe(afterSecond[1])
    expect(published).toHaveBeenCalledTimes(2)
    expect(mocks.getPost).toHaveBeenCalledTimes(2)
  })

  it.each([10, 50])(
    'restarts an empty initial request when the page size changes to %s',
    async (pageSize) => {
      const initial = heldPage()
      const replacement = heldPage()
      mocks.list.mockReturnValueOnce(initial.promise).mockReturnValueOnce(replacement.promise)
      const data = start()
      await nextTick()
      expect(mocks.list).toHaveBeenCalledTimes(1)

      const initialRequest = mocks.list.mock.calls[0]!
      useSettingsStore().applyPreferences({ posts_per_page: pageSize })
      await flushPromises()

      expect(mocks.list).toHaveBeenCalledTimes(2)
      expect(initialRequest[1].signal?.aborted).toBe(true)
      expect(mocks.list).toHaveBeenLastCalledWith(
        { limit: pageSize, cursor: null },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )

      replacement.complete(favoritePage(pageSize, 'replacement-next'))
      await flushPromises()
      expect(data.posts.value).toHaveLength(pageSize)
      expect(data.hasMore.value).toBe(true)

      initial.complete(favoritePage(20, 'stale-next'))
      await flushPromises()
      expect(data.posts.value).toHaveLength(pageSize)
      expect(data.hasMore.value).toBe(true)
      expect(data.resourceStates.value.posts).toBe('ready')
      expect(data.loading.value).toBe(false)
    }
  )

  it.each([
    { before: favoritePage(15), after: favoritePage(10, 'next-ten'), pageSize: 10 },
    { before: favoritePage(20, 'next-twenty'), after: favoritePage(25), pageSize: 50 },
  ])(
    'syncs pagination when restored remote preferences change the page size to $pageSize',
    async ({ before, after, pageSize }) => {
      const replacement = heldPage()
      mocks.list.mockResolvedValueOnce(before).mockReturnValueOnce(replacement.promise)
      const data = start()
      await flushPromises()
      expect(data.posts.value.map(({ id }) => id)).toEqual(
        before.items.map(({ post_id }) => post_id)
      )
      expect(data.hasMore.value).toBe(before.has_more)

      useSettingsStore().applyPreferences({ posts_per_page: pageSize })
      await flushPromises()
      expect(mocks.list).toHaveBeenLastCalledWith(
        { limit: pageSize, cursor: null },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(data.loading.value).toBe(true)
      expect(data.resourceStates.value.posts).toBe('loading')

      replacement.complete(after)
      await flushPromises()
      expect(data.posts.value.map(({ id }) => id)).toEqual(
        after.items.map(({ post_id }) => post_id)
      )
      expect(data.hasMore.value).toBe(after.has_more)
      expect(data.resourceStates.value.posts).toBe('ready')
      expect(data.loading.value).toBe(false)
      expect(data.error.value).toBe('')

      mocks.list.mockResolvedValueOnce(favoritePage(5, null, 10))
      await data.load(true)
      await flushPromises()
      expect(mocks.list).toHaveBeenCalledTimes(after.has_more ? 3 : 2)
      expect(mocks.list).toHaveBeenLastCalledWith(
        { limit: pageSize, cursor: after.next_cursor },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(data.posts.value).toHaveLength(after.has_more ? 15 : after.items.length)
      expect(data.hasMore.value).toBe(false)
    }
  )

  it('reports an independent reload failure and clears it when the real store recovers', async () => {
    mocks.list
      .mockResolvedValueOnce(favoritePage(15, 'old-next'))
      .mockRejectedValueOnce(new Error('Offline'))
    const data = start()
    await flushPromises()

    useSettingsStore().applyPreferences({ posts_per_page: 10 })
    await flushPromises()
    expect(data.posts.value).toHaveLength(15)
    expect(data.resourceStates.value.posts).toBe('error')
    expect(data.error.value).not.toBe('')
    expect(data.loading.value).toBe(false)

    expect(data.hasMore.value).toBe(false)
    expect(useFavoritesStore().nextCursor).toBe('old-next')
    await data.load(true)
    expect(mocks.list).toHaveBeenCalledTimes(2)

    const recovery = heldPage()
    mocks.list.mockReturnValueOnce(recovery.promise)
    const recovering = useFavoritesStore().fetchFavorites(true)
    await nextTick()
    expect(data.resourceStates.value.posts).toBe('loading')
    expect(data.error.value).toBe('')
    recovery.complete(favoritePage(10, 'recovered-next'))
    await recovering
    await flushPromises()
    expect(data.posts.value).toHaveLength(10)
    expect(data.resourceStates.value.posts).toBe('ready')
    expect(data.hasMore.value).toBe(true)
    expect(data.loading.value).toBe(false)
    expect(data.error.value).toBe('')
  })

  it('rejects a cursor cycle and retries from the last good favorites page', async () => {
    mocks.list
      .mockResolvedValueOnce(favoritePage(1, 'A'))
      .mockResolvedValueOnce(favoritePage(1, 'B', 1))
      .mockResolvedValueOnce(favoritePage(1, 'A', 2))
      .mockResolvedValueOnce(favoritePage(1, null, 3))
    const data = start()
    await flushPromises()
    await data.load(true)
    await data.load(true)

    expect(data.resourceStates.value.posts).toBe('error')
    expect(data.posts.value.map(({ id }) => id)).toEqual([favorite(0).id, favorite(1).id])
    expect(data.hasMore.value).toBe(true)

    await data.load(true)
    expect(mocks.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'B' }),
      expect.anything()
    )
    expect(data.posts.value.map(({ id }) => id)).toEqual([
      favorite(0).id,
      favorite(1).id,
      favorite(3).id,
    ])
    expect(data.hasMore.value).toBe(false)
    expect(data.resourceStates.value.posts).toBe('ready')
  })

  it('keeps the two legacy posts returned by a successful continuation retry', async () => {
    const second = favorite(1).post_id
    const third = favorite(2).post_id
    mocks.list
      .mockResolvedValueOnce(favoritePage(1, 'next-page'))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({
        items: [{ post_id: second }, { post_id: third }, { post_id: second }],
        has_more: false,
      })
    const data = start()
    await flushPromises()
    await data.load(true)
    expect(data.resourceStates.value.posts).toBe('error')
    await data.load(true)
    expect(mocks.list.mock.calls.map(([params]) => params.cursor)).toEqual([
      null,
      'next-page',
      'next-page',
    ])
    expect(data.posts.value.map(({ id }) => id)).toEqual([favorite(0).post_id, second, third])
    expect(data.resourceStates.value.posts).toBe('ready')
    expect(data.hasMore.value).toBe(false)
  })

  it('retries a failed continuation with the same cursor and keeps existing favorites', async () => {
    mocks.list
      .mockResolvedValueOnce(favoritePage(20, 'next-page'))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(favoritePage(5, null, 20))
    const data = start()
    await flushPromises()
    await data.load(true)
    expect(data.resourceStates.value.posts).toBe('error')
    expect(data.posts.value).toHaveLength(20)
    expect(data.hasMore.value).toBe(true)

    await data.load(true)
    expect(mocks.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'next-page' }),
      expect.anything()
    )
    expect(data.posts.value).toHaveLength(25)
    expect(data.hasMore.value).toBe(false)
    expect(data.resourceStates.value.posts).toBe('ready')
  })

  it.each(['aborted', 'late', 'late failure'] as const)(
    'follows the replacement request when the original journal load is %s',
    async (completion) => {
      mocks.list.mockResolvedValueOnce(favoritePage(15))
      const favorites = useFavoritesStore()
      await favorites.fetchFavorites(true)
      const original = heldPage()
      const replacement = heldPage()
      mocks.list
        .mockImplementationOnce((_params: ListFavoritesParams, config: RequestConfig) => {
          if (completion === 'aborted')
            config.signal?.addEventListener('abort', () => original.fail(new Error('Aborted')), {
              once: true,
            })
          return original.promise
        })
        .mockReturnValueOnce(replacement.promise)
      const data = start()
      await flushPromises()

      useSettingsStore().applyPreferences({ posts_per_page: 10 })
      await flushPromises()
      expect(mocks.list.mock.calls[1]![1].signal.aborted).toBe(true)
      expect(data.loading.value).toBe(true)
      expect(data.resourceStates.value.posts).toBe('loading')
      expect(data.error.value).toBe('')

      replacement.complete(favoritePage(10, 'replacement-next'))
      await flushPromises()
      expect(data.posts.value).toHaveLength(10)
      expect(data.hasMore.value).toBe(true)
      expect(data.resourceStates.value.posts).toBe('ready')
      expect(data.loading.value).toBe(false)
      expect(data.error.value).toBe('')

      if (completion === 'late failure') original.fail(new Error('Stale request'))
      else original.complete(favoritePage(1))
      await flushPromises()
      expect(data.posts.value).toHaveLength(10)
      expect(data.hasMore.value).toBe(true)
      expect(data.resourceStates.value.posts).toBe('ready')
      expect(data.error.value).toBe('')
    }
  )

  it('keeps reference fixtures isolated from real favorites reloads', async () => {
    mocks.route.query['journal-fixture'] = 'reference'
    const data = start()
    await vi.waitFor(() => expect(data.resourceStates.value.posts).toBe('ready'))
    const replacement = heldPage()
    mocks.list.mockReturnValueOnce(replacement.promise)
    const reloading = useFavoritesStore().fetchFavorites(true)
    await nextTick()
    expect(data.loading.value).toBe(false)
    replacement.complete(favoritePage(10, 'private-next'))
    await reloading
    await flushPromises()
    expect(data.posts.value).toEqual([])
    expect(data.hasMore.value).toBe(false)
    expect(data.resourceStates.value.posts).toBe('ready')
  })

  it('drops both cached and in-flight details after a same-account session reset', async () => {
    const pending = Promise.withResolvers<unknown>()
    const saved = favoritePage(2)
    mocks.list.mockResolvedValue(saved)
    mocks.getPost
      .mockResolvedValueOnce({ title: 'Loaded detail' })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ title: 'Current detail' })
    const data = start()
    await flushPromises()
    expect(mocks.getPost).toHaveBeenCalledTimes(2)

    resetPrivateSessionState()
    expect(mocks.getPost.mock.calls[1]?.[1].signal.aborted).toBe(true)
    await flushPromises()

    expect(mocks.list).toHaveBeenCalledTimes(2)
    const ids = saved.items.map(({ post_id }) => post_id)
    expect(mocks.getPost.mock.calls.map(([id]) => id)).toEqual([...ids, ...ids])
    const current = data.posts.value
    expect(current.map(({ id }) => id)).toEqual(ids)
    pending.resolve({ title: 'Old detail' })
    await flushPromises()
    expect(data.posts.value).toBe(current)
  })

  it.each(['account', 'other'])('reloads once when a new session starts for %s', async (id) => {
    const previous = heldPage()
    const current = heldPage()
    mocks.list
      .mockResolvedValueOnce(favoritePage(1, 'previous-next'))
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(current.promise)
    const data = start()
    await flushPromises()
    const continuation = data.load(true)

    resetPrivateSessionState()
    mocks.auth.user = { id }
    await flushPromises()
    expect(mocks.list.mock.calls[1]![1].signal.aborted).toBe(true)
    expect(mocks.list).toHaveBeenCalledTimes(3)
    expect(mocks.list.mock.calls[2]![0].cursor).toBeNull()
    expect(data.posts.value).toEqual([])
    expect(data.resourceStates.value.posts).toBe('loading')

    current.complete(favoritePage(1, null, 2))
    await flushPromises()
    previous.complete(favoritePage(1, 'stale-next', 1))
    await continuation
    await flushPromises()
    expect(data.posts.value.map(({ id }) => id)).toEqual([favorite(2).post_id])
    expect(data.resourceStates.value.posts).toBe('ready')
    expect(data.hasMore.value).toBe(false)
  })

  it('does not reload the public feed on a private session reset', async () => {
    const data = start(ref('explore'))
    await flushPromises()
    resetPrivateSessionState()
    await flushPromises()
    expect(mocks.posts).toHaveBeenCalledTimes(1)
    expect(mocks.list).not.toHaveBeenCalled()
    expect(data.posts.value.map(({ id }) => id)).toEqual(['public'])
  })

  it('clears private pagination and loading on logout during an independent reload', async () => {
    const replacement = heldPage()
    mocks.list
      .mockResolvedValueOnce(favoritePage(20, 'private-next'))
      .mockReturnValueOnce(replacement.promise)
    const data = start()
    await flushPromises()
    useSettingsStore().applyPreferences({ posts_per_page: 10 })
    await flushPromises()

    resetPrivateSessionState()
    mocks.auth.user = undefined
    mocks.auth.isAuthenticated = false
    await flushPromises()
    expect(mocks.list).toHaveBeenCalledTimes(2)
    expect(data.posts.value).toEqual([])
    expect(data.hasMore.value).toBe(false)
    expect(data.resourceStates.value.posts).toBe('ready')
    expect(data.loading.value).toBe(false)
    replacement.complete(favoritePage(10, 'stale-private-next'))
    await flushPromises()
    expect(data.posts.value).toEqual([])
    expect(data.hasMore.value).toBe(false)
  })

  it('keeps a late favorites reload from overwriting the next public feed', async () => {
    const replacement = heldPage()
    mocks.list.mockResolvedValueOnce(favoritePage(15)).mockReturnValueOnce(replacement.promise)
    const page = ref('favorites')
    const data = start(page)
    await flushPromises()
    useSettingsStore().applyPreferences({ posts_per_page: 10 })
    await flushPromises()

    page.value = 'explore'
    await flushPromises()
    replacement.complete(favoritePage(10))
    await flushPromises()
    expect(data.posts.value.map(({ id }) => id)).toEqual(['public'])
    expect(data.hasMore.value).toBe(true)
    expect(data.resourceStates.value.posts).toBe('ready')
    expect(data.loading.value).toBe(false)
    expect(data.error.value).toBe('')
  })
})
