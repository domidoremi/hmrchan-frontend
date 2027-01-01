import { effectScope, nextTick, reactive, ref, type EffectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FavoriteResponse } from '@/api/favoriteService'
import { assertUuidV7String } from '@/types/publicId'
import { useJournalData } from '../useJournalData'

const mocks = vi.hoisted(() => ({
  route: { query: {} as Record<string, string> },
  auth: { user: undefined as { id: string } | undefined, isAuthenticated: false },
  favorites: {
    items: [] as FavoriteResponse[],
    hasMore: false,
    hasPaginationError: false,
    isLoading: false,
    error: null as string | null,
    fetchFavorites: vi.fn(),
    setFilter: vi.fn(),
  },
  posts: vi.fn(),
  getPost: vi.fn(),
  search: vi.fn(),
  schedules: vi.fn(),
  discussions: vi.fn(),
  searchDiscussions: vi.fn(),
}))
vi.mock('vue-router', () => ({ useRoute: () => mocks.route }))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
}))
vi.mock('@/api/postService', () => ({
  postService: { listPosts: mocks.posts, getPost: mocks.getPost },
}))
vi.mock('@/api/searchService', () => ({ searchService: { searchPosts: mocks.search } }))
vi.mock('@/api/scheduleService', () => ({ scheduleService: { list: mocks.schedules } }))
vi.mock('@/api/discussionService', () => ({
  discussionService: { list: mocks.discussions, search: mocks.searchDiscussions },
}))
vi.mock('../models', () => ({
  postModel: (v: unknown) => v,
  eventModel: (v: unknown) => v,
  discussionModel: (v: unknown) => v,
  favoriteModel: (v: FavoriteResponse, detail?: { title: string }) => ({
    id: v.post_id,
    title: detail?.title ?? 'summary',
  }),
}))
let scope: EffectScope
const response = (id: string) => ({ items: [{ id }], has_more: false, next_cursor: null })
const favorite = (index: number): FavoriteResponse => ({
  id: assertUuidV7String(`019ab001-0000-7000-8000-00000000000${index}`),
  post_id: assertUuidV7String(`019ab002-0000-7000-8000-00000000000${index}`),
  created_at: '2026-11-07',
})
function start(name: string) {
  scope = effectScope()
  return scope.run(() => useJournalData(ref(name)))!
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.route = reactive({ query: {} })
  mocks.auth = reactive({ user: undefined, isAuthenticated: false })
  mocks.favorites = reactive({
    items: [],
    hasMore: false,
    hasPaginationError: false,
    isLoading: false,
    error: null,
    fetchFavorites: vi.fn().mockResolvedValue(true),
    setFilter: vi.fn(),
  })
  mocks.posts.mockResolvedValue(response('post'))
  mocks.search.mockResolvedValue(response('search'))
  mocks.schedules.mockResolvedValue(response('event'))
  mocks.discussions.mockResolvedValue(response('discussion'))
  mocks.searchDiscussions.mockReset()
})
afterEach(() => scope?.stop())

describe('journal live data', () => {
  it('requests the chosen Explore source and popularity for every page, discarding stale cursors', async () => {
    const late = Promise.withResolvers<ReturnType<typeof response>>()
    mocks.route.query = { source: 'x', sort: 'popular' }
    mocks.posts
      .mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: 'x-2' })
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({ ...response('video'), has_more: true, next_cursor: 'video-2' })
    const data = start('explore')
    await flushPromises()
    const pending = data.load(true)
    const filter = { limit: 24, platform: 'twitter', sort_by: 'like_count' }
    expect(mocks.posts.mock.calls.map(([params]) => params)).toEqual([
      { ...filter, cursor: null },
      { ...filter, cursor: 'x-2' },
    ])

    mocks.route.query = { platform: 'youtube', sort: 'popular' }
    await flushPromises()
    expect(mocks.posts.mock.calls[1]?.[1].signal.aborted).toBe(true)
    expect(mocks.posts.mock.lastCall?.[0]).toEqual({ ...filter, platform: 'youtube', cursor: null })
    late.resolve(response('stale'))
    await pending
    expect(data.posts.value.map(({ id }) => id)).toEqual(['video'])

    mocks.route.query = { platform: 'youtube', sort: 'latest' }
    await flushPromises()
    expect(mocks.posts.mock.lastCall?.[0]).toEqual({ limit: 24, platform: 'youtube', cursor: null })
    expect(data.hasMore.value).toBe(false)
  })

  it('filters Explore search at the source without restarting it for local-only changes', async () => {
    mocks.route.query = { q: ' live ', platform: 'twitter' }
    mocks.search.mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: 'p2' })
    const data = start('explore')
    await flushPromises()
    mocks.route.query = { q: 'live', platform: 'x', view: 'list', sort: 'popular', type: '文字' }
    await flushPromises()
    await data.load(true)
    const params = { limit: 24, q: 'live', platform: 'twitter' }
    expect(mocks.search.mock.calls.map(([params]) => params)).toEqual([
      { ...params, cursor: null },
      { ...params, cursor: 'p2' },
    ])
    mocks.route.query = { q: 'live', sort: 'popular' }
    await flushPromises()
    expect(mocks.search.mock.lastCall?.[0]).toEqual({ limit: 24, q: 'live', cursor: null })
    expect(mocks.posts).not.toHaveBeenCalled()
  })

  it('keeps the trimmed discussion query and its cursor when retrying a community page', async () => {
    const cursor = 'discussion-2+/='
    mocks.route.query = { q: '  live  show\u3000' }
    mocks.searchDiscussions
      .mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: cursor })
      .mockRejectedValueOnce(new Error('Next page unavailable'))
      .mockResolvedValueOnce(response('second'))
    const data = start('community')
    await flushPromises()
    await data.load(true)
    expect(data.resourceStates.value.discussions).toBe('error')
    expect(data.discussions.value.map(({ id }) => id)).toEqual(['first'])
    expect(data.hasMore.value).toBe(true)

    await data.load(true)
    expect(mocks.searchDiscussions.mock.calls.map(([q, params]) => [q, params])).toEqual([
      ['live  show', { limit: 20 }],
      ['live  show', { limit: 20, cursor }],
      ['live  show', { limit: 20, cursor }],
    ])
    expect(mocks.discussions).not.toHaveBeenCalled()
    expect(mocks.search).not.toHaveBeenCalled()
    expect(data.discussions.value.map(({ id }) => id)).toEqual(['first', 'second'])
    expect(data.hasMore.value).toBe(false)
    expect(data.error.value).toBe('')
  })

  it('discards a superseded discussion search and resets to the first list page on clear', async () => {
    const late = Promise.withResolvers<ReturnType<typeof response>>()
    mocks.route.query = { q: 'old' }
    mocks.searchDiscussions
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({ ...response('current'), has_more: true, next_cursor: 'search-2' })
    const data = start('community')
    await flushPromises()
    expect(mocks.searchDiscussions).toHaveBeenCalledOnce()
    const signal = mocks.searchDiscussions.mock.calls[0]![2].signal as AbortSignal
    mocks.route.query = { q: 'new' }
    await flushPromises()
    expect(signal.aborted).toBe(true)
    expect(mocks.searchDiscussions).toHaveBeenLastCalledWith(
      'new',
      { limit: 20 },
      expect.any(Object)
    )
    late.resolve(response('stale'))
    await flushPromises()
    expect(data.discussions.value.map(({ id }) => id)).toEqual(['current'])
    expect(data.hasMore.value).toBe(true)

    mocks.route.query = { q: ' \u3000' }
    await flushPromises()
    mocks.route.query = {}
    await flushPromises()
    expect(mocks.discussions).toHaveBeenCalledExactlyOnceWith({ limit: 20 }, expect.any(Object))
    expect(mocks.searchDiscussions).toHaveBeenCalledTimes(2)
    expect(data.discussions.value.map(({ id }) => id)).toEqual(['discussion'])
    expect(data.hasMore.value).toBe(false)
  })

  it('keeps the home recommendation feed independent of local browsing controls', async () => {
    mocks.route.query = { platform: 'x', sort: 'popular' }
    start('home')
    await flushPromises()
    mocks.route.query = { platform: 'instagram', sort: 'latest' }
    await flushPromises()
    expect(mocks.posts).toHaveBeenCalledExactlyOnceWith(
      { limit: 24, cursor: null },
      expect.any(Object)
    )
  })

  it('retries one failed home section without restarting the others or losing their errors', async () => {
    const calendar = Promise.withResolvers<ReturnType<typeof response>>()
    const retry = Promise.withResolvers<ReturnType<typeof response>>()
    mocks.posts.mockRejectedValueOnce(new Error('Posts offline'))
    mocks.discussions
      .mockRejectedValueOnce(new Error('Discussions offline'))
      .mockReturnValueOnce(retry.promise)
    mocks.schedules.mockReturnValueOnce(calendar.promise)
    const data = start('home')
    await flushPromises()
    const pending = data.retryHome('discussions')
    await data.retryHome('discussions')
    expect(data.resourceStates.value).toEqual({
      posts: 'error',
      events: 'loading',
      discussions: 'loading',
    })
    expect(mocks.schedules.mock.calls[0]?.[1].signal.aborted).toBe(false)
    expect(mocks.discussions).toHaveBeenCalledTimes(2)
    retry.resolve(response('recovered'))
    await pending
    expect(data.discussions.value.map(({ id }) => id)).toEqual(['recovered'])
    expect(data.loading.value).toBe(true)
    expect(data.error.value).toBeTruthy()

    await data.retryHome('posts')
    expect(mocks.posts).toHaveBeenCalledTimes(2)
    expect(data.posts.value.map(({ id }) => id)).toEqual(['post'])
    expect(data.error.value).toBe('')
    calendar.resolve(response('probe'))
    await flushPromises()
    expect(data.events.value.map(({ id }) => id)).toEqual(['event'])
    expect(data.loading.value).toBe(false)
    expect(data.error.value).toBe('')
  })

  it('keeps a pending home continuation busy when discussions finish first', async () => {
    const discussions = Promise.withResolvers<ReturnType<typeof response>>()
    const continuation = Promise.withResolvers<ReturnType<typeof response>>()
    mocks.discussions.mockReturnValueOnce(discussions.promise)
    mocks.posts
      .mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: 'cursor-2' })
      .mockReturnValueOnce(continuation.promise)
    const data = start('home')
    await flushPromises()

    const pending = data.load(true)
    discussions.resolve(response('discussion'))
    await flushPromises()
    expect(data.discussions.value.map(({ id }) => id)).toEqual(['discussion'])
    expect(data.loading.value).toBe(true)
    expect(data.resourceStates.value.posts).toBe('loading')
    await data.load(true)
    expect(mocks.posts).toHaveBeenCalledTimes(2)

    continuation.resolve(response('second'))
    await pending
    expect(data.posts.value.map(({ id }) => id)).toEqual(['first', 'second'])
    expect(data.loading.value).toBe(false)
  })

  it.each(['home', 'explore'])(
    'trims URL searches without restarting the same feed on %s',
    async (view) => {
      mocks.route.query['q'] = '  \u3000'
      const data = start(view)
      await flushPromises()
      expect(mocks.posts).toHaveBeenCalledOnce()
      expect(mocks.search).not.toHaveBeenCalled()

      mocks.route.query['q'] = '  live  show\u3000'
      await flushPromises()
      expect(mocks.search.mock.calls[0]?.[0].q).toBe('live  show')
      expect(data.posts.value[0]?.id).toBe('search')

      mocks.route.query['q'] = 'live  show'
      await flushPromises()
      expect(mocks.search).toHaveBeenCalledOnce()
    }
  )

  it('keeps ready home panels across searches and refreshes them on a month change or reload', async () => {
    mocks.route.query['month'] = '2026-11'
    mocks.schedules.mockImplementation(async ({ month }: { month: string }) =>
      projectedPage(month, 'concert', month + '-10')
    )
    mocks.posts.mockResolvedValueOnce({
      ...response('original'),
      has_more: true,
      next_cursor: 'old',
    })
    const data = start('home')
    await flushPromises()
    const events = data.events.value
    const discussions = data.discussions.value

    for (const q of ['first', 'second', '']) {
      mocks.route.query['q'] = q
      await flushPromises()
      expect(data.events.value).toBe(events)
      expect(data.discussions.value).toBe(discussions)
      expect(data.posts.value[0]?.id).toBe(q ? 'search' : 'post')
      expect(data.hasMore.value).toBe(false)
    }
    expect(mocks.search.mock.calls.map(([params]) => params.cursor)).toEqual([null, null])
    expect(mocks.schedules).toHaveBeenCalledOnce()
    expect(mocks.discussions).toHaveBeenCalledOnce()

    mocks.route.query = { month: '2026-12', q: 'winter' }
    await flushPromises()
    expect(mocks.schedules.mock.calls.map(([params]) => params.month)).toEqual([
      '2026-11',
      '2026-12',
    ])
    expect(mocks.discussions).toHaveBeenCalledTimes(2)
    await data.load()
    expect(mocks.schedules).toHaveBeenCalledTimes(3)
    expect(mocks.discussions).toHaveBeenCalledTimes(3)
  })

  it('keeps ready home discussions and retries an unavailable calendar on search', async () => {
    mocks.route.query['month'] = '2026-11'
    mocks.schedules
      .mockRejectedValueOnce(new Error('Calendar offline'))
      .mockResolvedValueOnce(projectedPage('2026-11', 'show', '2026-11-10'))
    const data = start('home')
    await flushPromises()
    expect(data.resourceStates.value.events).toBe('error')
    const discussions = data.discussions.value

    mocks.route.query['q'] = 'concert'
    await flushPromises()
    expect(data.events.value[0]?.id).toBe('show')
    expect(data.discussions.value).toBe(discussions)
    expect(mocks.discussions).toHaveBeenCalledOnce()
    expect(data.error.value).toBe('')
    expect(data.loading.value).toBe(false)
  })

  it('discards both pending home requests when the search changes', async () => {
    const discussions = Promise.withResolvers<ReturnType<typeof response>>()
    const continuation = Promise.withResolvers<ReturnType<typeof response>>()
    mocks.route.query['q'] = 'first query'
    mocks.discussions.mockReturnValueOnce(discussions.promise)
    mocks.search
      .mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: 'cursor-2' })
      .mockReturnValueOnce(continuation.promise)
    const data = start('home')
    await flushPromises()
    const pending = data.load(true)
    expect(mocks.search.mock.calls[1]?.[1].signal.aborted).toBe(false)
    expect(mocks.discussions.mock.calls[0]?.[1].signal.aborted).toBe(false)
    const events = data.events.value

    mocks.route.query['q'] = 'new query'
    await flushPromises()
    expect(data.events.value).toBe(events)
    expect(mocks.search.mock.calls[1]?.[1].signal.aborted).toBe(true)
    expect(mocks.discussions.mock.calls[0]?.[1].signal.aborted).toBe(true)
    expect(mocks.searchDiscussions).not.toHaveBeenCalled()
    continuation.resolve(response('stale post'))
    discussions.reject(new Error('stale error'))
    await pending
    await flushPromises()
    expect(data.posts.value.map(({ id }) => id)).toEqual(['search'])
    expect(data.resourceStates.value.discussions).toBe('ready')
    expect(data.error.value).toBe('')
  })

  it('preserves home sections when a post continuation fails and is retried', async () => {
    mocks.route.query['month'] = '2026-11'
    mocks.posts
      .mockResolvedValueOnce({ items: [{ id: 'first' }], has_more: true, next_cursor: 'cursor-2' })
      .mockRejectedValueOnce(new Error('post continuation unavailable'))
      .mockResolvedValueOnce({ items: [{ id: 'second' }], has_more: false, next_cursor: null })
    mocks.schedules.mockResolvedValue({
      calendar_month: '2026-11',
      items: [],
      has_more: false,
      next_cursor: null,
    })

    const data = start('home')
    await flushPromises()
    const events = data.events.value
    const discussions = data.discussions.value
    expect(mocks.posts).toHaveBeenCalledOnce()
    expect(mocks.schedules).toHaveBeenCalledOnce()
    expect(mocks.discussions).toHaveBeenCalledOnce()

    await data.load(true)

    expect(data.posts.value.map(({ id }) => id)).toEqual(['first'])
    expect(data.resourceStates.value.posts).toBe('error')
    expect(data.hasMore.value).toBe(true)
    expect(data.events.value).toBe(events)
    expect(data.discussions.value).toBe(discussions)
    expect(data.resourceStates.value.events).toBe('ready')
    expect(data.resourceStates.value.discussions).toBe('ready')
    expect(mocks.posts.mock.calls[1]![0].cursor).toBe('cursor-2')

    await data.load(true)

    expect(data.posts.value.map(({ id }) => id)).toEqual(['first', 'second'])
    expect(mocks.posts).toHaveBeenCalledTimes(3)
    expect(mocks.posts.mock.calls[2]![0].cursor).toBe('cursor-2')
    expect(mocks.schedules).toHaveBeenCalledOnce()
    expect(mocks.discussions).toHaveBeenCalledOnce()
    expect(data.events.value).toBe(events)
    expect(data.discussions.value).toBe(discussions)
    expect(data.resourceStates.value.events).toBe('ready')
    expect(data.resourceStates.value.discussions).toBe('ready')
  })

  it('shows late favorite details without overwriting another card’s updated like', async () => {
    mocks.auth.user = { id: 'account' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.items = [favorite(1), favorite(2)]
    const pending = Promise.withResolvers<{ title: string }>()
    mocks.getPost.mockResolvedValueOnce({ title: 'First' }).mockReturnValueOnce(pending.promise)
    const data = start('favorites')
    await flushPromises()
    expect(data.posts.value.map((post) => post.title)).toEqual(['First', 'summary'])
    data.posts.value[0]!.liked = true
    pending.resolve({ title: 'Second' })
    await flushPromises()
    expect(data.posts.value.map((post) => post.title)).toEqual(['First', 'Second'])
    expect(data.posts.value[0]?.liked).toBe(true)
  })

  it('keeps pagination available when removing a favorite cancels a pending page', async () => {
    mocks.auth.user = { id: 'account' }
    mocks.auth.isAuthenticated = true
    const remaining = favorite(2)
    mocks.favorites.items = [favorite(1), remaining]
    mocks.favorites.hasMore = true
    const data = start('favorites')
    await flushPromises()

    const page = Promise.withResolvers<boolean>()
    mocks.favorites.fetchFavorites.mockReturnValueOnce(page.promise)
    const pending = data.load(true)
    mocks.favorites.items = mocks.favorites.items.slice(1)
    page.resolve(false)
    await pending

    expect(data.posts.value.map(({ id }) => id)).toEqual([remaining.post_id])
    expect(data.resourceStates.value.posts).toBe('ready')
    expect(data.error.value).toBe('')
    expect(data.hasMore.value).toBe(true)
    const next = favorite(3)
    mocks.favorites.fetchFavorites.mockImplementationOnce(async () => {
      mocks.favorites.items = [remaining, next]
      mocks.favorites.hasMore = false
      return true
    })
    await data.load(true)
    expect(mocks.favorites.fetchFavorites.mock.calls).toEqual([[true], [false], [false]])
    expect(data.posts.value.map(({ id }) => id)).toEqual([remaining.post_id, next.post_id])
  })

  it.each(['before', 'after'] as const)(
    'follows the replacement favorites request when cancellation settles %s its failure',
    async (timing) => {
      mocks.auth.user = { id: 'account' }
      mocks.auth.isAuthenticated = true
      const initial = Promise.withResolvers<boolean>()
      mocks.favorites.fetchFavorites.mockReturnValueOnce(initial.promise)
      const data = start('favorites')

      // A page-size change cancels the initial request and starts a store refresh.
      mocks.favorites.isLoading = true
      if (timing === 'before') initial.resolve(false)
      await flushPromises()
      expect(data.loading.value).toBe(true)
      expect(data.resourceStates.value.posts).toBe('loading')
      expect(data.error.value).toBe('')

      mocks.favorites.error = 'favorite.error.fetchFailed'
      mocks.favorites.isLoading = false
      await nextTick()
      expect(data.loading.value).toBe(false)
      expect(data.error.value).toBeTruthy()

      if (timing === 'after') initial.resolve(false)
      await flushPromises()
      expect(data.resourceStates.value.posts).toBe('error')
      mocks.favorites.error = null
      mocks.favorites.items = [favorite(1)]
      await nextTick()
      expect(data.resourceStates.value.posts).toBe('ready')
      expect(data.error.value).toBe('')
      expect(data.posts.value.map(({ id }) => id)).toEqual([favorite(1).post_id])
    }
  )

  it('keeps cached favorites but blocks the old cursor after a failed refresh', async () => {
    mocks.auth.user = { id: 'account' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.items = [favorite(1)]
    mocks.favorites.hasMore = true
    mocks.favorites.fetchFavorites.mockImplementationOnce(async () => {
      mocks.favorites.error = 'favorite.error.fetchFailed'
      return false
    })
    const data = start('favorites')
    await flushPromises()
    expect(data.resourceStates.value.posts).toBe('error')
    expect(data.posts.value.map(({ id }) => id)).toEqual([favorite(1).post_id])
    expect(data.hasMore.value).toBe(false)
    await data.load(true)
    expect(mocks.favorites.fetchFavorites).toHaveBeenCalledOnce()

    mocks.favorites.error = null
    const retry = data.load()
    expect(data.posts.value.map(({ id }) => id)).toEqual([favorite(1).post_id])
    await retry
    expect(mocks.favorites.fetchFavorites.mock.calls).toEqual([[true], [true]])
    expect(data.hasMore.value).toBe(true)
    expect(data.error.value).toBe('')
  })

  it('reports a failed favorites page and clears the failure on retry', async () => {
    mocks.auth.user = { id: 'account' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.hasMore = true
    const data = start('favorites')
    await flushPromises()

    mocks.favorites.fetchFavorites.mockImplementationOnce(async () => {
      mocks.favorites.error = 'favorite.error.fetchFailed'
      mocks.favorites.hasPaginationError = true
      return false
    })
    await data.load(true)
    expect(data.resourceStates.value.posts).toBe('error')
    expect(data.error.value).toBeTruthy()
    expect(data.hasMore.value).toBe(true)

    mocks.favorites.fetchFavorites.mockImplementationOnce(async () => {
      mocks.favorites.error = null
      mocks.favorites.hasPaginationError = false
      return true
    })
    await data.load(true)
    expect(mocks.favorites.fetchFavorites.mock.calls).toEqual([[true], [false], [false]])
    expect(data.resourceStates.value.posts).toBe('ready')
    expect(data.error.value).toBe('')
  })

  it('follows the latest favorites cursor when the store refreshes the page size', async () => {
    mocks.auth.user = { id: 'account' }
    mocks.auth.isAuthenticated = true
    const data = start('favorites')
    await flushPromises()
    expect(data.hasMore.value).toBe(false)

    mocks.favorites.hasMore = true
    await nextTick()
    expect(data.hasMore.value).toBe(true)
    await data.load(true)
    expect(mocks.favorites.fetchFavorites.mock.calls).toEqual([[true], [false]])

    mocks.favorites.hasMore = false
    await nextTick()
    expect(data.hasMore.value).toBe(false)
    await data.load(true)
    expect(mocks.favorites.fetchFavorites).toHaveBeenCalledTimes(2)
  })

  it('blocks pagination only on the active favorites feed during a store refresh', async () => {
    mocks.auth.user = { id: 'account' }
    mocks.auth.isAuthenticated = true
    mocks.favorites.hasMore = true
    const page = ref('favorites')
    scope = effectScope()
    const data = scope.run(() => useJournalData(page))!
    await flushPromises()
    mocks.favorites.isLoading = true
    expect(data.loading.value).toBe(true)
    await data.load(true)
    expect(mocks.favorites.fetchFavorites).toHaveBeenCalledOnce()
    expect(data.error.value).toBe('')

    page.value = 'explore'
    await flushPromises()
    mocks.favorites.error = 'favorite.error.fetchFailed'
    mocks.favorites.isLoading = false
    expect(data.error.value).toBe('')
    expect(data.resourceStates.value.posts).toBe('ready')
    expect(data.loading.value).toBe(false)
    expect(data.hasMore.value).toBe(false)
  })

  it('never replaces backend data with a legacy static collection', async () => {
    mocks.route.query['collection'] = 'letters'
    const data = start('explore')
    await flushPromises()
    expect(mocks.posts).toHaveBeenCalledTimes(1)
    expect(data.posts.value.map((item) => item.id)).toEqual(['post'])
  })
  it('keeps the current search when an older request finishes last', async () => {
    let resolveOld!: (value: ReturnType<typeof response>) => void
    mocks.posts.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOld = resolve
      })
    )
    const data = start('explore')
    mocks.route.query['q'] = 'new'
    await nextTick()
    await flushPromises()
    expect(mocks.posts.mock.calls[0]![1].signal.aborted).toBe(true)
    resolveOld(response('old'))
    await flushPromises()
    expect(data.posts.value.map((item) => item.id)).toEqual(['search'])
  })

  it('keeps public cards mounted when layout or account restoration changes', async () => {
    const data = start('explore')
    await flushPromises()
    const cards = data.posts.value
    mocks.route.query['view'] = 'wall'
    mocks.auth.user = { id: 'account' }
    mocks.auth.isAuthenticated = true
    await nextTick()
    await flushPromises()
    expect(mocks.posts).toHaveBeenCalledTimes(1)
    expect(data.posts.value).toBe(cards)
  })

  it('discards an old-service probe and loads the complete bounded leap-year month', async () => {
    mocks.route.query['month'] = '2028-02'
    mocks.schedules
      .mockResolvedValueOnce({ ...response('untargeted'), has_more: true, next_cursor: 'ignored' })
      .mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: 'bounded' })
      .mockResolvedValueOnce(response('last'))
    const data = start('schedule')
    await flushPromises()
    const defaults = { limit: 100, published_only: true }
    const range = {
      start: '2028-02-01T00:00:00+08:00',
      end: '2028-02-29T23:59:59.999999+08:00',
    }
    const config = mocks.schedules.mock.calls[0]![1]
    expect(mocks.schedules.mock.calls).toEqual([
      [{ ...defaults, month: '2028-02', cursor: null }, config],
      [{ ...defaults, ...range, cursor: null }, config],
      [{ ...defaults, ...range, cursor: 'bounded' }, config],
    ])
    expect(data.events.value.map((item) => item.id)).toEqual(['first', 'last'])
  })

  it.each(['home', 'schedule'])(
    'loads projected pages without extra requests on %s',
    async (view) => {
      mocks.route.query['month'] = '2026-07'
      mocks.schedules
        .mockResolvedValueOnce(projectedPage('2026-07', 'tokyo', '2026-07-01', 'second'))
        .mockResolvedValueOnce(projectedPage('2026-07', 'late', '2026-07-31'))
      const data = start(view)
      await flushPromises()

      expect(mocks.schedules.mock.calls.map(([params]) => params)).toEqual([
        { month: '2026-07', limit: 100, cursor: null, published_only: true },
        { month: '2026-07', limit: 100, cursor: 'second', published_only: true },
      ])
      expect(data.events.value.map((event) => event.id)).toEqual(['tokyo', 'late'])
      expect(data.resourceStates.value.events).toBe('ready')
    }
  )

  it('deduplicates schedule records that overlap cursor pages', async () => {
    mocks.route.query['month'] = '2026-07'
    mocks.schedules
      .mockResolvedValueOnce(projectedPage('2026-07', 'shared', '2026-07-10', 'second'))
      .mockResolvedValueOnce({
        ...projectedPage('2026-07', 'next', '2026-07-11'),
        items: [
          { id: 'shared', display_day: '2026-07-10' },
          { id: 'next', display_day: '2026-07-11' },
        ],
      })

    const data = start('schedule')
    await flushPromises()

    expect(data.events.value.map(({ id }) => id)).toEqual(['shared', 'next'])
  })

  it('accepts a projected empty month without a legacy request', async () => {
    mocks.route.query['month'] = '2026-07'
    mocks.schedules.mockResolvedValueOnce({ calendar_month: '2026-07', items: [], has_more: false })
    const data = start('schedule')
    await flushPromises()

    expect(mocks.schedules).toHaveBeenCalledOnce()
    expect(data.events.value).toEqual([])
    expect(data.resourceStates.value.events).toBe('ready')
  })

  it.each([
    ['wrong month', projectedPage('2026-06', 'old', '2026-06-01')],
    ['null marker', { ...response('old'), calendar_month: null }],
    [
      'missing marker with a projected row',
      { ...response('old'), items: [{ display_day: '2026-07-01' }] },
    ],
    ['wrong month day', projectedPage('2026-07', 'old', '2026-06-30')],
    ['impossible day', projectedPage('2026-07', 'old', '2026-07-32')],
    ['missing day', { ...response('old'), calendar_month: '2026-07' }],
    ['missing items', { calendar_month: '2026-07', has_more: false }],
    ['missing cursor', { ...projectedPage('2026-07', 'old', '2026-07-01'), has_more: true }],
  ])('fails without fallback for a projection with %s', async (_failure, invalidPage) => {
    mocks.route.query['month'] = '2026-07'
    mocks.schedules.mockResolvedValueOnce(invalidPage)
    const data = start('schedule')
    await flushPromises()

    expect(mocks.schedules).toHaveBeenCalledOnce()
    expect(data.events.value).toEqual([])
    expect(data.resourceStates.value.events).toBe('error')
  })

  it.each([
    ['missing marker', response('old')],
    ['repeated cursor', projectedPage('2026-07', 'old', '2026-07-02', 'second')],
  ])('does not publish partial data when a later page has a %s', async (_failure, invalidPage) => {
    mocks.route.query['month'] = '2026-07'
    mocks.schedules
      .mockResolvedValueOnce(projectedPage('2026-07', 'first', '2026-07-01', 'second'))
      .mockResolvedValueOnce(invalidPage)
    const data = start('schedule')
    await flushPromises()

    expect(mocks.schedules).toHaveBeenCalledTimes(2)
    expect(data.events.value).toEqual([])
    expect(data.resourceStates.value.events).toBe('error')
  })

  it('keeps the current month and avoids a legacy request after a stale probe returns', async () => {
    const stale = Promise.withResolvers<ReturnType<typeof response>>()
    mocks.route.query['month'] = '2026-06'
    mocks.schedules
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(projectedPage('2026-07', 'current', '2026-07-01'))
    const data = start('schedule')
    mocks.route.query['month'] = '2026-07'
    await nextTick()
    await flushPromises()
    expect(mocks.schedules.mock.calls[0]![1].signal.aborted).toBe(true)
    stale.resolve(response('old'))
    await flushPromises()

    expect(mocks.schedules).toHaveBeenCalledTimes(2)
    expect(data.events.value.map((item) => item.id)).toEqual(['current'])
  })

  it('keeps available home sections when one API fails', async () => {
    mocks.posts.mockRejectedValueOnce(new Error('unavailable'))
    const data = start('home')
    await flushPromises()
    expect(data.events.value.map((item) => item.id)).toEqual(['event'])
    expect(data.discussions.value.map((item) => item.id)).toEqual(['discussion'])
    expect(data.error.value).toBeTruthy()
    expect(data.loading.value).toBe(false)
  })

  it('tracks each home request before and after independent completion', async () => {
    let resolvePosts!: (value: ReturnType<typeof response>) => void
    let resolveEvents!: (value: ReturnType<typeof response>) => void
    mocks.posts.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePosts = resolve
      })
    )
    mocks.schedules.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveEvents = resolve
      })
    )
    const data = start('home')
    expect(data.resourceStates.value).toEqual({
      posts: 'loading',
      events: 'loading',
      discussions: 'loading',
    })
    await flushPromises()
    expect(data.resourceStates.value.discussions).toBe('ready')
    resolvePosts(response('first'))
    await flushPromises()
    expect(data.resourceStates.value).toEqual({
      posts: 'ready',
      events: 'loading',
      discussions: 'ready',
    })
    expect(data.loading.value).toBe(true)
    resolveEvents(response('calendar'))
    await flushPromises()
    expect(data.resourceStates.value.events).toBe('ready')
    expect(data.loading.value).toBe(false)
  })

  it('distinguishes a successful empty section from a failed section and resets on retry', async () => {
    mocks.posts.mockResolvedValueOnce({ items: [], has_more: false, next_cursor: null })
    mocks.schedules.mockRejectedValueOnce(new Error('offline'))
    const data = start('home')
    await flushPromises()
    expect(data.posts.value).toEqual([])
    expect(data.resourceStates.value).toEqual({
      posts: 'ready',
      events: 'error',
      discussions: 'ready',
    })
    expect(mocks.schedules).toHaveBeenCalledOnce()
    const retry = data.load()
    expect(data.resourceStates.value.events).toBe('loading')
    await retry
    expect(data.resourceStates.value).toEqual({
      posts: 'ready',
      events: 'ready',
      discussions: 'ready',
    })
    expect(data.error.value).toBe('')
  })

  it('does not let a superseded response finish the current loading state', async () => {
    let resolveOld!: (value: ReturnType<typeof response>) => void
    let resolveCurrent!: (value: ReturnType<typeof response>) => void
    mocks.posts.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOld = resolve
      })
    )
    mocks.search.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCurrent = resolve
      })
    )
    const data = start('explore')
    mocks.route.query['q'] = 'current'
    await nextTick()
    resolveOld(response('old'))
    await flushPromises()
    expect(data.resourceStates.value.posts).toBe('loading')
    expect(data.posts.value).toEqual([])
    resolveCurrent(response('current'))
    await flushPromises()
    expect(data.resourceStates.value.posts).toBe('ready')
    expect(data.posts.value[0]?.id).toBe('current')
  })

  it('keeps loaded records and the cursor after a failed next page, then resumes without duplicates', async () => {
    mocks.posts
      .mockResolvedValueOnce({ items: [{ id: 'first' }], has_more: true, next_cursor: 'cursor-2' })
      .mockRejectedValueOnce(new Error('next page unavailable'))
      .mockResolvedValueOnce({
        items: [{ id: 'first' }, { id: 'second' }],
        has_more: false,
        next_cursor: null,
      })
    const data = start('explore')
    await flushPromises()
    const loaded = data.posts.value
    await data.load(true)
    expect(data.resourceStates.value.posts).toBe('error')
    expect(data.posts.value).toBe(loaded)
    expect(data.hasMore.value).toBe(true)
    expect(mocks.posts.mock.calls[1]![0].cursor).toBe('cursor-2')
    const retry = data.load(true)
    expect(data.loading.value).toBe(true)
    expect(data.posts.value).toBe(loaded)
    await retry
    expect(mocks.posts.mock.calls[2]![0].cursor).toBe('cursor-2')
    expect(data.posts.value.map((post) => post.id)).toEqual(['first', 'second'])
    expect(data.resourceStates.value.posts).toBe('ready')
    expect(data.hasMore.value).toBe(false)
  })

  it('ignores another next-page request while the current page is pending', async () => {
    let finish!: (value: ReturnType<typeof response>) => void
    mocks.posts
      .mockResolvedValueOnce({ items: [{ id: 'first' }], has_more: true, next_cursor: 'cursor-2' })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        })
      )
    const data = start('explore')
    await flushPromises()
    const pending = data.load(true)
    const signal = mocks.posts.mock.calls[1]![1].signal
    await data.load(true)
    expect(mocks.posts).toHaveBeenCalledTimes(2)
    expect(signal.aborted).toBe(false)
    expect(data.posts.value.map((post) => post.id)).toEqual(['first'])
    finish(response('second'))
    await pending
    expect(data.posts.value.map((post) => post.id)).toEqual(['first', 'second'])
  })

  it.each([
    { label: 'explore', page: 'explore', resource: 'posts', service: mocks.posts },
    { label: 'search', page: 'explore', resource: 'posts', service: mocks.search },
    { label: 'community', page: 'community', resource: 'discussions', service: mocks.discussions },
  ] as const)(
    'advances through overlapping $label pages and retries the last valid cursor after a cycle',
    async ({ label, page, resource, service }) => {
      if (label === 'search') mocks.route.query['q'] = 'current'
      const cursor = 'cursor-2+/='
      service
        .mockResolvedValueOnce({
          items: [{ id: 'first' }, { id: 'first' }],
          has_more: true,
          next_cursor: cursor,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'first' }, { id: 'second' }, { id: 'second' }],
          has_more: true,
          next_cursor: 'cursor-3',
        })
        .mockResolvedValueOnce({
          items: [{ id: 'first' }, { id: 'second' }],
          has_more: true,
          next_cursor: 'cursor-4',
        })
        .mockResolvedValueOnce({ ...response('invalid'), has_more: true, next_cursor: cursor })
        .mockResolvedValueOnce(response('third'))

      const data = start(page)
      await flushPromises()
      expect(data[resource].value.map(({ id }) => id)).toEqual(['first'])
      await data.load(true)
      const rows = data[resource].value
      expect(rows.map(({ id }) => id)).toEqual(['first', 'second'])
      await data.load(true)
      expect(data[resource].value).toBe(rows)
      expect(data.resourceStates.value[resource]).toBe('ready')
      expect(data.hasMore.value).toBe(true)
      await data.load(true)
      expect(data[resource].value).toBe(rows)
      expect(data.resourceStates.value[resource]).toBe('error')
      expect(data.error.value).not.toBe('')
      expect(data.hasMore.value).toBe(true)
      const retry = data.load(true)
      expect(data[resource].value).toBe(rows)
      expect(data.resourceStates.value[resource]).toBe('loading')
      await retry

      expect(service.mock.calls.slice(1).map(([params]) => params.cursor)).toEqual([
        cursor,
        'cursor-3',
        'cursor-4',
        'cursor-4',
      ])
      expect(data[resource].value.map(({ id }) => id)).toEqual(['first', 'second', 'third'])
      expect(data.resourceStates.value[resource]).toBe('ready')
      expect(data.error.value).toBe('')
      expect(data.hasMore.value).toBe(false)
    }
  )

  it.each([null, ' '])('rejects an unusable next-page cursor (%j)', async (next_cursor) => {
    mocks.posts
      .mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: 'cursor-2' })
      .mockResolvedValueOnce({ ...response('invalid'), has_more: true, next_cursor })
      .mockResolvedValueOnce(response('second'))

    const data = start('explore')
    await flushPromises()
    await data.load(true)
    expect(data.posts.value.map(({ id }) => id)).toEqual(['first'])
    expect(data.resourceStates.value.posts).toBe('error')
    expect(data.hasMore.value).toBe(true)

    await data.load(true)
    expect(mocks.posts.mock.calls[2]![0].cursor).toBe('cursor-2')
    expect(data.posts.value.map(({ id }) => id)).toEqual(['first', 'second'])
  })

  it('aborts pending requests when the page leaves', () => {
    mocks.posts.mockReturnValueOnce(new Promise(() => {}))
    start('explore')
    const signal = mocks.posts.mock.calls[0]![1].signal
    scope.stop()
    expect(signal.aborted).toBe(true)
  })
})

function projectedPage(month: string, id: string, day: string, next: string | null = null) {
  return {
    calendar_month: month,
    items: [{ id, display_day: day }],
    has_more: next !== null,
    next_cursor: next,
  }
}
