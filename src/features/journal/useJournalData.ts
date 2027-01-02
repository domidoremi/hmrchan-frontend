import { ref, computed, watch, onScopeDispose, type Ref } from 'vue'
import { useRoute } from 'vue-router'
import { postService } from '@/api/postService'
import { searchService } from '@/api/searchService'
import { discussionService } from '@/api/discussionService'
import { scheduleService, type ScheduleListResponse } from '@/api/scheduleService'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { readFeedCursor } from '@/utils/feedPagination'
import { mergeById } from '@/utils/mergeById'
import { publicIdKey } from '@/types/publicId'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { useJournalFavoritePosts, type FavoriteDetails } from './useJournalFavoritePosts'
import { useTaipeiToday } from './useTaipeiToday'
import { journalBrowseFilters, journalFavoriteFilters } from './journalRoute'
import { currentExploreGeneration, type ExploreFeed } from './exploreReturnState'
import type { JournalResource, JournalResourceStates } from './resourceState'
import {
  postModel,
  discussionModel,
  eventModel,
  type JournalPost,
  type JournalEvent,
  type JournalDiscussion,
} from './models'

function checkSchedulePage(page: ScheduleListResponse, cursors: Set<string>) {
  if (
    !page ||
    !Array.isArray(page.items) ||
    page.items.some((item) => !item || typeof item !== 'object' || Array.isArray(item)) ||
    typeof page.has_more !== 'boolean'
  ) {
    throw new Error('Invalid schedule page')
  }
  const next = page.next_cursor
  if (!page.has_more) {
    if (next != null && next !== '') throw new Error('Unexpected schedule cursor')
    return null
  }
  if (typeof next !== 'string' || !next.trim() || !page.items.length || cursors.has(next)) {
    throw new Error('Invalid schedule cursor')
  }
  cursors.add(next)
  return next
}

export function useJournalData(
  page: Ref<string>,
  initialFeed?: ExploreFeed,
  favoriteReturn?: { restored: boolean; details: FavoriteDetails }
) {
  const route = useRoute(),
    auth = useAuthStore(),
    favorites = useFavoritesStore()
  const posts = ref<JournalPost[]>(initialFeed?.posts ?? []),
    eventCalendar = ref<{ items: JournalEvent[]; month?: string }>({ items: [] }),
    discussions = ref<JournalDiscussion[]>([])
  const requestStates = ref<JournalResourceStates>({
    // If a continuation was aborted on leave, resume from its cursor without a busy state.
    posts: initialFeed ? (initialFeed.failed ? 'error' : 'ready') : 'idle',
    events: 'idle',
    discussions: 'idle',
  })
  const fixtureLoading = ref(false),
    requestFailed = ref(false),
    feedCursor = ref<string | null>(initialFeed?.cursor ?? null)
  const discussionRevision = ref(0)
  let controller: AbortController | undefined
  let calendarController: AbortController | undefined
  const feedCursors = initialFeed?.cursors ?? new Set<string>()
  let feedGeneration = initialFeed?.generation ?? currentExploreGeneration()
  const privateSessionGeneration = ref(0)
  const fixture = computed(
    () => import.meta.env.DEV && route.query['journal-fixture'] === 'reference'
  )
  const liveFavorites = computed(
    () => page.value === 'favorites' && !fixture.value && auth.isAuthenticated
  )
  const favoritePosts = useJournalFavoritePosts(liveFavorites, favoriteReturn?.details)
  const restoredFavorites = liveFavorites.value && favoriteReturn?.restored
  if (restoredFavorites) posts.value = favoritePosts.value
  const favoriteFilters = computed(() => journalFavoriteFilters(route.query))
  // A page-size change can replace the request started here. Follow the store's latest list.
  const loading = computed(() =>
    liveFavorites.value
      ? favorites.isLoading
      : fixtureLoading.value || Object.values(requestStates.value).includes('loading')
  )
  const resourceStates = computed<JournalResourceStates>(() => {
    if (!liveFavorites.value) return requestStates.value
    return {
      ...requestStates.value,
      posts: loading.value ? 'loading' : favorites.error || requestFailed.value ? 'error' : 'ready',
    }
  })
  const error = computed(() =>
    requestFailed.value || Object.values(resourceStates.value).includes('error')
      ? '暂时无法加载，请重试'
      : ''
  )
  const hasMore = computed(() =>
    liveFavorites.value
      ? favorites.hasMore && (!favorites.error || favorites.hasPaginationError)
      : feedCursor.value !== null
  )
  const query = computed(() =>
    typeof route.query['q'] === 'string' ? route.query['q'].trim() : ''
  )
  const exploreFilters = computed(() =>
    page.value === 'explore' && !fixture.value
      ? journalBrowseFilters(route.query, page.value)
      : undefined
  )
  const feedPlatform = computed(() => {
    const platform = exploreFilters.value?.platform
    if (!platform || platform === 'all') return undefined
    return platform === 'x' ? 'twitter' : platform
  })
  // Search supports a platform constraint but owns its own result order.
  const byLikes = computed(() => !query.value && exploreFilters.value?.sort === 'popular')
  const today = useTaipeiToday()
  const month = computed(() => {
    const value = route.query['month']
    if (typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return value
    return fixture.value ? '2026-11' : today.value.slice(0, 7)
  })
  function applyFeedCursor(next: string | null) {
    if (next) feedCursors.add(next)
    feedCursor.value = next
  }
  function snapshotFeed(): ExploreFeed {
    return {
      generation: feedGeneration,
      posts: posts.value,
      cursor: feedCursor.value,
      cursors: new Set(feedCursors),
      failed: requestStates.value.posts === 'error',
    }
  }
  function load(more = false) {
    return request({ more })
  }
  async function retryHome(resource: JournalResource) {
    if (page.value !== 'home' || resourceStates.value[resource] !== 'error') return
    await request({ more: resource === 'posts' && hasMore.value, only: resource })
  }
  async function request({
    more = false,
    only,
    keepHomePanels = false,
  }: {
    more?: boolean
    only?: JournalResource
    keepHomePanels?: boolean
  }) {
    const feedBusy =
      page.value === 'home' ? resourceStates.value.posts === 'loading' : loading.value
    if (more && (feedBusy || !hasMore.value)) return
    const refresh = !more && !only
    const keepEvents = keepHomePanels && requestStates.value.events === 'ready'
    const keepDiscussions = keepHomePanels && requestStates.value.discussions === 'ready'
    const homeSection = (resource: JournalResource) =>
      page.value === 'home' && (!only || only === resource)
    // A month change replaces only the calendar, even during a feed request.
    if (refresh || !loading.value || !controller) {
      controller?.abort()
      calendarController?.abort()
      controller = new AbortController()
    }
    const pageSignal = controller.signal
    async function track(
      resource: JournalResource,
      task: (config: { signal: AbortSignal; skipErrorToast: true }) => Promise<void>
    ) {
      let signal = pageSignal
      if (resource === 'events') {
        calendarController?.abort()
        calendarController = new AbortController()
        signal = calendarController.signal
      }
      requestStates.value[resource] = 'loading'
      try {
        await task({ signal, skipErrorToast: true })
        if (!signal.aborted) requestStates.value[resource] = 'ready'
      } catch {
        if (!signal.aborted) requestStates.value[resource] = 'error'
      }
    }
    fixtureLoading.value = fixture.value
    requestFailed.value = false
    if (refresh) {
      // Only a full reload makes the feed reusable after a session or result was invalidated.
      feedGeneration = currentExploreGeneration()
      // Publishing can replace the list even when the search term stays the same.
      if (page.value === 'community') discussionRevision.value++
      feedCursors.clear()
      feedCursor.value = null
      posts.value = liveFavorites.value ? favoritePosts.value : []
      if (!keepEvents) eventCalendar.value = { items: [] }
      if (!keepDiscussions) discussions.value = []
      requestStates.value = {
        posts: 'idle',
        events: keepEvents ? 'ready' : 'idle',
        discussions: keepDiscussions ? 'ready' : 'idle',
      }
    }
    try {
      if (page.value === 'favorites' && !fixture.value) {
        if (liveFavorites.value) {
          favorites.setFilter(favoriteFilters.value, false)
          await favorites.fetchFavorites(!more)
        } else requestStates.value.posts = 'ready'
        return
      }
      if (import.meta.env.DEV && fixture.value) {
        const reference = await import('./reference-data.json')
        if (pageSignal.aborted) return
        posts.value =
          page.value === 'favorites'
            ? []
            : reference.posts.map((post) => ({
                ...post,
                image: post.image ? '/journal/' + post.image : null,
                avatar: null,
                authorId: null,
              }))
        eventCalendar.value = {
          items: reference.events.map((event) => ({
            ...event,
            month: 11,
            date: '2026-11-' + String(event.day).padStart(2, '0'),
            description: event.desc,
            url: null,
          })),
        }
        discussions.value = reference.discussions
        requestStates.value = { posts: 'ready', events: 'ready', discussions: 'ready' }
        return
      }
      const jobs: Promise<void>[] = []
      if (homeSection('posts') || page.value === 'explore')
        jobs.push(
          track('posts', async (config) => {
            const params = {
              limit: 24,
              cursor: feedCursor.value,
              ...(feedPlatform.value ? { platform: feedPlatform.value } : {}),
            }
            const response = query.value
              ? await searchService.searchPosts({ q: query.value, ...params }, config)
              : await postService.listPosts(
                  {
                    ...params,
                    ...(byLikes.value ? { sort_by: 'like_count' } : {}),
                  },
                  config
                )
            if (config.signal.aborted) return
            const next = readFeedCursor(response, feedCursors)
            posts.value = mergeById(
              more ? posts.value : [],
              response.items.map(postModel),
              publicIdKey
            )
            applyFeedCursor(next)
          })
        )
      if (!more && !keepEvents && (page.value === 'schedule' || homeSection('events')))
        jobs.push(
          track('events', async (config) => {
            const selectedMonth = month.value
            const monthStart = new Date(`${selectedMonth}-01T00:00:00Z`)
            monthStart.setUTCMonth(monthStart.getUTCMonth() + 1, 0)
            const lastDay = monthStart.getUTCDate()
            const range = {
              start: `${selectedMonth}-01T00:00:00+08:00`,
              end: `${selectedMonth}-${lastDay}T23:59:59.999999+08:00`,
            }
            const collected = new Map<string, JournalEvent>()
            const cursors = new Set<string>()
            let legacy = false
            let next: string | null = null
            do {
              const response = await scheduleService.list(
                {
                  limit: 100,
                  cursor: next,
                  ...(legacy ? range : { month: selectedMonth }),
                  published_only: true,
                },
                config
              )
              if (config.signal.aborted) return
              const nextCursor = checkSchedulePage(response, cursors)
              const hasProjection = Object.hasOwn(response, 'calendar_month')
              if (
                !hasProjection &&
                response.items.some((item) => Object.hasOwn(item, 'display_day'))
              ) {
                throw new Error('Missing schedule month marker')
              }
              if (!legacy && !next && !hasProjection) {
                // Old services ignore the month parameter. The probe items are not month-bound.
                legacy = true
                cursors.clear()
                continue
              }
              if (legacy ? hasProjection : response.calendar_month !== selectedMonth) {
                throw new Error('Unexpected schedule month')
              }
              if (
                !legacy &&
                response.items.some(({ display_day: day }) => {
                  return (
                    typeof day !== 'string' ||
                    day.length !== 10 ||
                    !day.startsWith(`${selectedMonth}-`) ||
                    !/^[0-9]{2}$/.test(day.slice(-2)) ||
                    Number(day.slice(-2)) < 1 ||
                    Number(day.slice(-2)) > lastDay
                  )
                })
              ) {
                throw new Error('Invalid schedule display day')
              }
              for (const item of response.items) {
                if (typeof item.id !== 'string' || !item.id.trim()) {
                  throw new Error('Invalid schedule event ID')
                }
                const key = publicIdKey(item.id)
                if (!collected.has(key)) collected.set(key, eventModel(item))
              }
              next = nextCursor
              if (!next) break
            } while (true)
            // Only a complete page sequence can invalidate previously saved rows for this month.
            eventCalendar.value = { items: [...collected.values()], month: selectedMonth }
          })
        )
      if (page.value === 'community' || (homeSection('discussions') && !more && !keepDiscussions))
        jobs.push(
          track('discussions', async (config) => {
            const cursor = feedCursor.value
            const params = { limit: 20, ...(more && cursor ? { cursor } : {}) }
            const paginated = page.value === 'community'
            const response =
              paginated && query.value
                ? await discussionService.search(query.value, params, config)
                : await discussionService.list(params, config)
            if (config.signal.aborted) return
            const next = paginated ? readFeedCursor(response, feedCursors) : null
            discussions.value = mergeById(
              more ? discussions.value : [],
              response.items.map(discussionModel),
              publicIdKey
            )
            if (paginated) applyFeedCursor(next)
          })
        )
      await Promise.all(jobs)
    } catch {
      if (!pageSignal.aborted) requestFailed.value = true
    } finally {
      if (!pageSignal.aborted) fixtureLoading.value = false
    }
  }
  onScopeDispose(
    registerPrivateSessionReset(() => {
      if (page.value !== 'favorites' || fixture.value) return
      controller?.abort()
      controller = undefined
      calendarController?.abort()
      calendarController = undefined
      feedCursors.clear()
      feedCursor.value = null
      posts.value = []
      fixtureLoading.value = false
      requestFailed.value = false
      requestStates.value = { posts: 'idle', events: 'idle', discussions: 'idle' }
      privateSessionGeneration.value++
    })
  )
  watch(
    [
      page,
      () => (['home', 'explore', 'community'].includes(page.value) ? query.value : ''),
      () => (['home', 'schedule'].includes(page.value) ? month.value : ''),
      fixture,
      () => (page.value === 'favorites' && !fixture.value ? auth.user?.id : undefined),
      () => (page.value === 'favorites' && !fixture.value ? auth.isAuthenticated : undefined),
      privateSessionGeneration,
      () => (liveFavorites.value ? favoriteFilters.value.folder : undefined),
      () => (liveFavorites.value ? favoriteFilters.value.tag : undefined),
      feedPlatform,
      byLikes,
    ],
    ([view, q, calendar, reference], [lastView, lastQ, lastCalendar, lastReference]) => {
      const sameHome = view === 'home' && lastView === 'home' && !reference && !lastReference
      if (sameHome && q === lastQ && calendar !== lastCalendar) {
        // Keep the initial request or usable results. A continuation belongs to the previous
        // month for focus/feedback, and empty or failed feeds still need a fresh first page.
        const state = requestStates.value.posts
        if ((state === 'loading' && !hasMore.value) || (state === 'ready' && posts.value.length)) {
          eventCalendar.value = { items: [] }
          void request({ only: 'events' })
          return
        }
      }
      // A post search doesn't change the calendar or discussions. Restart unfinished requests only.
      void request({ keepHomePanels: sameHome && q !== lastQ && calendar === lastCalendar })
    },
    { immediate: !initialFeed && !restoredFavorites }
  )
  watch(favoritePosts, (items) => {
    if (page.value === 'favorites' && !fixture.value)
      posts.value = auth.isAuthenticated ? items : []
  })
  onScopeDispose(() => {
    controller?.abort()
    calendarController?.abort()
  })
  return {
    posts,
    events: computed(() => eventCalendar.value.items),
    eventMonth: computed(() => eventCalendar.value.month),
    discussions,
    discussionRevision,
    resourceStates,
    loading,
    error,
    hasMore,
    load,
    snapshotFeed,
    retryHome,
    fixture,
    month,
  }
}
