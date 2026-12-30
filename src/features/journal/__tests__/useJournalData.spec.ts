import { effectScope, nextTick, reactive, ref, type EffectScope } from 'vue'
import type { LocationQuery } from 'vue-router'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useJournalData } from '../useJournalData'

const mocks = vi.hoisted(() => ({
  route: { query: {} as LocationQuery },
  auth: { user: undefined as { id: string } | undefined, isAuthenticated: false },
  favorites: { items: [], hasMore: false, fetchFavorites: vi.fn() },
  posts: vi.fn(),
  search: vi.fn(),
  schedules: vi.fn(),
  discussions: vi.fn(),
}))
vi.mock('vue-router', () => ({ useRoute: () => mocks.route }))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => mocks.favorites,
}))
vi.mock('@/api/postService', () => ({ postService: { listPosts: mocks.posts } }))
vi.mock('@/api/searchService', () => ({ searchService: { searchPosts: mocks.search } }))
vi.mock('@/api/scheduleService', () => ({ scheduleService: { list: mocks.schedules } }))
vi.mock('@/api/discussionService', () => ({ discussionService: { list: mocks.discussions } }))
vi.mock('../models', () => ({
  postModel: (v: unknown) => v,
  eventModel: (v: unknown) => v,
  discussionModel: (v: unknown) => v,
  favoriteModel: (v: unknown) => v,
}))
let scope: EffectScope
const response = (id: string) => ({ items: [{ id }], has_more: false, next_cursor: null })
function heldPage<T = ReturnType<typeof response>>() {
  let complete!: (value: T) => void
  const promise = new Promise<T>((resolve) => {
    complete = resolve
  })
  return { promise, complete }
}
function start(name: string) {
  scope = effectScope()
  return scope.run(() => useJournalData(ref(name)))!
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.route = reactive({ query: {} })
  mocks.auth = reactive({ user: undefined, isAuthenticated: false })
  mocks.favorites = reactive({
    items: [],
    hasMore: false,
    fetchFavorites: vi.fn().mockResolvedValue(true),
  })
  mocks.posts.mockResolvedValue(response('post'))
  mocks.search.mockResolvedValue(response('search'))
  mocks.schedules.mockResolvedValue(response('event'))
  mocks.discussions.mockResolvedValue(response('discussion'))
})
afterEach(() => scope?.stop())

describe('journal live data', () => {
  it.each(['home', 'explore'])(
    'loads ordinary %s posts for a whitespace-only route query',
    async (page) => {
      mocks.route.query['q'] = ' \t\u3000 '
      const data = start(page)
      await flushPromises()

      expect(mocks.search).not.toHaveBeenCalled()
      expect(mocks.posts).toHaveBeenCalledOnce()
      expect(mocks.posts.mock.calls[0]![0]).toEqual({ limit: 24, cursor: null })
      expect(data.posts.value.map(({ id }) => id)).toEqual(['post'])
    }
  )

  it.each(['home', 'explore'])(
    'trims a %s route query without changing internal spaces',
    async (page) => {
      mocks.route.query['q'] = ' \twinter  festival\u3000 '
      const data = start(page)
      await flushPromises()

      expect(mocks.posts).not.toHaveBeenCalled()
      expect(mocks.search).toHaveBeenCalledOnce()
      expect(mocks.search.mock.calls[0]![0]).toEqual({
        q: 'winter  festival',
        limit: 24,
        cursor: null,
      })
      expect(data.posts.value.map(({ id }) => id)).toEqual(['search'])
    }
  )

  it.each(['home', 'explore'])(
    'reuses the current %s request and result when only route query padding changes',
    async (page) => {
      const pending = heldPage()
      mocks.search.mockReturnValueOnce(pending.promise)
      mocks.route.query['q'] = 'winter  festival'
      const data = start(page)
      const signal = mocks.search.mock.calls[0]![1].signal

      mocks.route.query['q'] = ' \twinter  festival\u3000 '
      await nextTick()
      expect(mocks.search).toHaveBeenCalledOnce()
      expect(signal.aborted).toBe(false)
      expect(data.resourceStates.value.posts).toBe('loading')

      pending.complete(response('match'))
      await flushPromises()
      const posts = data.posts.value
      expect(posts.map(({ id }) => id)).toEqual(['match'])

      mocks.route.query['q'] = '\u3000winter  festival\t'
      await nextTick()
      await flushPromises()
      expect(mocks.search).toHaveBeenCalledOnce()
      expect(signal.aborted).toBe(false)
      expect(data.posts.value).toBe(posts)
    }
  )

  it.each([
    { name: 'null', query: null },
    { name: 'a repeated parameter', query: ['winter', 'festival'] },
    { name: 'an empty array', query: [] },
  ])('ignores a non-string route query ($name)', async ({ query }) => {
    mocks.route.query['q'] = query
    const data = start('explore')
    await flushPromises()

    expect(mocks.search).not.toHaveBeenCalled()
    expect(mocks.posts).toHaveBeenCalledOnce()
    expect(data.posts.value.map(({ id }) => id)).toEqual(['post'])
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

  it('does not reload explore posts when the schedule month changes', async () => {
    const pendingPosts = heldPage()
    mocks.posts.mockReturnValueOnce(pendingPosts.promise)

    const data = start('explore')
    const signal = mocks.posts.mock.calls[0]![1].signal

    mocks.route.query['month'] = '2026-07'
    await nextTick()

    expect(mocks.posts).toHaveBeenCalledOnce()
    expect(signal.aborted).toBe(false)
    expect(data.resourceStates.value.posts).toBe('loading')

    pendingPosts.complete({ items: [{ id: 'explore-post' }], has_more: false, next_cursor: null })
    await flushPromises()

    expect(data.posts.value.map(({ id }) => id)).toEqual(['explore-post'])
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

  it.each(['projected', 'legacy'])(
    'keeps the first copy of each event across overlapping %s pages',
    async (mode) => {
      mocks.route.query['month'] = '2026-07'
      const projected = mode === 'projected'
      const month = projected ? { calendar_month: '2026-07' } : {}
      const day = projected ? { display_day: '2026-07-01' } : {}
      const first = { id: 'first', title: 'Original event', ...day }
      const second = { id: 'second', title: 'Another event', ...day }
      const uuid = { id: '019AB001-0000-7000-8000-000000000001', ...day }
      const distinct = { ...first, id: 'FIRST' }
      if (!projected) mocks.schedules.mockResolvedValueOnce(response('probe'))
      mocks.schedules
        .mockResolvedValueOnce({
          ...month,
          items: [first, first, uuid],
          has_more: true,
          next_cursor: 'p2',
        })
        .mockResolvedValueOnce({
          ...month,
          items: [
            { ...first, title: 'Duplicate' },
            { ...uuid, id: uuid.id.toLowerCase() },
            second,
            second,
            distinct,
          ],
          has_more: false,
        })

      const data = start(projected ? 'home' : 'schedule')
      await flushPromises()
      expect(data.events.value).toEqual([first, uuid, second, distinct])
      expect(data.resourceStates.value.events).toBe('ready')
    }
  )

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
    ['blank event ID', projectedPage('2026-07', '   ', '2026-07-02')],
    [
      'missing event ID',
      { calendar_month: '2026-07', items: [{ display_day: '2026-07-02' }], has_more: false },
    ],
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

  it('keeps a pending home continuation and its cursor when retrying the calendar', async () => {
    mocks.route.query['month'] = '2026-07'
    const nextPosts = heldPage()
    const calendar = heldPage<ReturnType<typeof projectedPage>>()
    mocks.posts
      .mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: 'post-cursor' })
      .mockReturnValueOnce(nextPosts.promise)
    mocks.schedules
      .mockRejectedValueOnce(new Error('Offline'))
      .mockReturnValueOnce(calendar.promise)
    const data = start('home')
    await flushPromises()

    const pagination = data.load(true)
    const retry = data.retryHome('events')
    await data.retryHome('events')
    expect(mocks.schedules).toHaveBeenCalledTimes(2)
    expect(mocks.posts.mock.calls[1]![1].signal.aborted).toBe(false)
    expect(data.posts.value.map(({ id }) => id)).toEqual(['first'])
    expect(data.hasMore.value).toBe(true)
    expect(data.resourceStates.value).toEqual({
      posts: 'loading',
      events: 'loading',
      discussions: 'ready',
    })

    calendar.complete(projectedPage('2026-07', 'calendar', '2026-07-01'))
    await retry
    expect(data.loading.value).toBe(true)
    nextPosts.complete(response('second'))
    await pagination
    expect(data.posts.value.map(({ id }) => id)).toEqual(['first', 'second'])
    expect(data.events.value.map(({ id }) => id)).toEqual(['calendar'])
    expect(data.loading.value).toBe(false)
    expect(data.error.value).toBe('')
  })

  it('only fetches another post page when loading more on home', async () => {
    mocks.posts
      .mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: 'post-cursor' })
      .mockResolvedValueOnce(response('next'))
    const data = start('home')
    await flushPromises()
    const initialScheduleCalls = mocks.schedules.mock.calls.length

    await data.load(true)

    expect(mocks.posts.mock.calls[1]![0].cursor).toBe('post-cursor')
    expect(mocks.discussions).toHaveBeenCalledOnce()
    expect(mocks.schedules).toHaveBeenCalledTimes(initialScheduleCalls)
  })

  it.each(['posts first', 'other sections first'])(
    'loads another home post page while other sections are pending (%s)',
    async (order) => {
      mocks.route.query['month'] = '2026-07'
      const nextPosts = heldPage()
      const events = heldPage<ReturnType<typeof projectedPage>>()
      const discussions = heldPage()
      mocks.posts
        .mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: 'post-cursor' })
        .mockReturnValueOnce(nextPosts.promise)
      mocks.schedules.mockReturnValueOnce(events.promise)
      mocks.discussions.mockReturnValueOnce(discussions.promise)
      const data = start('home')
      await flushPromises()
      expect(data.resourceStates.value.posts).toBe('ready')
      expect(data.loading.value).toBe(true)

      const pagination = data.load(true)
      await data.load(true)
      expect(mocks.posts).toHaveBeenCalledTimes(2)
      expect(mocks.posts.mock.calls[1]![0].cursor).toBe('post-cursor')
      const signal = mocks.posts.mock.calls[0]![1].signal
      expect(mocks.posts.mock.calls[1]![1].signal).toBe(signal)
      const calendarSignal = mocks.schedules.mock.calls[0]![1].signal
      expect(calendarSignal).not.toBe(signal)
      expect(calendarSignal.aborted).toBe(false)
      expect(mocks.discussions.mock.calls[0]![1].signal).toBe(signal)
      expect(signal.aborted).toBe(false)

      if (order === 'posts first') {
        nextPosts.complete(response('second'))
        await pagination
      } else {
        events.complete(projectedPage('2026-07', 'calendar', '2026-07-01'))
        discussions.complete(response('discussion'))
        await flushPromises()
      }
      expect(data.resourceStates.value.posts).toBe(order === 'posts first' ? 'ready' : 'loading')
      expect(data.resourceStates.value.events).toBe(order === 'posts first' ? 'loading' : 'ready')
      expect(data.loading.value).toBe(true)

      if (order === 'posts first') {
        events.complete(projectedPage('2026-07', 'calendar', '2026-07-01'))
        discussions.complete(response('discussion'))
        await flushPromises()
      } else {
        nextPosts.complete(response('second'))
        await pagination
      }

      expect(data.posts.value.map(({ id }) => id)).toEqual(['first', 'second'])
      expect(data.events.value.map(({ id }) => id)).toEqual(['calendar'])
      expect(data.discussions.value.map(({ id }) => id)).toEqual(['discussion'])
      expect(data.resourceStates.value).toEqual({
        posts: 'ready',
        events: 'ready',
        discussions: 'ready',
      })
      expect(data.loading.value).toBe(false)
      expect(data.hasMore.value).toBe(false)
      expect(mocks.schedules).toHaveBeenCalledOnce()
      expect(mocks.discussions).toHaveBeenCalledOnce()
    }
  )

  it('retains another home section error while posts continue successfully', async () => {
    mocks.posts
      .mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: 'post-cursor' })
      .mockResolvedValueOnce(response('second'))
    mocks.schedules.mockRejectedValueOnce(new Error('calendar unavailable'))
    const data = start('home')
    await flushPromises()
    expect(data.error.value).toBeTruthy()

    const pagination = data.load(true)
    expect(data.error.value).toBeTruthy()
    await pagination

    expect(data.posts.value.map(({ id }) => id)).toEqual(['first', 'second'])
    expect(data.resourceStates.value.posts).toBe('ready')
    expect(data.resourceStates.value.events).toBe('error')
    expect(data.error.value).toBeTruthy()
    expect(data.loading.value).toBe(false)
  })

  it.each([false, true])(
    'clears a home pagination error on retry (other sections pending: %s)',
    async (pending) => {
      mocks.route.query['month'] = '2026-07'
      const events = heldPage<ReturnType<typeof projectedPage>>()
      mocks.posts
        .mockResolvedValueOnce({ ...response('first'), has_more: true, next_cursor: 'post-cursor' })
        .mockRejectedValueOnce(new Error('next page unavailable'))
        .mockResolvedValueOnce(response('second'))
      mocks.schedules.mockReturnValueOnce(events.promise)
      const data = start('home')
      await flushPromises()

      await data.load(true)
      expect(data.resourceStates.value.posts).toBe('error')
      expect(data.error.value).toBeTruthy()
      expect(data.loading.value).toBe(true)
      if (!pending) {
        events.complete(projectedPage('2026-07', 'calendar', '2026-07-01'))
        await flushPromises()
      }
      expect(data.loading.value).toBe(pending)
      expect(data.error.value).toBeTruthy()

      await data.load(true)
      expect(mocks.posts.mock.calls[2]![0].cursor).toBe('post-cursor')
      expect(data.posts.value.map(({ id }) => id)).toEqual(['first', 'second'])
      expect(data.error.value).toBe('')
      expect(data.loading.value).toBe(pending)
      if (pending) {
        events.complete(projectedPage('2026-07', 'calendar', '2026-07-01'))
        await flushPromises()
      }
      expect(data.loading.value).toBe(false)
      expect(data.error.value).toBe('')
    }
  )

  it('isolates a reload from pending home sections and pagination', async () => {
    mocks.route.query['month'] = '2026-07'
    const oldPosts = heldPage()
    const oldEvents = heldPage<ReturnType<typeof projectedPage>>()
    const oldDiscussions = heldPage()
    const newPosts = heldPage()
    mocks.posts
      .mockResolvedValueOnce({
        ...response('old-first'),
        has_more: true,
        next_cursor: 'old-cursor',
      })
      .mockReturnValueOnce(oldPosts.promise)
      .mockReturnValueOnce(newPosts.promise)
    mocks.schedules
      .mockReturnValueOnce(oldEvents.promise)
      .mockResolvedValueOnce(projectedPage('2026-07', 'new-calendar', '2026-07-01'))
    mocks.discussions
      .mockReturnValueOnce(oldDiscussions.promise)
      .mockResolvedValueOnce(response('new-discussion'))
    const data = start('home')
    await flushPromises()
    const pagination = data.load(true)
    expect(mocks.posts).toHaveBeenCalledTimes(2)
    const oldSignal = mocks.posts.mock.calls[0]![1].signal

    const reload = data.load()
    expect(oldSignal.aborted).toBe(true)
    const newSignal = mocks.posts.mock.calls[2]![1].signal
    expect(newSignal.aborted).toBe(false)
    oldPosts.complete(response('old-next'))
    oldEvents.complete(projectedPage('2026-07', 'old-calendar', '2026-07-01'))
    oldDiscussions.complete(response('old-discussion'))
    await pagination
    await flushPromises()
    expect(data.posts.value).toEqual([])
    expect(data.events.value.map(({ id }) => id)).toEqual(['new-calendar'])
    expect(data.discussions.value.map(({ id }) => id)).toEqual(['new-discussion'])
    expect(data.resourceStates.value.posts).toBe('loading')
    expect(data.loading.value).toBe(true)
    expect(data.hasMore.value).toBe(false)
    expect(data.error.value).toBe('')

    newPosts.complete(response('new-post'))
    await reload
    expect(data.posts.value.map(({ id }) => id)).toEqual(['new-post'])
    expect(data.resourceStates.value.posts).toBe('ready')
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

  it.each(['explore', 'community'])(
    'ignores another next-page request while the current %s page is pending',
    async (page) => {
      let finish!: (value: ReturnType<typeof response>) => void
      const service = page === 'community' ? mocks.discussions : mocks.posts
      service
        .mockResolvedValueOnce({
          items: [{ id: 'first' }],
          has_more: true,
          next_cursor: 'cursor-2',
        })
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve
          })
        )
      const data = start(page)
      await flushPromises()
      const pending = data.load(true)
      const signal = service.mock.calls[1]![1].signal
      await data.load(true)
      expect(service).toHaveBeenCalledTimes(2)
      expect(signal.aborted).toBe(false)
      const items = page === 'community' ? data.discussions : data.posts
      expect(items.value.map((item) => item.id)).toEqual(['first'])
      finish(response('second'))
      await pending
      expect(items.value.map((item) => item.id)).toEqual(['first', 'second'])
    }
  )

  it.each([
    { label: 'explore', page: 'explore', resource: 'posts', service: mocks.posts },
    { label: 'search', page: 'explore', resource: 'posts', service: mocks.search },
    { label: 'community', page: 'community', resource: 'discussions', service: mocks.discussions },
  ] as const)(
    'advances through overlapping $label pages and retries the last valid cursor after a cycle',
    async ({ label, page, resource, service }) => {
      if (label === 'search') mocks.route.query['q'] = 'current'
      const cursor = 'cursor-2+/='
      const uuid = { id: '019AB001-0000-7000-8000-000000000001', title: 'original' }
      const alias = { id: uuid.id.toLowerCase(), title: 'duplicate' }
      service
        .mockResolvedValueOnce({
          items: [{ id: 'first' }, { id: 'first' }, uuid, alias],
          has_more: true,
          next_cursor: cursor,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'FIRST' }, alias, { id: 'second' }, { id: 'second' }],
          has_more: true,
          next_cursor: 'cursor-3',
        })
        .mockResolvedValueOnce({
          items: [{ id: 'first' }, alias, { id: 'second' }],
          has_more: true,
          next_cursor: 'cursor-4',
        })
        .mockResolvedValueOnce({ ...response('invalid'), has_more: true, next_cursor: cursor })
        .mockResolvedValueOnce(response('third'))

      const data = start(page)
      await flushPromises()
      expect(data[resource].value).toEqual([{ id: 'first' }, uuid])
      await data.load(true)
      const rows = data[resource].value
      expect(rows).toEqual([{ id: 'first' }, uuid, { id: 'FIRST' }, { id: 'second' }])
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
      expect(data[resource].value.map(({ id }) => id)).toEqual([
        'first',
        uuid.id,
        'FIRST',
        'second',
        'third',
      ])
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
