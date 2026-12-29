import { computed, onBeforeUnmount, onMounted, onWatcherCleanup, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import {
  DEFAULT_PUBLIC_VISIBILITY_SCOPE,
  readPublicVisibilityHeaders,
} from '@/api/publicVisibility'
import type { RequestConfig } from '@/api/client'
import { searchService } from '@/api/searchService'
import type { AuthorListItem } from '@/api/authorService'
import { postService, type PostListItem } from '@/api/postService'
import { historyService, type HistoryStats, type SearchHistoryItem } from '@/api/historyService'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import { backOrReplace } from '@/router/backEntry'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
} from '@/services/authSessionScope'
import { useAuthStore, useToastStore } from '@/stores'
import { formatRelativeTime } from '@/utils/date'
import { storePostNavigationContext } from '@/utils/postNavigation'
import { cachePostThumbnailPreview } from '@/utils/thumbnailPresentation'

import {
  buildSearchHistoryFilters,
  buildSearchRecordKey,
  buildTopSearchQueries,
  computeMayHaveMoreResults,
  getAuthorMemo,
  getPostMemo,
  isAbortError,
  type SearchTabId,
} from './searchPageModel'

export function useSearchPageState() {
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const authStore = useAuthStore()
  const toastStore = useToastStore()
  const { isAuthenticated } = storeToRefs(authStore)

  const query = computed(() => (typeof route.query['q'] === 'string' ? route.query['q'] : ''))
  const activeTab = ref<SearchTabId>('posts')

  const results = ref<PostListItem[]>([])
  const discoverPosts = ref<PostListItem[]>([])
  const authors = ref<AuthorListItem[]>([])
  const searchHistory = ref<SearchHistoryItem[]>([])
  const accountHistoryTerms = computed(() => {
    // Only a confirmed guest may read or update this browser's local search history.
    if (!isAuthenticated.value) return authStore.isInitialized ? undefined : []
    return [...new Set(searchHistory.value.map((item) => item.query))]
  })
  const searchStats = ref<HistoryStats | null>(null)
  const total = ref(0)
  const authorTotal = ref(0)
  const nextCursor = ref<string | null>(null)
  const authorNextCursor = ref<string | null>(null)
  const hasMoreState = ref(false)
  const hasMoreAuthorsState = ref(false)
  const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50, mobileCap: 20 })
  const discoverPageSize = computed(() => Math.min(12, Math.max(6, pageSize.value)))
  const authorPageSize = computed(() => Math.min(pageSize.value, 20))

  const isLoading = ref(false)
  const isLoadingMore = ref(false)
  const isLoadingAuthors = ref(false)
  const isLoadingMoreAuthors = ref(false)
  const isDiscoverLoading = ref(false)
  const isHistoryMutating = ref(false)
  const error = ref<string | null>(null)
  const authorError = ref<string | null>(null)
  const paginationFailed = ref(false)
  const authorsPaginationFailed = ref(false)
  const discoverError = ref<string | null>(null)
  const searchVisibility = ref({ ...DEFAULT_PUBLIC_VISIBILITY_SCOPE })
  let discoverRequestToken = 0
  let postsRequestToken = 0
  let authorRequestToken = 0
  let historyMutationController: AbortController | null = null
  let discoverController: AbortController | null = null
  let postsSearchController: AbortController | null = null
  let postsLoadMoreController: AbortController | null = null
  let authorsSearchController: AbortController | null = null
  let authorsLoadMoreController: AbortController | null = null
  let lastRecordedSearchKey = ''
  let disposed = false
  const historySessionEpoch = ref(captureAuthSessionSnapshot().epoch)

  const hasMore = computed(() => hasMoreState.value)
  const hasMoreAuthors = computed(() => hasMoreAuthorsState.value)
  const loadMoreTotal = computed(() =>
    hasMore.value ? results.value.length + Math.max(pageSize.value, 1) : results.value.length
  )
  const topSearchQueries = computed(() =>
    buildTopSearchQueries(searchStats.value, searchHistory.value)
  )

  const mayHaveMoreResults = computed(() =>
    computeMayHaveMoreResults({
      isAuthenticated: isAuthenticated.value,
      resultsLength: results.value.length,
      hasMore: hasMore.value,
      searchVisibility: searchVisibility.value,
    })
  )

  function goBack() {
    backOrReplace(router, '/')
  }

  function abortDiscoverRequest() {
    discoverController?.abort()
    discoverController = null
  }

  function abortPostsSearchRequest() {
    postsSearchController?.abort()
    postsSearchController = null
  }

  function abortPostsLoadMoreRequest() {
    postsLoadMoreController?.abort()
    postsLoadMoreController = null
  }

  function abortAuthorsSearchRequest() {
    authorsSearchController?.abort()
    authorsSearchController = null
  }

  function abortAuthorsLoadMoreRequest() {
    authorsLoadMoreController?.abort()
    authorsLoadMoreController = null
  }

  async function fetchDiscoverPosts(signal?: AbortSignal) {
    const requestToken = ++discoverRequestToken

    abortDiscoverRequest()
    const controller = new AbortController()
    discoverController = controller
    const abortFromCaller = () => controller.abort(signal?.reason)
    if (signal?.aborted) abortFromCaller()
    else signal?.addEventListener('abort', abortFromCaller, { once: true })
    const requestSignal = controller.signal
    isDiscoverLoading.value = true
    discoverError.value = null

    try {
      const res = await postService.listPosts(
        {
          limit: discoverPageSize.value,
        },
        requestSignal ? { signal: requestSignal } : undefined
      )
      if (requestSignal?.aborted || requestToken !== discoverRequestToken) return
      discoverPosts.value = res.items
    } catch (err) {
      if (requestSignal?.aborted || isAbortError(err) || requestToken !== discoverRequestToken) {
        return
      }
      discoverError.value = t('common.error')
      discoverPosts.value = []
    } finally {
      signal?.removeEventListener('abort', abortFromCaller)
      if (requestToken === discoverRequestToken) {
        isDiscoverLoading.value = false
        if (controller && discoverController === controller) {
          discoverController = null
        }
      }
    }
  }

  async function search(signal?: AbortSignal) {
    if (!query.value) return

    abortPostsSearchRequest()
    abortPostsLoadMoreRequest()
    const controller = signal ? null : new AbortController()
    if (controller) {
      postsSearchController = controller
    }
    const requestSignal = signal ?? controller?.signal
    const requestToken = ++postsRequestToken
    isLoading.value = true
    isLoadingMore.value = false
    error.value = null
    paginationFailed.value = false
    nextCursor.value = null
    hasMoreState.value = false

    try {
      const res = await searchService.searchPosts(
        {
          q: query.value,
          limit: pageSize.value,
          cursor: null,
        },
        {
          ...(requestSignal ? { signal: requestSignal } : undefined),
          onResponseHeaders: (headers) => {
            searchVisibility.value = readPublicVisibilityHeaders(headers)
          },
        }
      )
      if (requestSignal?.aborted || requestToken !== postsRequestToken) return
      results.value = res.items
      total.value = res.items.length
      nextCursor.value = res.next_cursor ?? null
      hasMoreState.value = Boolean(res.has_more && res.next_cursor)
      recordSearchHistory(res.items.length)
    } catch (err) {
      if (requestSignal?.aborted || isAbortError(err) || requestToken !== postsRequestToken) return
      error.value = t('common.error')
      results.value = []
      total.value = 0
      nextCursor.value = null
      hasMoreState.value = false
    } finally {
      if (requestToken === postsRequestToken) {
        isLoading.value = false
        if (controller && postsSearchController === controller) {
          postsSearchController = null
        }
      }
    }
  }

  async function loadMore() {
    if (isLoadingMore.value || !hasMore.value || paginationFailed.value) return

    abortPostsLoadMoreRequest()
    const controller = new AbortController()
    postsLoadMoreController = controller
    const requestToken = postsRequestToken
    isLoadingMore.value = true

    try {
      const res = await searchService.searchPosts(
        {
          q: query.value,
          cursor: nextCursor.value,
          limit: pageSize.value,
        },
        {
          signal: controller.signal,
          onResponseHeaders: (headers) => {
            searchVisibility.value = readPublicVisibilityHeaders(headers)
          },
        }
      )
      if (controller.signal.aborted || requestToken !== postsRequestToken) return
      const seen = new Set(results.value.map((post) => post.id))
      const merged = results.value.slice()

      for (const post of res.items) {
        if (seen.has(post.id)) continue
        seen.add(post.id)
        merged.push(post)
      }

      results.value = merged
      total.value = merged.length
      nextCursor.value = res.next_cursor ?? null
      hasMoreState.value = Boolean(res.has_more && res.next_cursor)
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err) || requestToken !== postsRequestToken) {
        return
      }
      paginationFailed.value = true
    } finally {
      if (requestToken === postsRequestToken) {
        isLoadingMore.value = false
      }
      if (postsLoadMoreController === controller) {
        postsLoadMoreController = null
      }
    }
  }

  function loadMoreManually() {
    paginationFailed.value = false
    return loadMore()
  }

  async function searchAuthors(signal?: AbortSignal) {
    if (!query.value) return

    abortAuthorsSearchRequest()
    abortAuthorsLoadMoreRequest()
    const controller = signal ? null : new AbortController()
    if (controller) {
      authorsSearchController = controller
    }
    const requestSignal = signal ?? controller?.signal
    const requestToken = ++authorRequestToken
    isLoadingAuthors.value = true
    isLoadingMoreAuthors.value = false
    authorError.value = null
    authorsPaginationFailed.value = false
    authorNextCursor.value = null
    hasMoreAuthorsState.value = false

    try {
      const res = await searchService.searchAuthors(
        {
          q: query.value,
          limit: authorPageSize.value,
          cursor: null,
        },
        requestSignal ? { signal: requestSignal } : undefined
      )
      if (requestSignal?.aborted || requestToken !== authorRequestToken) return
      authors.value = res.items
      authorTotal.value = res.items.length
      authorNextCursor.value = res.next_cursor ?? null
      hasMoreAuthorsState.value = Boolean(res.has_more && authorNextCursor.value)
    } catch (err) {
      if (requestSignal?.aborted || isAbortError(err) || requestToken !== authorRequestToken) return
      authorError.value = t('common.error')
      authors.value = []
      authorTotal.value = 0
      authorNextCursor.value = null
      hasMoreAuthorsState.value = false
    } finally {
      if (requestToken === authorRequestToken) {
        isLoadingAuthors.value = false
        if (controller && authorsSearchController === controller) {
          authorsSearchController = null
        }
      }
    }
  }

  async function loadMoreAuthors() {
    if (
      isLoadingAuthors.value ||
      isLoadingMoreAuthors.value ||
      !hasMoreAuthors.value ||
      authorsPaginationFailed.value
    ) {
      return
    }

    abortAuthorsLoadMoreRequest()
    const controller = new AbortController()
    authorsLoadMoreController = controller
    const requestToken = authorRequestToken
    isLoadingMoreAuthors.value = true

    try {
      const res = await searchService.searchAuthors(
        {
          q: query.value,
          cursor: authorNextCursor.value,
          limit: authorPageSize.value,
        },
        { signal: controller.signal }
      )
      if (controller.signal.aborted || requestToken !== authorRequestToken) return

      const seen = new Set(authors.value.map((author) => author.id))
      const merged = authors.value.slice()
      for (const author of res.items) {
        if (seen.has(author.id)) continue
        seen.add(author.id)
        merged.push(author)
      }

      authors.value = merged
      authorTotal.value = merged.length
      authorNextCursor.value = res.next_cursor ?? null
      hasMoreAuthorsState.value = Boolean(res.has_more && authorNextCursor.value)
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err) || requestToken !== authorRequestToken) {
        return
      }
      authorsPaginationFailed.value = true
    } finally {
      if (requestToken === authorRequestToken) {
        isLoadingMoreAuthors.value = false
      }
      if (authorsLoadMoreController === controller) {
        authorsLoadMoreController = null
      }
    }
  }

  function loadMoreAuthorsManually() {
    authorsPaginationFailed.value = false
    return loadMoreAuthors()
  }

  function goToPost(postId: string, thumbnailSrc: string | null) {
    const contextPosts = results.value.length > 0 ? results.value : discoverPosts.value
    storePostNavigationContext(contextPosts, postId, 'search')
    cachePostThumbnailPreview(postId, thumbnailSrc)
    router.push(`/post/${postId}`)
  }

  function goToAuthor(authorId: string) {
    router.push({ name: 'author-detail', params: { id: authorId } })
  }

  function goToLogin() {
    router.push({ path: '/login', query: { redirect: route.fullPath } })
  }

  function formatHistoryTime(value: string) {
    return formatRelativeTime(value, t)
  }

  function runSearch(queryText: string) {
    void router.push({ name: 'search', query: { q: queryText } })
  }

  function recordSearchHistory(resultCount: number) {
    if (!isAuthenticated.value) return

    const normalizedQuery = buildSearchRecordKey(query.value)
    if (!normalizedQuery || normalizedQuery === lastRecordedSearchKey) {
      return
    }

    lastRecordedSearchKey = normalizedQuery
    const session = captureAuthSessionSnapshot()
    void historyService
      .recordSearch(
        query.value.trim(),
        activeTab.value,
        resultCount,
        buildSearchHistoryFilters(activeTab.value)
      )
      .catch(() => {
        if (isAuthSessionSnapshotCurrent(session) && lastRecordedSearchKey === normalizedQuery) {
          lastRecordedSearchKey = ''
        }
      })
  }

  function createInsightRequest<T>(
    load: (config: RequestConfig) => Promise<T>,
    apply: (data: T) => void,
    errorKey: string
  ) {
    const loading = ref(false)
    const loadError = ref<string | null>(null)
    let active: AbortController | null = null

    function reset() {
      active?.abort()
      active = null
      loading.value = false
      loadError.value = null
    }

    async function run() {
      if (disposed || !isAuthenticated.value || query.value) return

      reset()
      const controller = new AbortController()
      active = controller
      const session = captureAuthSessionSnapshot()
      const isCurrent = () =>
        active === controller &&
        !disposed &&
        isAuthenticated.value &&
        !query.value &&
        isAuthSessionSnapshotCurrent(session)
      loading.value = true
      try {
        const data = await load({ signal: controller.signal, skipErrorToast: true })
        if (isCurrent()) apply(data)
      } catch {
        if (isCurrent()) loadError.value = t(errorKey)
      } finally {
        if (active === controller) {
          active = null
          loading.value = false
        }
      }
    }

    return { loading, loadError, run, reset }
  }

  const historyRequest = createInsightRequest(
    (config) => historyService.getSearchHistory({ limit: pageSize.value }, config),
    (data) => {
      searchHistory.value = data.items
    },
    'search.historyLoadFailed'
  )
  const statsRequest = createInsightRequest(
    (config) => historyService.getStats(config),
    (data) => {
      searchStats.value = data
    },
    'common.loadingFailed'
  )

  function resetHistoryState() {
    historyRequest.reset()
    statsRequest.reset()
    historyMutationController?.abort()
    historyMutationController = null
    isHistoryMutating.value = false
    searchHistory.value = []
    searchStats.value = null
    lastRecordedSearchKey = ''
  }

  function fetchSearchInsights() {
    // A slow stats request must not hold the history mutation lock.
    void statsRequest.run()
    return historyRequest.run()
  }

  function beginHistoryMutation() {
    if (disposed || !isAuthenticated.value || isHistoryMutating.value) return null
    const controller = new AbortController()
    const session = captureAuthSessionSnapshot()
    historyMutationController = controller
    isHistoryMutating.value = true
    return {
      config: { signal: controller.signal, skipErrorToast: true },
      isCurrent: () =>
        !disposed &&
        !controller.signal.aborted &&
        historyMutationController === controller &&
        isAuthenticated.value &&
        isAuthSessionSnapshotCurrent(session),
      dispose() {
        if (historyMutationController === controller) {
          historyMutationController = null
          isHistoryMutating.value = false
        }
      },
    }
  }

  async function deleteSearchHistoryItem(historyId: string) {
    const mutation = beginHistoryMutation()
    if (!mutation) return

    try {
      await historyService.deleteSearchHistory(historyId, mutation.config)
      if (!mutation.isCurrent()) return
      searchHistory.value = searchHistory.value.filter((item) => item.id !== historyId)
      searchStats.value = null
      await fetchSearchInsights()
    } catch {
      if (mutation.isCurrent()) toastStore.error(t('common.error'))
    } finally {
      mutation.dispose()
    }
  }

  async function clearSearchHistory() {
    const mutation = beginHistoryMutation()
    if (!mutation) return

    try {
      await historyService.clearSearchHistory(mutation.config)
      if (!mutation.isCurrent()) return
      searchHistory.value = []
      searchStats.value = null
      await fetchSearchInsights()
      if (mutation.isCurrent()) toastStore.success(t('search.historyCleared'))
    } catch {
      if (mutation.isCurrent()) toastStore.error(t('common.error'))
    } finally {
      mutation.dispose()
    }
  }

  watch(query, (nextQuery) => {
    lastRecordedSearchKey = ''
    searchVisibility.value = { ...DEFAULT_PUBLIC_VISIBILITY_SCOPE }
    const controller = new AbortController()
    onWatcherCleanup(() => controller.abort())
    abortPostsLoadMoreRequest()
    abortAuthorsLoadMoreRequest()

    if (nextQuery) {
      results.value = []
      authors.value = []
      total.value = 0
      authorTotal.value = 0
      nextCursor.value = null
      authorNextCursor.value = null
      hasMoreState.value = false
      hasMoreAuthorsState.value = false
      paginationFailed.value = false
      authorsPaginationFailed.value = false
      error.value = null
      authorError.value = null
      resetHistoryState()
      discoverRequestToken += 1
      abortDiscoverRequest()
      isDiscoverLoading.value = false
      discoverError.value = null
      void search(controller.signal)
      void searchAuthors(controller.signal)
    } else {
      postsRequestToken += 1
      authorRequestToken += 1
      abortPostsSearchRequest()
      abortAuthorsSearchRequest()
      abortAuthorsLoadMoreRequest()
      isLoading.value = false
      isLoadingMore.value = false
      isLoadingAuthors.value = false
      isLoadingMoreAuthors.value = false
      results.value = []
      authors.value = []
      total.value = 0
      authorTotal.value = 0
      nextCursor.value = null
      authorNextCursor.value = null
      hasMoreState.value = false
      hasMoreAuthorsState.value = false
      paginationFailed.value = false
      authorsPaginationFailed.value = false
      activeTab.value = 'posts'
      void fetchDiscoverPosts(controller.signal)
      void fetchSearchInsights()
    }
  })

  watch(activeTab, (tab) => {
    const controller = new AbortController()
    onWatcherCleanup(() => controller.abort())
    if (tab === 'authors' && authors.value.length === 0 && query.value) {
      void searchAuthors(controller.signal)
    }
  })

  watch(pageSize, () => {
    const controller = new AbortController()
    onWatcherCleanup(() => controller.abort())

    if (query.value) {
      void search(controller.signal)
      if (activeTab.value === 'authors') {
        void searchAuthors(controller.signal)
      }
      return
    }

    void fetchDiscoverPosts(controller.signal)
    void fetchSearchInsights()
  })

  const stopSessionObservation = subscribeAuthSessionScope((session) => {
    resetHistoryState()
    historySessionEpoch.value = session.epoch
  })

  watch([isAuthenticated, historySessionEpoch], ([authenticated]) => {
    resetHistoryState()
    if (authenticated && !query.value) {
      void fetchSearchInsights()
    }
  })

  onMounted(() => {
    if (query.value) {
      void search()
      void searchAuthors()
    } else {
      void fetchDiscoverPosts()
      if (isAuthenticated.value) {
        void fetchSearchInsights()
      }
    }
  })

  onBeforeUnmount(() => {
    disposed = true
    stopSessionObservation()
    resetHistoryState()
    postsRequestToken += 1
    authorRequestToken += 1
    discoverRequestToken += 1
    abortPostsSearchRequest()
    abortPostsLoadMoreRequest()
    abortAuthorsSearchRequest()
    abortAuthorsLoadMoreRequest()
    abortDiscoverRequest()
    isLoading.value = false
    isLoadingMore.value = false
    isLoadingAuthors.value = false
    isLoadingMoreAuthors.value = false
    isDiscoverLoading.value = false
  })

  return {
    query,
    activeTab,
    isAuthenticated,
    results,
    discoverPosts,
    authors,
    searchHistory,
    accountHistoryTerms,
    searchStats,
    total,
    authorTotal,
    isLoading,
    isLoadingMore,
    isLoadingAuthors,
    isLoadingMoreAuthors,
    isDiscoverLoading,
    isHistoryLoading: historyRequest.loading,
    isStatsLoading: statsRequest.loading,
    isHistoryMutating,
    error,
    authorError,
    paginationFailed,
    authorsPaginationFailed,
    discoverError,
    historyError: historyRequest.loadError,
    statsError: statsRequest.loadError,
    hasMore,
    hasMoreAuthors,
    loadMoreTotal,
    topSearchQueries,
    mayHaveMoreResults,
    goBack,
    fetchDiscoverPosts,
    search,
    searchAuthors,
    loadMore,
    loadMoreManually,
    loadMoreAuthors,
    loadMoreAuthorsManually,
    goToPost,
    goToAuthor,
    goToLogin,
    formatHistoryTime,
    runSearch,
    fetchSearchInsights,
    fetchSearchHistory: historyRequest.run,
    fetchSearchStats: statsRequest.run,
    deleteSearchHistoryItem,
    clearSearchHistory,
    getPostMemo,
    getAuthorMemo,
  }
}
