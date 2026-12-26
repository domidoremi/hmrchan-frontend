import { ref, reactive, computed, watch, onScopeDispose, type Ref } from 'vue'
import { useRoute } from 'vue-router'
import { postService } from '@/api/postService'
import { searchService } from '@/api/searchService'
import { discussionService, type Discussion } from '@/api/discussionService'
import { scheduleService, type ScheduleListResponse } from '@/api/scheduleService'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { publicIdKey } from '@/types/publicId'
import { mergeById } from '@/utils/mergeById'
import { readFeedCursor } from './feedCursor'
import { useJournalFavoritePosts } from './useJournalFavoritePosts'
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

function pinnedFirst(a: JournalDiscussion, b: JournalDiscussion) {
  return Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
}

export function useJournalData(page: Ref<string>) {
  const route = useRoute(),
    auth = useAuthStore(),
    favorites = useFavoritesStore()
  const posts = ref<JournalPost[]>([]),
    events = ref<JournalEvent[]>([]),
    discussions = ref<JournalDiscussion[]>([])
  const locallyPublishedDiscussions = new Map<string, JournalDiscussion>()
  const resourceStates = ref<JournalResourceStates>({
    posts: 'idle',
    events: 'idle',
    discussions: 'idle',
  })
  const loading = ref(false),
    error = ref(''),
    hasMore = ref(false)
  let cursor: string | null = null,
    controller = new AbortController(),
    generation = 0,
    activeLoads = 0
  const feedCursors = new Set<string>()
  const fixture = computed(
    () => import.meta.env.DEV && route.query['journal-fixture'] === 'reference'
  )
  const liveFavorites = computed(() => page.value === 'favorites' && !fixture.value)
  const favoritePosts = useJournalFavoritePosts(liveFavorites)
  const favoriteSession = ref(0)
  onScopeDispose(
    registerPrivateSessionReset(() => {
      if (liveFavorites.value) favoriteSession.value++
    })
  )
  const query = computed(() =>
    typeof route.query['q'] === 'string' ? route.query['q'].trim() : ''
  )
  const month = computed(() => {
    const value = route.query['month']
    if (typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return value
    return fixture.value
      ? '2026-11'
      : new Intl.DateTimeFormat('sv-SE', {
          timeZone: 'Asia/Taipei',
          year: 'numeric',
          month: '2-digit',
        }).format(new Date())
  })
  function applyFeedCursor(next: string | null) {
    if (next) feedCursors.add(next)
    cursor = next
    hasMore.value = next !== null
  }
  function addDiscussion(item: Discussion) {
    const key = publicIdKey(item.id)
    const existing = discussions.value.find(({ id }) => publicIdKey(id) === key)
    const published = existing ?? reactive(discussionModel(item))
    locallyPublishedDiscussions.set(key, published)
    if (!existing) discussions.value = [published, ...discussions.value].sort(pinnedFirst)
    return published
  }
  function syncError() {
    error.value = Object.values(resourceStates.value).includes('error')
      ? '暂时无法加载，请重试'
      : ''
  }
  function syncFavorites() {
    if (!liveFavorites.value) return
    const authenticated = auth.isAuthenticated
    posts.value = authenticated ? favoritePosts.value : []
    hasMore.value = authenticated && favorites.hasMore
    loading.value = authenticated && favorites.isLoading
    resourceStates.value.posts = !authenticated
      ? 'ready'
      : favorites.isLoading
        ? 'loading'
        : favorites.error
          ? 'error'
          : 'ready'
    syncError()
  }
  function load(more = false) {
    return loadResources(more)
  }
  async function retryHome(resource: JournalResource) {
    if (page.value !== 'home' || resourceStates.value[resource] !== 'error') return
    await loadResources(resource === 'posts' && hasMore.value, resource)
  }
  async function loadResources(more: boolean, retry?: JournalResource) {
    const feed = page.value === 'community' ? 'discussions' : 'posts'
    if (more && (resourceStates.value[feed] === 'loading' || !hasMore.value)) return
    const refresh = !more && !retry
    if (refresh) {
      controller.abort()
      controller = new AbortController()
      generation++
      activeLoads = 0
    }
    const current = controller
    const request = generation
    const valid = () => request === generation && !current.signal.aborted
    const config = { signal: current.signal, skipErrorToast: true }
    async function track(resource: JournalResource, task: () => Promise<void>) {
      if (retry && resource !== retry) return
      resourceStates.value[resource] = 'loading'
      syncError()
      try {
        await task()
        if (valid()) resourceStates.value[resource] = 'ready'
      } catch (cause) {
        if (valid()) resourceStates.value[resource] = 'error'
        throw cause
      } finally {
        if (valid()) syncError()
      }
    }
    activeLoads++
    loading.value = true
    if (refresh) {
      error.value = ''
      feedCursors.clear()
      cursor = null
      hasMore.value = false
      posts.value = []
      events.value = []
      discussions.value = [...locallyPublishedDiscussions.values()].sort(pinnedFirst)
      resourceStates.value = { posts: 'idle', events: 'idle', discussions: 'idle' }
    }
    try {
      if (import.meta.env.DEV && fixture.value) {
        const reference = await import('./reference-data.json')
        if (!valid()) return
        posts.value =
          page.value === 'favorites'
            ? []
            : reference.posts.map((post) => ({
                ...post,
                image: post.image ? '/journal/' + post.image : null,
                avatar: null,
                authorId: null,
              }))
        events.value = reference.events.map((event) => ({
          ...event,
          month: 11,
          date: '2026-11-' + String(event.day).padStart(2, '0'),
          description: event.desc,
          url: null,
        }))
        discussions.value = reference.discussions
        resourceStates.value = { posts: 'ready', events: 'ready', discussions: 'ready' }
        return
      }
      const jobs: Promise<void>[] = []
      if (page.value === 'home' || page.value === 'explore')
        jobs.push(
          track('posts', async () => {
            const response = query.value
              ? await searchService.searchPosts({ q: query.value, limit: 24, cursor }, config)
              : await postService.listPosts({ limit: 24, cursor }, config)
            if (!valid()) return
            const next = readFeedCursor(response, feedCursors)
            posts.value = mergeById(
              more ? posts.value : [],
              response.items.map(postModel),
              publicIdKey
            )
            applyFeedCursor(next)
          })
        )
      if (liveFavorites.value) {
        if (auth.isAuthenticated)
          jobs.push(
            favorites.fetchFavorites(!more).then(() => {
              if (valid()) syncFavorites()
            })
          )
        syncFavorites()
      }
      if (page.value === 'schedule' || (page.value === 'home' && !more))
        jobs.push(
          track('events', async () => {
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
              if (!valid()) return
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
            events.value = [...collected.values()]
          })
        )
      if (page.value === 'community' || (page.value === 'home' && !more))
        jobs.push(
          track('discussions', async () => {
            const response = await discussionService.list(
              {
                limit: 20,
                ...(page.value === 'community' && more && cursor ? { cursor } : {}),
              },
              config
            )
            if (!valid()) return
            const paginated = page.value === 'community'
            const next = paginated ? readFeedCursor(response, feedCursors) : null
            // A fresh load cleared the list before the request. Any rows now present were just published.
            const merged = mergeById(
              discussions.value,
              response.items.map(discussionModel),
              publicIdKey
            )
            discussions.value =
              !more && discussions.value.length ? merged.sort(pinnedFirst) : merged
            if (paginated) applyFeedCursor(next)
            if (!more) locallyPublishedDiscussions.clear()
          })
        )
      await Promise.allSettled(jobs)
    } catch {
      if (valid()) error.value = '暂时无法加载，请重试'
    } finally {
      if (request === generation) {
        activeLoads--
        if (liveFavorites.value) syncFavorites()
        else loading.value = activeLoads > 0
      }
    }
  }
  watch(
    [
      page,
      () => (['home', 'explore'].includes(page.value) ? query.value : ''),
      () => (page.value === 'home' || page.value === 'schedule' ? month.value : ''),
      fixture,
      () => (liveFavorites.value ? auth.user?.id : undefined),
      favoriteSession,
    ],
    () => {
      void load()
    },
    { immediate: true }
  )
  watch(
    [
      favoritePosts,
      liveFavorites,
      () => auth.isAuthenticated,
      () => favorites.hasMore,
      () => favorites.isLoading,
      () => favorites.error,
    ],
    syncFavorites,
    { deep: true }
  )
  onScopeDispose(() => {
    generation++
    controller.abort()
  })
  return {
    posts,
    events,
    discussions,
    addDiscussion,
    resourceStates,
    loading,
    error,
    hasMore,
    load,
    retryHome,
    fixture,
    month,
  }
}
