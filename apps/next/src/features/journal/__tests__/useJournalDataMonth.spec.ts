import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useJournalData } from '../useJournalData'

const mocks = vi.hoisted(() => ({
  route: { query: {} as Record<string, string> },
  auth: { isAuthenticated: false, user: undefined },
  favorites: { isLoading: false, hasMore: false },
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
vi.mock('../useJournalFavoritePosts', async () => {
  const { ref } = await import('vue')
  return { useJournalFavoritePosts: () => ref([]) }
})
vi.mock('../models', () => ({
  postModel: (value: unknown) => value,
  eventModel: (value: unknown) => value,
  discussionModel: (value: unknown) => value,
}))

const wrappers: VueWrapper[] = []
let visibility: DocumentVisibilityState

function start(page: string, query: Record<string, string> = {}) {
  mocks.route.query = query
  let data: ReturnType<typeof useJournalData> | undefined
  const wrapper = mount(
    defineComponent({
      setup() {
        data = useJournalData(ref(page))
        return () => null
      },
    })
  )
  wrappers.push(wrapper)
  if (!data) throw new Error('Journal data was not initialized')
  return data
}

function setVisibility(value: DocumentVisibilityState) {
  visibility = value
  document.dispatchEvent(new Event('visibilitychange'))
}

function requestCounts() {
  return {
    posts: mocks.posts.mock.calls.length,
    search: mocks.search.mock.calls.length,
    schedules: mocks.schedules.mock.calls.length,
    discussions: mocks.discussions.mock.calls.length,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-31T15:59:59Z'))
  vi.stubEnv('DEV', true)
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => visibility === 'hidden')
  mocks.route = reactive({ query: {} })
  mocks.posts.mockResolvedValue({
    items: [{ id: 'post' }],
    has_more: true,
    next_cursor: 'next-posts',
  })
  mocks.search.mockResolvedValue({ items: [], has_more: false, next_cursor: null })
  mocks.schedules.mockImplementation(async ({ month }: { month: string }) => ({
    calendar_month: month,
    items: [{ id: `event-${month}`, display_day: `${month}-01` }],
    has_more: false,
    next_cursor: null,
  }))
  mocks.discussions.mockResolvedValue({
    items: [{ id: 'discussion' }],
    has_more: true,
    next_cursor: 'next-discussions',
  })
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('journal default Taipei month', () => {
  it.each(['0000-01', '0099-12', '0100-01', '9999-12'])(
    'preserves an explicit four-digit calendar month: %s',
    async (month) => {
      const data = start('schedule', { month })
      await flushPromises()

      expect(data.month.value).toBe(month)
      expect(mocks.schedules.mock.calls[0]?.[0].month).toBe(month)
    }
  )

  it.each(['home', 'schedule'])(
    'refreshes the %s calendar at Taipei New Year without requesting early',
    async (page) => {
      const data = start(page)
      await flushPromises()
      expect(data.month.value).toBe('2026-12')
      expect(data.events.value.map(({ id }) => id)).toEqual(['event-2026-12'])
      expect(mocks.schedules).toHaveBeenCalledOnce()
      const initialRequests = requestCounts()

      await vi.advanceTimersByTimeAsync(999)
      await flushPromises()
      expect(data.month.value).toBe('2026-12')
      expect(requestCounts()).toEqual(initialRequests)

      await vi.advanceTimersByTimeAsync(1)
      await flushPromises()
      expect(data.month.value).toBe('2027-01')
      expect(mocks.schedules.mock.calls.map(([params]) => params.month)).toEqual([
        '2026-12',
        '2027-01',
      ])
      expect(data.events.value.map(({ id }) => id)).toEqual(['event-2027-01'])
      expect(data.error.value).toBe('')
    }
  )

  it('preserves loaded home pages and the next cursor at Taipei New Year', async () => {
    mocks.search.mockResolvedValueOnce({
      items: [{ id: 'post' }],
      has_more: true,
      next_cursor: 'page-2',
    })
    const data = start('home', { q: 'Original' })
    await flushPromises()
    mocks.search.mockResolvedValueOnce({
      items: [{ id: 'post-2' }],
      has_more: true,
      next_cursor: 'page-3',
    })
    await data.load(true)
    const discussions = data.discussions.value

    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()

    expect(requestCounts()).toEqual({ posts: 0, search: 2, schedules: 2, discussions: 1 })
    expect(data.events.value.map(({ id }) => id)).toEqual(['event-2027-01'])
    expect(data.discussions.value).toBe(discussions)
    expect(data.posts.value.map(({ id }) => id)).toEqual(['post', 'post-2'])
    expect(data.hasMore.value).toBe(true)
    mocks.search.mockResolvedValueOnce({ items: [{ id: 'post-3' }], has_more: false })
    await data.load(true)
    expect(mocks.search.mock.lastCall?.[0]).toEqual({ q: 'Original', limit: 24, cursor: 'page-3' })
    expect(data.posts.value.map(({ id }) => id)).toEqual(['post', 'post-2', 'post-3'])
    expect(data.hasMore.value).toBe(false)
  })

  it.each(['success', 'failure'] as const)(
    'ignores late calendar %s without cancelling an ongoing home feed request',
    async (outcome) => {
      const calendar = Promise.withResolvers<unknown>()
      const feed = Promise.withResolvers<unknown>()
      mocks.schedules.mockReturnValueOnce(calendar.promise)
      mocks.posts.mockReturnValueOnce(feed.promise)
      const data = start('home')
      await flushPromises()
      const firstCalendar = mocks.schedules.mock.calls[0]?.[1].signal
      const firstFeed = mocks.posts.mock.calls[0]?.[1].signal

      mocks.route.query['month'] = '2027-02'
      await flushPromises()
      expect(firstCalendar.aborted).toBe(true)
      expect(firstFeed.aborted).toBe(false)
      expect(data.resourceStates.value).toEqual({
        posts: 'loading',
        events: 'ready',
        discussions: 'ready',
      })
      expect(data.loading.value).toBe(true)
      feed.resolve({ items: [{ id: 'first' }], has_more: false })
      await flushPromises()
      expect(data.posts.value.map(({ id }) => id)).toEqual(['first'])
      expect(data.loading.value).toBe(false)

      if (outcome === 'failure') calendar.reject(new Error('old calendar failed'))
      else {
        calendar.resolve({
          calendar_month: '2026-12',
          items: [{ id: 'stale', display_day: '2026-12-10' }],
          has_more: false,
        })
      }
      await flushPromises()
      expect(data.events.value.map(({ id }) => id)).toEqual(['event-2027-02'])
      expect(data.resourceStates.value.events).toBe('ready')
      expect(data.error.value).toBe('')
      expect(requestCounts()).toEqual({ posts: 1, search: 0, schedules: 2, discussions: 1 })
    }
  )

  it('clears the prior month during a failed change and retries only the calendar', async () => {
    const data = start('home')
    await flushPromises()
    const posts = data.posts.value
    const calendar = Promise.withResolvers<unknown>()
    mocks.schedules.mockReturnValueOnce(calendar.promise)
    mocks.route.query['month'] = '2027-02'
    await flushPromises()
    expect(data.events.value).toEqual([])
    expect(data.resourceStates.value.events).toBe('loading')
    calendar.reject(new Error('offline'))
    await flushPromises()
    expect(data.resourceStates.value.events).toBe('error')
    expect(data.loading.value).toBe(false)
    expect(data.posts.value).toBe(posts)

    await data.retryHome('events')
    expect(data.events.value.map(({ id }) => id)).toEqual(['event-2027-02'])
    expect(data.error.value).toBe('')
    expect(requestCounts()).toEqual({ posts: 1, search: 0, schedules: 3, discussions: 1 })
  })

  it('cancels both the current calendar and the original feed on unmount', async () => {
    const feed = Promise.withResolvers<unknown>()
    const calendar = Promise.withResolvers<unknown>()
    mocks.posts.mockReturnValueOnce(feed.promise)
    const data = start('home')
    await flushPromises()
    mocks.schedules.mockReturnValueOnce(calendar.promise)
    mocks.route.query['month'] = '2027-02'
    await flushPromises()
    const feedSignal = mocks.posts.mock.calls[0]?.[1].signal
    const calendarSignal = mocks.schedules.mock.lastCall?.[1].signal
    expect(feedSignal.aborted).toBe(false)
    expect(calendarSignal.aborted).toBe(false)

    wrappers.pop()?.unmount()
    expect(feedSignal.aborted).toBe(true)
    expect(calendarSignal.aborted).toBe(true)
    feed.resolve({ items: [{ id: 'stale' }], has_more: false })
    calendar.reject(new Error('offline'))
    await flushPromises()
    expect(data.posts.value).toEqual([])
    expect(data.error.value).toBe('')
  })

  it.each(['focus', 'pageshow'])(
    'catches a visible clock change on %s only once',
    async (event) => {
      vi.setSystemTime(new Date('2026-12-31T15:30:00Z'))
      const data = start('schedule')
      await flushPromises()
      expect(data.month.value).toBe('2026-12')
      vi.setSystemTime(new Date('2026-12-31T16:05:00Z'))
      window.dispatchEvent(new Event(event))
      await flushPromises()
      expect(data.month.value).toBe('2027-01')
      expect(data.events.value.map(({ id }) => id)).toEqual(['event-2027-01'])
      window.dispatchEvent(new Event('focus'))
      setVisibility('visible')
      await flushPromises()
      expect(mocks.schedules.mock.calls.map(([params]) => params.month)).toEqual([
        '2026-12',
        '2027-01',
      ])
    }
  )

  it.each(['home', 'schedule'])(
    'refreshes the %s calendar as soon as a hidden month rollover becomes visible',
    async (page) => {
      const data = start(page)
      await flushPromises()
      const initialRequests = requestCounts()
      setVisibility('hidden')

      await vi.advanceTimersByTimeAsync(60_000)
      await flushPromises()
      expect(data.month.value).toBe('2026-12')
      expect(requestCounts()).toEqual(initialRequests)

      setVisibility('visible')
      await flushPromises()
      expect(data.month.value).toBe('2027-01')
      expect(mocks.schedules.mock.calls.map(([params]) => params.month)).toEqual([
        '2026-12',
        '2027-01',
      ])
      expect(data.events.value.map(({ id }) => id)).toEqual(['event-2027-01'])
    }
  )

  it.each(['home', 'schedule'])(
    'preserves an explicit month on %s across New Year',
    async (page) => {
      const data = start(page, { month: '2026-11' })
      await flushPromises()
      const events = data.events.value
      const initialRequests = requestCounts()

      await vi.advanceTimersByTimeAsync(1000)
      setVisibility('hidden')
      setVisibility('visible')
      await flushPromises()

      expect(data.month.value).toBe('2026-11')
      expect(data.events.value).toBe(events)
      expect(requestCounts()).toEqual(initialRequests)
      expect(mocks.schedules.mock.calls[0]?.[0].month).toBe('2026-11')
    }
  )

  it.each(['home', 'schedule'])(
    'preserves the DEV reference fixture month on %s across New Year',
    async (page) => {
      const data = start(page, { 'journal-fixture': 'reference' })
      await flushPromises()
      expect(data.fixture.value).toBe(true)
      expect(data.month.value).toBe('2026-11')

      await vi.advanceTimersByTimeAsync(1000)
      setVisibility('hidden')
      setVisibility('visible')
      await flushPromises()

      expect(data.fixture.value).toBe(true)
      expect(data.month.value).toBe('2026-11')
      expect(requestCounts()).toEqual({ posts: 0, search: 0, schedules: 0, discussions: 0 })
    }
  )

  it.each(['explore', 'community'])(
    'preserves the %s feed and pagination across a month rollover',
    async (page) => {
      const data = start(page)
      await flushPromises()
      const posts = data.posts.value
      const discussions = data.discussions.value
      const initialRequests = requestCounts()
      expect(data.hasMore.value).toBe(true)
      expect(page === 'explore' ? posts : discussions).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(1000)
      setVisibility('hidden')
      setVisibility('visible')
      await flushPromises()

      expect(data.posts.value).toBe(posts)
      expect(data.discussions.value).toBe(discussions)
      expect(data.hasMore.value).toBe(true)
      expect(data.loading.value).toBe(false)
      expect(data.error.value).toBe('')
      expect(requestCounts()).toEqual(initialRequests)
    }
  )
})
