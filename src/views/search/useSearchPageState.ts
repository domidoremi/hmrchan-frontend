import { computed, onActivated, onDeactivated, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import {
  DEFAULT_PUBLIC_VISIBILITY_SCOPE,
  readPublicVisibilityHeaders,
} from '@/api/publicVisibility'
import { ApiError, type RequestConfig } from '@/api/client'
import { searchService } from '@/api/searchService'
import type { AuthorListItem } from '@/api/authorService'
import { postService, type PostListItem } from '@/api/postService'
import { historyService, type HistoryStats, type SearchHistoryItem } from '@/api/historyService'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import { backOrReplace } from '@/router/backEntry'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
} from '@/services/authSessionScope'
import { useAuthStore, useToastStore } from '@/stores'
import { formatRelativeTime } from '@/utils/date'
import { readFeedCursor } from '@/utils/feedPagination'
import { mergeById } from '@/utils/mergeById'
import { publicIdKey } from '@/types/publicId'
import { readQueryText } from '@/utils/queryBuilder'
import { searchTarget, type SearchTabId } from '@/utils/searchTarget'
import { storePostNavigationContext } from '@/utils/postNavigation'
import { cachePostThumbnailPreview } from '@/utils/thumbnailPresentation'

import {
  assertSearchInsights,
  buildSearchHistoryFilters,
  buildSearchRecordKey,
  buildTopSearchQueries,
  computeMayHaveMoreResults,
  getAuthorMemo,
  getPostMemo,
  historyTerms,
  isAbortError,
} from './searchPageModel'
import { useSearchTab } from './useSearchTab'

export function useSearchPageState() {
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const authStore = useAuthStore()
  const toastStore = useToastStore()
  const { isAuthenticated } = storeToRefs(authStore)

  const routeQuery = computed(() => readQueryText(route.query['q']))
  const query = ref(routeQuery.value)
  // An empty search shows discovery. Other routes can also have a q parameter while this page is cached.
  const isActive = ref(true)
  const activeQuery = computed(() =>
    isActive.value && route.name === 'search' ? routeQuery.value : null
  )
  const { active: activeTab, requested, selection } = useSearchTab(activeQuery)
  let hadLinkedTab = Boolean(requested.value)
  const navigate = useNavigationFeedback(
    () => t('common.search'),
    [activeQuery, activeTab, () => authStore.user?.id]
  )

  const results = ref<PostListItem[]>([])
  const discoverPosts = ref<PostListItem[]>([])
  const authors = ref<AuthorListItem[]>([])
  const searchHistory = ref<SearchHistoryItem[]>([])
  const accountHistoryTerms = computed(() => {
    // Only a confirmed guest may read or update this browser's local search history.
    if (!isAuthenticated.value) return authStore.isInitialized ? undefined : []
    return historyTerms(searchHistory.value)
  })
  const searchStats = ref<HistoryStats | null>(null)
  const total = ref(0)
  const authorTotal = ref(0)
  const nextCursor = ref<string | null>(null)
  const seenCursors = new Set<string>()
  const seenAuthorCursors = new Set<string>()
  const authorNextCursor = ref<string | null>(null)
  const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50, mobileCap: 20 })
  const discoverPageSize = computed(() => Math.min(12, Math.max(6, pageSize.value)))
  const authorPageSize = computed(() => Math.min(pageSize.value, 20))

  const isLoading = ref(false)
  const isLoadingMore = ref(false)
  const isLoadingAuthors = ref(false)
  const isLoadingMoreAuthors = ref(false)
  const isDiscoverLoading = ref(false)
  const isHistoryMutating = ref(false)
  const postsFailure = ref<ReturnType<typeof readSearchContext> | null>(null)
  const error = computed(() =>
    !isLoading.value && matchesSearchContext(postsFailure.value, pageSize.value)
      ? t('common.error')
      : null
  )
  const authorsFailure = ref<ReturnType<typeof readSearchContext> | null>(null)
  const authorError = computed(() =>
    !isLoadingAuthors.value && matchesSearchContext(authorsFailure.value, authorPageSize.value)
      ? t('common.error')
      : null
  )
  const paginationFailed = ref(false)
  const authorsPaginationFailed = ref(false)
  const discoverFailed = ref(false)
  const discoverError = computed(() => (discoverFailed.value ? t('common.error') : null))
  const searchVisibility = ref({ ...DEFAULT_PUBLIC_VISIBILITY_SCOPE })
  let settledDiscoverLimit: number | null = null
  let discoverRequestToken = 0
  let postsRequestToken = 0
  let authorRequestToken = 0
  let historyMutationController: AbortController | null = null
  let discoverController: AbortController | null = null
  let postsSearchController: AbortController | null = null
  let postsLoadMoreController: AbortController | null = null
  let authorsSearchController: AbortController | null = null
  let authorsLoadMoreController: AbortController | null = null
  let queryHistory: { tab: SearchTabId; recordedKey: string } | null = {
    tab: activeTab.value,
    recordedKey: '',
  }
  let settledPostsContext: ReturnType<typeof readSearchContext> | null = null
  let settledAuthorContext: ReturnType<typeof readSearchContext> | null = null
  let lastSearchQuery = query.value
  let pendingPostsContext: ReturnType<typeof readSearchContext> | null = null
  let pendingAuthorContext: ReturnType<typeof readSearchContext> | null = null
  const historyRecordControllers = new Set<AbortController>()
  let disposed = false
  const historySessionEpoch = ref(captureAuthSessionSnapshot().epoch)
  const authScopeRevision = ref(0)

  const hasMore = computed(() => nextCursor.value !== null || paginationFailed.value)
  const hasMoreAuthors = computed(
    () => authorNextCursor.value !== null || authorsPaginationFailed.value
  )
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

  function matchesLoadedQuery(context: ReturnType<typeof readSearchContext> | null) {
    return (
      context !== null && context.query === query.value && context.accountId === authStore.user?.id
    )
  }

  function canRetainAfterResize(
    context: ReturnType<typeof readSearchContext> | null,
    limit: number,
    error: unknown
  ) {
    return (
      matchesLoadedQuery(context) &&
      context?.limit !== limit &&
      error instanceof ApiError &&
      (error.status === 0 || error.status === 408 || (error.status >= 500 && error.status < 600))
    )
  }

  function resumeQuerySearch() {
    if (matchesSearchContext(settledPostsContext, pageSize.value)) {
      if (isLoading.value && !matchesSearchContext(pendingPostsContext, pageSize.value)) {
        postsRequestToken += 1
        abortPostsSearchRequest()
        isLoading.value = false
      }
    } else if (!(isLoading.value && matchesSearchContext(pendingPostsContext, pageSize.value))) {
      if (!matchesLoadedQuery(settledPostsContext)) {
        settledPostsContext = null
        postsFailure.value = null
        paginationFailed.value = false
        results.value = []
        total.value = 0
        nextCursor.value = null
        seenCursors.clear()
        searchVisibility.value = { ...DEFAULT_PUBLIC_VISIBILITY_SCOPE }
      }
      void search()
    }
    if (matchesSearchContext(settledAuthorContext, authorPageSize.value)) {
      if (
        isLoadingAuthors.value &&
        !matchesSearchContext(pendingAuthorContext, authorPageSize.value)
      ) {
        authorRequestToken += 1
        abortAuthorsSearchRequest()
        isLoadingAuthors.value = false
      }
    } else if (!(
      isLoadingAuthors.value && matchesSearchContext(pendingAuthorContext, authorPageSize.value)
    )) {
      if (!matchesLoadedQuery(settledAuthorContext)) {
        settledAuthorContext = null
        authorsFailure.value = null
        authorsPaginationFailed.value = false
        authors.value = []
        authorTotal.value = 0
        authorNextCursor.value = null
        seenAuthorCursors.clear()
      }
      void searchAuthors()
    }
  }

  async function fetchDiscoverPosts(signal?: AbortSignal) {
    const limit = discoverPageSize.value
    settledDiscoverLimit = null
    const requestToken = ++discoverRequestToken

    abortDiscoverRequest()
    const controller = new AbortController()
    discoverController = controller
    const abortFromCaller = () => controller.abort(signal?.reason)
    if (signal?.aborted) abortFromCaller()
    else signal?.addEventListener('abort', abortFromCaller, { once: true })
    const requestSignal = controller.signal
    isDiscoverLoading.value = true
    discoverFailed.value = false

    try {
      const res = await postService.listPosts(
        {
          limit: discoverPageSize.value,
        },
        { signal: requestSignal, skipErrorToast: true }
      )
      if (requestSignal?.aborted || requestToken !== discoverRequestToken) return
      discoverPosts.value = mergeById([], res.items, publicIdKey)
      settledDiscoverLimit = limit
    } catch (err) {
      if (requestSignal?.aborted || isAbortError(err) || requestToken !== discoverRequestToken) {
        return
      }
      discoverFailed.value = true
      settledDiscoverLimit = limit
      if (err instanceof ApiError && [401, 403].includes(err.status)) {
        discoverPosts.value = []
      }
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
    const context = readSearchContext(pageSize.value)
    if (!context.query) return
    const recoveringCursor =
      paginationFailed.value && matchesSearchContext(settledPostsContext, context.limit)
    pendingPostsContext = context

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
          skipErrorToast: true,
          onResponseHeaders: (headers) => {
            visibility = readPublicVisibilityHeaders(headers)
          },
        }
      )
      if (requestSignal?.aborted || requestToken !== postsRequestToken) return
      seenCursors.clear()
      const next =
        res.has_more && typeof res.next_cursor === 'string' && res.next_cursor.trim()
          ? res.next_cursor
          : null
      paginationFailed.value = Boolean(res.has_more && !next)
      searchVisibility.value = visibility
      results.value = mergeById([], res.items, publicIdKey)
      total.value = results.value.length
      nextCursor.value = next
      if (next) seenCursors.add(next)
      settledPostsContext = context
      postsFailure.value = null
      recordSearchHistory('posts', total.value)
    } catch (err) {
      if (requestSignal?.aborted || isAbortError(err) || requestToken !== postsRequestToken) return
      postsFailure.value = context
      if (recoveringCursor) {
        paginationFailed.value = true
        return
      }
      if (canRetainAfterResize(settledPostsContext, context.limit, err)) return
      nextCursor.value = null
      seenCursors.clear()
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
    if (isLoading.value || isLoadingMore.value || !hasMore.value || paginationFailed.value) return

    abortPostsLoadMoreRequest()
    const controller = new AbortController()
    postsLoadMoreController = controller
    const requestToken = postsRequestToken
    isLoadingMore.value = true
    paginationFailed.value = false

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
          skipErrorToast: true,
          onResponseHeaders: (headers) => {
            visibility = readPublicVisibilityHeaders(headers)
          },
        }
      )
      if (controller.signal.aborted || requestToken !== postsRequestToken) return
      const next = readFeedCursor(res, seenCursors)
      if (res.has_more && !next) {
        paginationFailed.value = true
        return
      }
      searchVisibility.value = visibility
      results.value = mergeById(results.value, res.items, publicIdKey)
      total.value = results.value.length
      nextCursor.value = next
      if (next) seenCursors.add(next)
      else seenCursors.clear()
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
    if (paginationFailed.value && nextCursor.value === null) return search()
    paginationFailed.value = false
    return loadMore()
  }

  async function searchAuthors(signal?: AbortSignal) {
    const context = readSearchContext(authorPageSize.value)
    if (!context.query) return
    const recoveringCursor =
      authorsPaginationFailed.value && matchesSearchContext(settledAuthorContext, context.limit)
    pendingAuthorContext = context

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

    try {
      const res = await searchService.searchAuthors(
        {
          q: context.query,
          limit: context.limit,
          cursor: null,
        },
        { ...(requestSignal ? { signal: requestSignal } : undefined), skipErrorToast: true }
      )
      if (requestSignal?.aborted || requestToken !== authorRequestToken) return
      seenAuthorCursors.clear()
      const next =
        res.has_more && typeof res.next_cursor === 'string' && res.next_cursor.trim()
          ? res.next_cursor
          : null
      authorsPaginationFailed.value = Boolean(res.has_more && !next)
      authors.value = mergeById([], res.items, publicIdKey)
      authorTotal.value = authors.value.length
      authorNextCursor.value = next
      if (next) seenAuthorCursors.add(next)
      settledAuthorContext = context
      authorsFailure.value = null
      recordSearchHistory('authors', authorTotal.value)
    } catch (err) {
      if (requestSignal?.aborted || isAbortError(err) || requestToken !== authorRequestToken) return
      authorsFailure.value = context
      if (recoveringCursor) {
        authorsPaginationFailed.value = true
        return
      }
      if (canRetainAfterResize(settledAuthorContext, context.limit, err)) return
      seenAuthorCursors.clear()
      authors.value = []
      authorTotal.value = 0
      settledAuthorContext = context
      authorNextCursor.value = null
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
        { signal: controller.signal, skipErrorToast: true }
      )
      if (controller.signal.aborted || requestToken !== authorRequestToken) return

      const next = readFeedCursor(res, seenAuthorCursors)
      if (res.has_more && !next) {
        authorsPaginationFailed.value = true
        return
      }
      authors.value = mergeById(authors.value, res.items, publicIdKey)
      authorTotal.value = authors.value.length
      authorNextCursor.value = next
      if (next) seenAuthorCursors.add(next)
      else seenAuthorCursors.clear()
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
    if (authorsPaginationFailed.value && authorNextCursor.value === null) return searchAuthors()
    authorsPaginationFailed.value = false
    return loadMoreAuthors()
  }

  function goToPost(postId: string, thumbnailSrc: string | null) {
    const contextPosts = results.value.length > 0 ? results.value : discoverPosts.value
    const state = storePostNavigationContext(contextPosts, postId, 'search')
    cachePostThumbnailPreview(postId, thumbnailSrc)
    const path = `/post/${postId}`
    return navigate(state ? { path, state } : path)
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

  function runSearch(queryText: string, tab?: SearchTabId) {
    return navigate(searchTarget(queryText, tab))
  }

  function recordSearchHistory(tab: SearchTabId, resultCount: number) {
    const record = queryHistory
    if (!isAuthenticated.value || !record || tab !== record.tab) return

    const normalizedQuery = buildSearchRecordKey(query.value)
    if (!normalizedQuery || normalizedQuery === record.recordedKey) {
      return
    }

    record.recordedKey = normalizedQuery
    const session = captureAuthSessionSnapshot()
    const controller = new AbortController()
    historyRecordControllers.add(controller)
    void historyService
      .recordSearch(query.value, tab, resultCount, buildSearchHistoryFilters(tab), {
        signal: controller.signal,
      })
      .then(() => {
        if (
          !disposed &&
          !controller.signal.aborted &&
          isAuthSessionSnapshotCurrent(session) &&
          activeQuery.value === ''
        ) {
          void fetchSearchInsights()
        }
      })
      .catch(() => {
        if (queryHistory === record && isAuthSessionSnapshotCurrent(session)) {
          record.recordedKey = ''
        }
      })
      .finally(() => {
        historyRecordControllers.delete(controller)
      })
  }

  function createInsightRequest<T>(
    load: (config: RequestConfig) => Promise<T>,
    apply: (data: T) => void,
    errorKey: string
  ) {
    const loading = ref(false)
    const failed = ref(false)
    const loadError = computed(() => (failed.value ? t(errorKey) : null))
    let active: AbortController | null = null

    function reset() {
      active?.abort()
      active = null
      loading.value = false
      failed.value = false
    }

    async function run() {
      if (disposed || !isAuthenticated.value || activeQuery.value !== '') return

      reset()
      const controller = new AbortController()
      active = controller
      const session = captureAuthSessionSnapshot()
      const isCurrent = () =>
        active === controller &&
        !disposed &&
        isAuthenticated.value &&
        activeQuery.value === '' &&
        isAuthSessionSnapshotCurrent(session)
      loading.value = true
      try {
        const data = await load({ signal: controller.signal, skipErrorToast: true })
        if (isCurrent()) apply(data)
      } catch {
        if (isCurrent()) failed.value = true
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
      assertSearchInsights(data.items, null)
      searchHistory.value = data.items
    },
    'search.historyLoadFailed'
  )
  const statsRequest = createInsightRequest(
    (config) => historyService.getStats(config),
    (data) => {
      assertSearchInsights([], data)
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
  }

  function fetchSearchInsights() {
    // A slow stats request must not hold the history mutation lock.
    void statsRequest.run()
    return historyRequest.run()
  }

  function beginHistoryMutation() {
    if (disposed || !isAuthenticated.value || activeQuery.value !== '' || isHistoryMutating.value)
      return null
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
        activeQuery.value === '' &&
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

  watch(
    [activeQuery, requested, pageSize],
    ([nextQuery, tab, size], [previousQuery, oldTab, previousSize]) => {
      if (nextQuery !== null && (nextQuery !== previousQuery || tab !== oldTab)) {
        // Explicit links belong to the history entry, not to the next untyped search.
        if (tab || hadLinkedTab) activeTab.value = tab ?? 'posts'
        hadLinkedTab = Boolean(tab)
      }
      if (nextQuery === previousQuery) {
        if (size !== previousSize) refreshForPageSize()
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
      query.value = nextQuery

      if (nextQuery) {
        discoverRequestToken += 1
        abortDiscoverRequest()
        resetHistoryState()
        isDiscoverLoading.value = false
        discoverFailed.value = false
        resumeQuerySearch()
      } else {
        postsRequestToken += 1
        authorRequestToken += 1
        settledPostsContext = null
        settledAuthorContext = null
        clearResults()
        abortPostsSearchRequest()
        abortPostsLoadMoreRequest()
        abortAuthorsSearchRequest()
        abortAuthorsLoadMoreRequest()
        isLoadingMoreAuthors.value = false
        isLoading.value = false
        isLoadingMore.value = false
        isLoadingAuthors.value = false
        activeTab.value = 'posts'
        if (settledDiscoverLimit !== discoverPageSize.value) void fetchDiscoverPosts()
        void fetchSearchInsights()
      }
    }
  )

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

  function refreshForPageSize() {
    if (activeQuery.value === null) return
    if (query.value) {
      resumeQuerySearch()
      return
    }

    if (settledDiscoverLimit !== discoverPageSize.value) void fetchDiscoverPosts()
    void fetchSearchInsights()
  }

  function clearResults() {
    results.value = []
    authors.value = []
    total.value = 0
    authorTotal.value = 0
    nextCursor.value = null
    authorNextCursor.value = null
    paginationFailed.value = false
    authorsPaginationFailed.value = false
    postsFailure.value = null
    authorsFailure.value = null
    seenCursors.clear()
    seenAuthorCursors.clear()
    searchVisibility.value = { ...DEFAULT_PUBLIC_VISIBILITY_SCOPE }
  }

  const stopSessionObservation = subscribeAuthSessionScope((session) => {
    for (const controller of historyRecordControllers) controller.abort()
    historyRecordControllers.clear()
    clearResults()
    queryHistory = null
    settledDiscoverLimit = null
    resetHistoryState()
    historySessionEpoch.value = session.epoch
  })

  watch(
    [() => authStore.user?.id, isAuthenticated],
    () => {
      // Invalidate synchronously, even when logout/login finishes within one render tick.
      for (const controller of historyRecordControllers) controller.abort()
      historyRecordControllers.clear()
      clearResults()
      queryHistory = null
      settledDiscoverLimit = null
      cancelPageRequests()
      discoverPosts.value = []
      discoverFailed.value = false
      settledPostsContext = null
      settledAuthorContext = null
      authScopeRevision.value += 1
    },
    { flush: 'sync' }
  )

  watch([authScopeRevision, historySessionEpoch], () => {
    queryHistory = null
    settledPostsContext = null
    settledAuthorContext = null
    cancelPageRequests()
    discoverPosts.value = []
    discoverFailed.value = false
    if (activeQuery.value) {
      resumeQuerySearch()
    } else if (activeQuery.value === '') {
      void fetchDiscoverPosts()
      if (isAuthenticated.value) void fetchSearchInsights()
    }
  })

  onMounted(() => {
    if (activeQuery.value) {
      resumeQuerySearch()
    } else if (activeQuery.value === '') {
      void fetchDiscoverPosts()
      if (isAuthenticated.value) void fetchSearchInsights()
    }
  })

  function cancelPageRequests() {
    postsRequestToken += 1
    authorRequestToken += 1
    discoverRequestToken += 1
    abortPostsSearchRequest()
    abortPostsLoadMoreRequest()
    abortAuthorsSearchRequest()
    abortAuthorsLoadMoreRequest()
    abortDiscoverRequest()
    resetHistoryState()
    isLoading.value = false
    isLoadingMore.value = false
    isLoadingAuthors.value = false
    isLoadingMoreAuthors.value = false
    isDiscoverLoading.value = false
  }

  onActivated(() => {
    isActive.value = true
  })
  onDeactivated(() => {
    isActive.value = false
    cancelPageRequests()
  })

  onBeforeUnmount(() => {
    disposed = true
    for (const controller of historyRecordControllers) controller.abort()
    historyRecordControllers.clear()
    queryHistory = null
    stopSessionObservation()
    cancelPageRequests()
    nextCursor.value = null
    authorNextCursor.value = null
  })

  return {
    query,
    activeTab: selection,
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
    loadMoreError: computed(() => (paginationFailed.value ? t('common.error') : null)),
    authorLoadMoreError: computed(() => (authorsPaginationFailed.value ? t('common.error') : null)),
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
    resetSearch: () => navigate({ name: 'search' }),
    fetchSearchInsights,
    fetchSearchHistory: historyRequest.run,
    fetchSearchStats: statsRequest.run,
    deleteSearchHistoryItem,
    clearSearchHistory,
    getPostMemo,
    getAuthorMemo,
  }
}
