import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import {
  DEFAULT_PUBLIC_VISIBILITY_SCOPE,
  readPublicVisibilityHeaders,
} from '@/api/publicVisibility'
import { searchService } from '@/api/searchService'
import { ApiError } from '@/api/client'
import type { AuthorListItem } from '@/api/authorService'
import { postService, type PostListItem } from '@/api/postService'
import { historyService, type HistoryStats, type SearchHistoryItem } from '@/api/historyService'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import { backOrReplace } from '@/router/backEntry'
import { useAuthStore, useToastStore } from '@/stores'
import { formatRelativeTime } from '@/utils/date'
import { mergeById, readFeedCursor } from '@/utils/feedPagination'
import { storePostNavigationContext } from '@/utils/postNavigation'
import { readQueryText } from '@/utils/queryBuilder'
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

const AUTHOR_PAGE_LIMIT = 20

export function useSearchPageState() {
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const authStore = useAuthStore()
  const toastStore = useToastStore()
  const { isAuthenticated } = storeToRefs(authStore)

  const query = computed(() => readQueryText(route.query['q']))
  // An empty search shows discovery. Other routes can also have a q parameter while this page is cached.
  const activeQuery = computed(() => (route.name === 'search' ? query.value : null))
  const activeTab = ref<SearchTabId>('posts')
  const navigate = useNavigationFeedback(
    () => t('common.search'),
    [activeQuery, activeTab, () => authStore.user?.id]
  )

  const results = ref<PostListItem[]>([])
  const discoverPosts = ref<PostListItem[]>([])
  const authors = ref<AuthorListItem[]>([])
  const searchHistory = ref<SearchHistoryItem[]>([])
  const searchStats = ref<HistoryStats | null>(null)
  const total = ref(0)
  const authorTotal = ref(0)
  const nextCursor = ref<string | null>(null)
  const seenCursors = new Set<string>()
  const nextAuthorCursor = ref<string | null>(null)
  const seenAuthorCursors = new Set<string>()
  const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50, mobileCap: 20 })
  const discoverPageSize = computed(() => Math.min(12, Math.max(6, pageSize.value)))
  const authorPageSize = computed(() => Math.min(pageSize.value, AUTHOR_PAGE_LIMIT))

  const isLoading = ref(false)
  const isLoadingMore = ref(false)
  const isLoadingAuthors = ref(false)
  const isDiscoverLoading = ref(false)
  const isHistoryLoading = ref(false)
  const isStatsLoading = ref(false)
  const historyMutation = shallowRef<AbortController | null>(null)
  const isHistoryMutating = computed(() => historyMutation.value !== null)
  const postsFailed = ref(false)
  const loadMoreFailed = ref(false)
  const authorsFailed = ref(false)
  const authorLoadMoreFailed = ref(false)
  const discoverFailed = ref(false)
  const historyFailed = ref(false)
  const searchVisibility = ref({ ...DEFAULT_PUBLIC_VISIBILITY_SCOPE })
  let discoverRequestToken = 0
  let postsRequestToken = 0
  let authorRequestToken = 0
  let historyRequestToken = 0
  let settledPostsContext: ReturnType<typeof readSearchContext> | null = null
  let settledAuthorContext: ReturnType<typeof readSearchContext> | null = null
  let lastSearchQuery = query.value
  let discoverController: AbortController | null = null
  let postsSearchController: AbortController | null = null
  let postsLoadMoreController: AbortController | null = null
  let authorsSearchController: AbortController | null = null
  let historyController: AbortController | null = null
  let queryHistory: { tab: SearchTabId; recordedKey: string } | null = {
    tab: activeTab.value,
    recordedKey: '',
  }
  let isDisposed = false

  const hasMore = computed(() => nextCursor.value !== null)
  const hasMoreAuthors = computed(() => nextAuthorCursor.value !== null)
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

  function commonError(failed: Ref<boolean>) {
    return computed(() => (failed.value ? t('common.error') : null))
  }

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

  function resetAuthorPagination() {
    nextAuthorCursor.value = null
    seenAuthorCursors.clear()
    authorLoadMoreFailed.value = false
  }

  function readSearchContext(limit: number) {
    return { query: query.value, limit, accountId: authStore.user?.id }
  }

  function matchesSearchContext(
    context: ReturnType<typeof readSearchContext> | null,
    limit: number
  ) {
    return (
      context !== null &&
      context.query === query.value &&
      context.limit === limit &&
      context.accountId === authStore.user?.id
    )
  }

  function resumeQuerySearch() {
    if (!matchesSearchContext(settledPostsContext, pageSize.value)) {
      results.value = []
      total.value = 0
      searchVisibility.value = { ...DEFAULT_PUBLIC_VISIBILITY_SCOPE }
      void search()
    }
    if (!matchesSearchContext(settledAuthorContext, authorPageSize.value)) {
      authors.value = []
      authorTotal.value = 0
      void searchAuthors()
    }
  }

  function abortHistoryRequest() {
    historyController?.abort()
    historyController = null
    isStatsLoading.value = false
  }

  function invalidateHistoryContext() {
    historyRequestToken += 1
    abortHistoryRequest()
    isHistoryLoading.value = false
  }

  async function fetchDiscoverPosts(signal?: AbortSignal) {
    const requestToken = ++discoverRequestToken

    abortDiscoverRequest()
    const controller = signal ? null : new AbortController()
    if (controller) {
      discoverController = controller
    }
    const requestSignal = signal ?? controller?.signal
    isDiscoverLoading.value = true
    discoverFailed.value = false

    try {
      const res = await postService.listPosts(
        {
          limit: discoverPageSize.value,
        },
        { ...(requestSignal ? { signal: requestSignal } : {}), skipErrorToast: true }
      )
      if (requestSignal?.aborted || requestToken !== discoverRequestToken) return
      discoverPosts.value = mergeById([], res.items)
    } catch (err) {
      if (requestSignal?.aborted || isAbortError(err) || requestToken !== discoverRequestToken) {
        return
      }
      discoverFailed.value = true
      if (err instanceof ApiError && [401, 403].includes(err.status)) {
        discoverPosts.value = []
      }
    } finally {
      if (requestToken === discoverRequestToken) {
        isDiscoverLoading.value = false
        if (controller && discoverController === controller) {
          discoverController = null
        }
      }
    }
  }

  async function search(signal?: AbortSignal) {
    const context = readSearchContext(pageSize.value)
    if (!context.query) return

    settledPostsContext = null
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
    postsFailed.value = false
    loadMoreFailed.value = false
    nextCursor.value = null
    seenCursors.clear()

    let visibility = DEFAULT_PUBLIC_VISIBILITY_SCOPE
    try {
      const res = await searchService.searchPosts(
        {
          q: context.query,
          limit: context.limit,
          cursor: null,
        },
        {
          ...(requestSignal ? { signal: requestSignal } : undefined),
          onResponseHeaders: (headers) => {
            visibility = readPublicVisibilityHeaders(headers)
          },
        }
      )
      if (requestSignal?.aborted || requestToken !== postsRequestToken) return
      const next = readFeedCursor(res)
      searchVisibility.value = visibility
      results.value = mergeById([], res.items)
      total.value = results.value.length
      nextCursor.value = next
      if (next) seenCursors.add(next)
      settledPostsContext = context
      recordSearchHistory('posts', total.value)
    } catch (err) {
      if (requestSignal?.aborted || isAbortError(err) || requestToken !== postsRequestToken) return
      postsFailed.value = true
      results.value = []
      total.value = 0
      settledPostsContext = context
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
    if (isLoadingMore.value || !hasMore.value) return

    abortPostsLoadMoreRequest()
    const controller = new AbortController()
    postsLoadMoreController = controller
    const requestToken = postsRequestToken
    isLoadingMore.value = true
    loadMoreFailed.value = false

    let visibility = searchVisibility.value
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
            visibility = readPublicVisibilityHeaders(headers)
          },
        }
      )
      if (controller.signal.aborted || requestToken !== postsRequestToken) return
      const next = readFeedCursor(res, seenCursors)
      searchVisibility.value = visibility
      results.value = mergeById(results.value, res.items)
      total.value = results.value.length
      nextCursor.value = next
      if (next) seenCursors.add(next)
      else seenCursors.clear()
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err) || requestToken !== postsRequestToken) {
        return
      }
      loadMoreFailed.value = true
    } finally {
      if (requestToken === postsRequestToken) {
        isLoadingMore.value = false
      }
      if (postsLoadMoreController === controller) {
        postsLoadMoreController = null
      }
    }
  }

  function searchAuthors(signal?: AbortSignal) {
    return fetchAuthorsPage(null, signal)
  }

  async function loadMoreAuthors() {
    if (isLoadingAuthors.value || !nextAuthorCursor.value) return
    await fetchAuthorsPage(nextAuthorCursor.value)
  }

  async function fetchAuthorsPage(cursor: string | null, signal?: AbortSignal) {
    const context = readSearchContext(authorPageSize.value)
    if (!context.query) return

    if (!cursor) {
      settledAuthorContext = null
      abortAuthorsSearchRequest()
      resetAuthorPagination()
    }
    const controller = signal ? null : new AbortController()
    if (controller) {
      authorsSearchController = controller
    }
    const requestSignal = signal ?? controller?.signal
    const requestToken = ++authorRequestToken
    isLoadingAuthors.value = true
    authorsFailed.value = false
    authorLoadMoreFailed.value = false

    try {
      const res = await searchService.searchAuthors(
        {
          q: context.query,
          limit: context.limit,
          cursor,
        },
        requestSignal ? { signal: requestSignal } : undefined
      )
      if (requestSignal?.aborted || requestToken !== authorRequestToken) return
      const next = readFeedCursor(res, seenAuthorCursors)
      authors.value = mergeById(cursor ? authors.value : [], res.items)
      authorTotal.value = authors.value.length
      nextAuthorCursor.value = next
      if (next) seenAuthorCursors.add(next)
      else seenAuthorCursors.clear()
      settledAuthorContext = context
      if (!cursor) recordSearchHistory('authors', authorTotal.value)
    } catch (err) {
      if (requestSignal?.aborted || isAbortError(err) || requestToken !== authorRequestToken) return
      if (cursor) {
        authorLoadMoreFailed.value = true
        return
      }
      authorsFailed.value = true
      authors.value = []
      authorTotal.value = 0
      settledAuthorContext = context
    } finally {
      if (requestToken === authorRequestToken) {
        isLoadingAuthors.value = false
        if (controller && authorsSearchController === controller) {
          authorsSearchController = null
        }
      }
    }
  }

  function goToPost(postId: string, thumbnailSrc: string | null) {
    const contextPosts = results.value.length > 0 ? results.value : discoverPosts.value
    storePostNavigationContext(contextPosts, postId, 'search')
    cachePostThumbnailPreview(postId, thumbnailSrc)
    return navigate(`/post/${postId}`)
  }

  function goToAuthor(authorId: string) {
    return navigate({ name: 'author-detail', params: { id: authorId } })
  }

  function goToLogin() {
    return navigate({ path: '/login', query: { redirect: route.fullPath } })
  }

  function formatHistoryTime(value: string) {
    return formatRelativeTime(value, t)
  }

  function runSearch(queryText: string) {
    return navigate({ name: 'search', query: { q: queryText } })
  }

  function recordSearchHistory(tab: SearchTabId, resultCount: number) {
    const record = queryHistory
    if (!isAuthenticated.value || !record || tab !== record.tab) return

    const normalizedQuery = buildSearchRecordKey(query.value)
    if (!normalizedQuery || normalizedQuery === record.recordedKey) {
      return
    }

    record.recordedKey = normalizedQuery
    void historyService
      .recordSearch(query.value, tab, resultCount, buildSearchHistoryFilters(tab))
      .catch(() => {
        record.recordedKey = ''
      })
  }

  async function fetchSearchInsights() {
    if (!isAuthenticated.value || activeQuery.value !== '') return

    abortHistoryRequest()
    const controller = new AbortController()
    historyController = controller
    const requestToken = ++historyRequestToken
    isHistoryLoading.value = true
    isStatsLoading.value = true
    historyFailed.value = false
    searchStats.value = null

    try {
      const config = { signal: controller.signal, skipErrorToast: true }
      const statsRequest = historyService.getStats(config).catch(() => null)
      const historyResponse = await historyService.getSearchHistory(
        { limit: pageSize.value },
        config
      )

      if (controller.signal.aborted || requestToken !== historyRequestToken) return
      searchHistory.value = historyResponse.items
      isHistoryLoading.value = false

      const statsResponse = await statsRequest
      if (controller.signal.aborted || requestToken !== historyRequestToken) return
      searchStats.value = statsResponse
    } catch {
      if (controller.signal.aborted || requestToken !== historyRequestToken) return
      controller.abort()
      historyFailed.value = true
    } finally {
      if (requestToken === historyRequestToken) {
        isHistoryLoading.value = false
        isStatsLoading.value = false
        if (historyController === controller) historyController = null
      }
    }
  }

  function abortHistoryMutation() {
    historyMutation.value?.abort()
    historyMutation.value = null
  }

  async function mutateSearchHistory(change: 'clear' | { id: string }) {
    if (isDisposed || !isAuthenticated.value || isHistoryMutating.value) return

    const controller = new AbortController()
    historyMutation.value = controller
    const config = { signal: controller.signal, skipErrorToast: true }
    try {
      if (change === 'clear') await historyService.clearSearchHistory(config)
      else await historyService.deleteSearchHistory(change.id, config)
      if (controller.signal.aborted) return
      if (change === 'clear') {
        searchHistory.value = []
        toastStore.success(t('search.historyCleared'))
      } else {
        searchHistory.value = searchHistory.value.filter((item) => item.id !== change.id)
      }
      void fetchSearchInsights()
    } catch {
      if (!controller.signal.aborted) {
        toastStore.error(t('common.error'))
      }
    } finally {
      if (historyMutation.value === controller) historyMutation.value = null
    }
  }

  function deleteSearchHistoryItem(historyId: string) {
    return mutateSearchHistory({ id: historyId })
  }

  function clearSearchHistory() {
    return mutateSearchHistory('clear')
  }

  watch([activeQuery, pageSize], ([nextQuery], [previousQuery, previousSize]) => {
    if (nextQuery === previousQuery) {
      refreshForPageSize(previousSize)
      return
    }
    if (nextQuery === null) {
      cancelPageRequests()
      return
    }
    if (nextQuery !== lastSearchQuery) {
      queryHistory = { tab: activeTab.value, recordedKey: '' }
    }
    lastSearchQuery = nextQuery

    if (nextQuery) {
      discoverRequestToken += 1
      abortDiscoverRequest()
      invalidateHistoryContext()
      isDiscoverLoading.value = false
      discoverFailed.value = false
      resumeQuerySearch()
    } else {
      searchVisibility.value = { ...DEFAULT_PUBLIC_VISIBILITY_SCOPE }
      postsRequestToken += 1
      authorRequestToken += 1
      settledPostsContext = null
      settledAuthorContext = null
      abortPostsSearchRequest()
      abortPostsLoadMoreRequest()
      abortAuthorsSearchRequest()
      resetAuthorPagination()
      isLoading.value = false
      isLoadingMore.value = false
      isLoadingAuthors.value = false
      results.value = []
      authors.value = []
      total.value = 0
      authorTotal.value = 0
      nextCursor.value = null
      seenCursors.clear()
      activeTab.value = 'posts'
      void fetchDiscoverPosts()
      void fetchSearchInsights()
    }
  })

  watch(activeTab, (tab) => {
    if (
      tab === 'authors' &&
      authors.value.length === 0 &&
      activeQuery.value &&
      !isLoadingAuthors.value &&
      !matchesSearchContext(settledAuthorContext, authorPageSize.value)
    ) {
      void searchAuthors()
    }
  })

  function refreshForPageSize(previousSize: number) {
    if (activeQuery.value === null) return
    if (query.value) {
      void search()
      if (
        activeTab.value === 'authors' ||
        authorPageSize.value !== Math.min(previousSize, AUTHOR_PAGE_LIMIT)
      ) {
        void searchAuthors()
      }
      return
    }

    void fetchDiscoverPosts()
    void fetchSearchInsights()
  }

  watch(
    () => authStore.user?.id,
    (accountId) => {
      queryHistory = null
      settledPostsContext = null
      settledAuthorContext = null
      invalidateHistoryContext()
      abortHistoryMutation()
      searchHistory.value = []
      searchStats.value = null
      historyFailed.value = false
      discoverRequestToken += 1
      abortDiscoverRequest()
      discoverPosts.value = []
      discoverFailed.value = false
      isDiscoverLoading.value = false

      if (activeQuery.value) {
        resumeQuerySearch()
      } else if (activeQuery.value === '') {
        void fetchDiscoverPosts()
        if (accountId) void fetchSearchInsights()
      }
    },
    { flush: 'sync' }
  )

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

  function cancelPageRequests() {
    postsRequestToken += 1
    authorRequestToken += 1
    discoverRequestToken += 1
    abortPostsSearchRequest()
    abortPostsLoadMoreRequest()
    abortAuthorsSearchRequest()
    abortDiscoverRequest()
    invalidateHistoryContext()
    abortHistoryMutation()
    isLoading.value = false
    isLoadingMore.value = false
    isLoadingAuthors.value = false
    isDiscoverLoading.value = false
  }

  onBeforeUnmount(() => {
    isDisposed = true
    queryHistory = null
    cancelPageRequests()
    resetAuthorPagination()
  })

  return {
    query,
    activeTab,
    isAuthenticated,
    results,
    discoverPosts,
    authors,
    searchHistory,
    searchStats,
    total,
    authorTotal,
    isLoading,
    isLoadingMore,
    isLoadingAuthors,
    isDiscoverLoading,
    isHistoryLoading,
    isStatsLoading,
    isHistoryMutating,
    error: commonError(postsFailed),
    loadMoreError: commonError(loadMoreFailed),
    authorError: commonError(authorsFailed),
    authorLoadMoreError: commonError(authorLoadMoreFailed),
    discoverError: commonError(discoverFailed),
    historyError: computed(() => (historyFailed.value ? t('search.historyLoadFailed') : null)),
    hasMore,
    hasMoreAuthors,
    loadMoreTotal,
    topSearchQueries,
    mayHaveMoreResults,
    goBack,
    fetchDiscoverPosts,
    search,
    searchAuthors,
    loadMoreAuthors,
    loadMore,
    goToPost,
    goToAuthor,
    goToLogin,
    formatHistoryTime,
    runSearch,
    fetchSearchInsights,
    deleteSearchHistoryItem,
    clearSearchHistory,
    getPostMemo,
    getAuthorMemo,
  }
}
