import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import {
  DEFAULT_PUBLIC_VISIBILITY_SCOPE,
  readPublicVisibilityHeaders,
} from '@/api/publicVisibility'
import { searchService } from '@/api/searchService'
import { ApiError, type CursorCollectionResponse } from '@/api/client'
import type { AuthorListItem } from '@/api/authorService'
import { postService, type PostListItem } from '@/api/postService'
import { historyService, type HistoryStats, type SearchHistoryItem } from '@/api/historyService'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import {
  captureAuthSessionSnapshot,
  createAuthSessionOperation,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
} from '@/services/authSessionScope'
import { useAuthStore, useToastStore } from '@/stores'
import { publicIdKey } from '@/types/publicId'
import { formatRelativeTime } from '@/utils/date'
import { mergeById } from '@/utils/mergeById'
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
  isAbortError,
  type SearchTabId,
} from './searchPageModel'

function createSearchPagination() {
  const seen = new Set<string>()
  const cursor = ref<string | null>(null)
  const hasMore = ref(false)
  const failed = ref(false)
  let loadedLimit: number | undefined

  function reset(limit?: number) {
    loadedLimit = limit
    seen.clear()
    cursor.value = null
    hasMore.value = false
    failed.value = false
  }

  function advance(page: CursorCollectionResponse<unknown>) {
    if (!page.has_more) {
      reset(loadedLimit)
      return true
    }

    hasMore.value = true
    const next = page.next_cursor
    if (typeof next !== 'string' || !next.trim() || seen.has(next)) {
      failed.value = true
      return false
    }
    seen.add(next)
    cursor.value = next
    return true
  }

  function canKeepAfterResize(limit: number, error: unknown) {
    if (loadedLimit === undefined || loadedLimit === limit || !(error instanceof ApiError))
      return false
    const { status } = error
    return status === 0 || status === 408 || (status >= 500 && status < 600)
  }

  return {
    cursor,
    hasMore: computed(() => hasMore.value),
    failed,
    reset,
    advance,
    canKeepAfterResize,
    matchesLimit: (limit: number) => loadedLimit === limit,
  }
}

export function useSearchPageState() {
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const authStore = useAuthStore()
  const toastStore = useToastStore()
  const { isAuthenticated } = storeToRefs(authStore)

  const routeQuery = computed(() =>
    typeof route.query['q'] === 'string' ? route.query['q'].trim() : ''
  )
  const isActive = ref(true)
  // The current route can change before KeepAlive calls the deactivation hook.
  const isSearchPageActive = computed(() => isActive.value && route.name === 'search')
  const query = ref(routeQuery.value)
  const activeTab = ref<SearchTabId>('posts')

  const results = ref<PostListItem[]>([])
  const discoverPosts = ref<PostListItem[]>([])
  const authors = ref<AuthorListItem[]>([])
  const searchHistory = ref<SearchHistoryItem[]>([])
  const searchStats = ref<HistoryStats | null>(null)
  const total = ref(0)
  const authorTotal = ref(0)
  const postPages = createSearchPagination()
  const authorPages = createSearchPagination()
  const { hasMore, failed: paginationFailed } = postPages
  const { hasMore: hasMoreAuthors, failed: authorsPaginationFailed } = authorPages
  const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50, mobileCap: 20 })
  const discoverPageSize = computed(() => Math.min(12, Math.max(6, pageSize.value)))
  const authorPageSize = computed(() => Math.min(pageSize.value, 20))

  const isLoading = ref(false)
  const isLoadingMore = ref(false)
  const isLoadingAuthors = ref(false)
  const isLoadingMoreAuthors = ref(false)
  const isDiscoverLoading = ref(false)
  const isHistoryLoading = ref(false)
  const isHistoryMutating = ref(false)
  const postsFailed = ref(false)
  const authorsFailed = ref(false)
  const discoverFailed = ref(false)
  const historyFailed = ref(false)
  const error = computed(() => (postsFailed.value ? t('common.error') : null))
  const authorError = computed(() => (authorsFailed.value ? t('common.error') : null))
  const discoverError = computed(() => (discoverFailed.value ? t('common.error') : null))
  const historyError = computed(() => (historyFailed.value ? t('search.historyLoadFailed') : null))
  const searchVisibility = ref({ ...DEFAULT_PUBLIC_VISIBILITY_SCOPE })
  let discoverRequestToken = 0
  let postsRequestToken = 0
  let authorRequestToken = 0
  let historyRequestToken = 0
  let historyRefreshPending = false
  let discoverRequestInterrupted = false
  let postsSearchInterrupted = false
  let authorsSearchInterrupted = false
  let historyController: AbortController | null = null
  let historyMutationController: AbortController | null = null
  let discoverController: AbortController | null = null
  let postsSearchController: AbortController | null = null
  let postsLoadMoreController: AbortController | null = null
  let authorsSearchController: AbortController | null = null
  let authorsLoadMoreController: AbortController | null = null
  let lastSearchRecord: { key: string } | null = null
  let pendingSearchRecordCount: number | null = null
  let disposed = false
  const sessionEpoch = ref(captureAuthSessionSnapshot().epoch)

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
    router.back()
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

  function cancelDiscoverRequest() {
    discoverRequestToken += 1
    abortDiscoverRequest()
    isDiscoverLoading.value = false
    discoverFailed.value = false
  }

  function cancelSearchRequests() {
    postsRequestToken += 1
    authorRequestToken += 1
    abortPostsSearchRequest()
    abortPostsLoadMoreRequest()
    abortAuthorsSearchRequest()
    abortAuthorsLoadMoreRequest()
    isLoading.value = false
    isLoadingMore.value = false
    isLoadingAuthors.value = false
    isLoadingMoreAuthors.value = false
  }

  function resetSearchResults() {
    cancelSearchRequests()
    results.value = []
    authors.value = []
    total.value = 0
    authorTotal.value = 0
    postPages.reset()
    authorPages.reset()
    postsFailed.value = false
    authorsFailed.value = false
    searchVisibility.value = { ...DEFAULT_PUBLIC_VISIBILITY_SCOPE }
  }

  async function fetchDiscoverPosts() {
    const requestToken = ++discoverRequestToken

    abortDiscoverRequest()
    const controller = new AbortController()
    discoverController = controller
    const requestSignal = controller.signal
    isDiscoverLoading.value = true
    discoverFailed.value = false

    try {
      const res = await postService.listPosts(
        { limit: discoverPageSize.value },
        { signal: requestSignal, skipErrorToast: true }
      )
      if (requestSignal.aborted || requestToken !== discoverRequestToken) return
      discoverPosts.value = mergeById([], res.items, publicIdKey)
    } catch (err) {
      if (requestSignal.aborted || isAbortError(err) || requestToken !== discoverRequestToken) {
        return
      }
      discoverFailed.value = true
      discoverPosts.value = []
    } finally {
      if (requestToken === discoverRequestToken) {
        isDiscoverLoading.value = false
        discoverController = null
      }
    }
  }

  async function search() {
    if (!query.value) return

    pendingSearchRecordCount = null
    abortPostsSearchRequest()
    abortPostsLoadMoreRequest()
    const controller = new AbortController()
    postsSearchController = controller
    const requestSignal = controller.signal
    const requestToken = ++postsRequestToken
    isLoading.value = true
    isLoadingMore.value = false
    postsFailed.value = false
    const limit = pageSize.value
    let visibility = { ...DEFAULT_PUBLIC_VISIBILITY_SCOPE }

    try {
      const res = await searchService.searchPosts(
        {
          q: query.value,
          limit,
          cursor: null,
        },
        {
          signal: requestSignal,
          skipErrorToast: true,
          onResponseHeaders: (headers) => {
            visibility = readPublicVisibilityHeaders(headers)
          },
        }
      )
      if (requestSignal.aborted || requestToken !== postsRequestToken) return
      results.value = mergeById([], res.items, publicIdKey)
      total.value = results.value.length
      searchVisibility.value = visibility
      postPages.reset(limit)
      postPages.advance(res)
      recordSearchHistory(total.value, 'posts')
    } catch (err) {
      if (requestSignal.aborted || isAbortError(err) || requestToken !== postsRequestToken) return
      postsFailed.value = true
      if (postPages.canKeepAfterResize(limit, err)) return
      results.value = []
      total.value = 0
      postPages.reset()
    } finally {
      if (requestToken === postsRequestToken) {
        isLoading.value = false
        postsSearchController = null
      }
    }
  }

  async function loadMore() {
    if (
      isLoading.value ||
      isLoadingMore.value ||
      !hasMore.value ||
      paginationFailed.value ||
      !postPages.matchesLimit(pageSize.value)
    )
      return

    abortPostsLoadMoreRequest()
    const controller = new AbortController()
    postsLoadMoreController = controller
    const requestToken = postsRequestToken
    const cursor = postPages.cursor.value
    isLoadingMore.value = true

    try {
      const res = await searchService.searchPosts(
        {
          q: query.value,
          cursor,
          limit: pageSize.value,
        },
        {
          signal: controller.signal,
          skipErrorToast: true,
          onResponseHeaders: (headers) => {
            if (!controller.signal.aborted && requestToken === postsRequestToken) {
              searchVisibility.value = readPublicVisibilityHeaders(headers)
            }
          },
        }
      )
      if (controller.signal.aborted || requestToken !== postsRequestToken) return
      if (!postPages.advance(res)) return
      results.value = mergeById(cursor === null ? [] : results.value, res.items, publicIdKey)
      total.value = results.value.length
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

  async function searchAuthors() {
    if (!query.value) return

    abortAuthorsSearchRequest()
    abortAuthorsLoadMoreRequest()
    const controller = new AbortController()
    authorsSearchController = controller
    const requestSignal = controller.signal
    const requestToken = ++authorRequestToken
    isLoadingAuthors.value = true
    isLoadingMoreAuthors.value = false
    authorsFailed.value = false
    const limit = authorPageSize.value

    try {
      const res = await searchService.searchAuthors(
        {
          q: query.value,
          limit,
          cursor: null,
        },
        { signal: requestSignal, skipErrorToast: true }
      )
      if (requestSignal.aborted || requestToken !== authorRequestToken) return
      authors.value = mergeById([], res.items, publicIdKey)
      authorTotal.value = authors.value.length
      authorPages.reset(limit)
      authorPages.advance(res)
    } catch (err) {
      if (requestSignal.aborted || isAbortError(err) || requestToken !== authorRequestToken) return
      authorsFailed.value = true
      if (authorPages.canKeepAfterResize(limit, err)) return
      authors.value = []
      authorTotal.value = 0
      authorPages.reset()
    } finally {
      if (requestToken === authorRequestToken) {
        isLoadingAuthors.value = false
        authorsSearchController = null
      }
    }
  }

  async function loadMoreAuthors() {
    if (
      isLoadingAuthors.value ||
      isLoadingMoreAuthors.value ||
      !hasMoreAuthors.value ||
      authorsPaginationFailed.value ||
      !authorPages.matchesLimit(authorPageSize.value)
    ) {
      return
    }

    abortAuthorsLoadMoreRequest()
    const controller = new AbortController()
    authorsLoadMoreController = controller
    const requestToken = authorRequestToken
    const cursor = authorPages.cursor.value
    isLoadingMoreAuthors.value = true

    try {
      const res = await searchService.searchAuthors(
        {
          q: query.value,
          cursor,
          limit: authorPageSize.value,
        },
        { signal: controller.signal, skipErrorToast: true }
      )
      if (controller.signal.aborted || requestToken !== authorRequestToken) return

      if (!authorPages.advance(res)) return
      authors.value = mergeById(cursor === null ? [] : authors.value, res.items, publicIdKey)
      authorTotal.value = authors.value.length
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

  function recordSearchHistory(resultCount: number, searchTab: SearchTabId) {
    if (!isAuthenticated.value) return

    const normalizedQuery = buildSearchRecordKey(query.value)
    if (!normalizedQuery || normalizedQuery === lastSearchRecord?.key) {
      return
    }
    if (!isSearchPageActive.value || routeQuery.value !== query.value) {
      pendingSearchRecordCount = resultCount
      return
    }

    pendingSearchRecordCount = null
    const record = { key: normalizedQuery }
    lastSearchRecord = record
    const session = captureAuthSessionSnapshot()
    const operation = session.principalId ? createAuthSessionOperation(session.principalId) : null
    const isCurrent = () => operation?.isCurrent() ?? isAuthSessionSnapshotCurrent(session)
    void historyService
      .recordSearch(
        query.value.trim(),
        searchTab,
        resultCount,
        buildSearchHistoryFilters(searchTab),
        ...(operation ? [{ signal: operation.signal }] : [])
      )
      .then(() => {
        if (isCurrent()) void fetchSearchInsights()
      })
      .catch(() => {
        // Repeating a query can start a new write before the previous one settles.
        if (isCurrent() && lastSearchRecord === record) lastSearchRecord = null
      })
      .finally(() => operation?.dispose())
  }

  function cancelHistoryRequest() {
    historyRequestToken += 1
    historyController?.abort()
    historyController = null
    isHistoryLoading.value = false
  }

  function resetHistoryState() {
    cancelHistoryRequest()
    historyRefreshPending = false
    historyMutationController?.abort()
    historyMutationController = null
    isHistoryMutating.value = false
    searchHistory.value = []
    searchStats.value = null
    historyFailed.value = false
    lastSearchRecord = null
    pendingSearchRecordCount = null
  }

  async function fetchSearchInsights() {
    if (disposed || !isAuthenticated.value || query.value) return
    if (!isSearchPageActive.value || routeQuery.value !== query.value) {
      historyRefreshPending = true
      return
    }

    historyRefreshPending = false
    cancelHistoryRequest()
    const controller = new AbortController()
    historyController = controller
    const session = captureAuthSessionSnapshot()
    const requestToken = ++historyRequestToken
    const isCurrent = () =>
      !disposed &&
      !controller.signal.aborted &&
      requestToken === historyRequestToken &&
      isAuthenticated.value &&
      !query.value &&
      isAuthSessionSnapshotCurrent(session)
    isHistoryLoading.value = true
    historyFailed.value = false

    try {
      const config = { signal: controller.signal, skipErrorToast: true }
      const [historyResponse, statsResponse] = await Promise.all([
        historyService.getSearchHistory({ limit: pageSize.value }, config),
        historyService.getStats(config),
      ])

      if (!isCurrent()) return
      assertSearchInsights(historyResponse.items, statsResponse)
      searchHistory.value = historyResponse.items
      searchStats.value = statsResponse
    } catch {
      if (!isCurrent()) return
      searchHistory.value = []
      searchStats.value = null
      historyFailed.value = true
    } finally {
      if (requestToken === historyRequestToken) {
        controller.abort()
        historyController = null
        isHistoryLoading.value = false
      }
    }
  }

  function beginHistoryMutation() {
    if (disposed || !isAuthenticated.value || isHistoryMutating.value) return null
    cancelHistoryRequest()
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
      await fetchSearchInsights()
      if (mutation.isCurrent()) toastStore.success(t('search.historyCleared'))
    } catch {
      if (mutation.isCurrent()) toastStore.error(t('common.error'))
    } finally {
      mutation.dispose()
    }
  }

  const stopSessionObservation = subscribeAuthSessionScope((session) => {
    resetHistoryState()
    resetSearchResults()
    cancelDiscoverRequest()
    discoverPosts.value = []
    sessionEpoch.value = session.epoch
  })

  let lastRequestContext:
    | {
        pageSize: number
        authorPageSize: number
        discoverPageSize: number
        sessionEpoch: number
        authenticated: boolean
      }
    | undefined

  function refreshPageRequests() {
    if (!isSearchPageActive.value) return

    const nextQuery = routeQuery.value
    const queryChanged = nextQuery !== query.value
    const previous = lastRequestContext
    const current = {
      pageSize: pageSize.value,
      authorPageSize: authorPageSize.value,
      discoverPageSize: discoverPageSize.value,
      sessionEpoch: sessionEpoch.value,
      authenticated: isAuthenticated.value,
    }
    lastRequestContext = current
    const reloadResults = queryChanged || current.sessionEpoch !== previous?.sessionEpoch
    const pageSizeChanged = current.pageSize !== previous?.pageSize

    if (queryChanged) {
      query.value = nextQuery
      resetSearchResults()
      resetHistoryState()
      cancelDiscoverRequest()
      if (!nextQuery) activeTab.value = 'posts'
    }

    if (nextQuery) {
      // A resize may reverse before its first page succeeds. Keep the displayed pages and cursors.
      if (reloadResults || pageSizeChanged || postsSearchInterrupted) {
        postsSearchInterrupted = false
        if (!reloadResults && pageSizeChanged && postPages.matchesLimit(current.pageSize)) {
          abortPostsSearchRequest()
          isLoading.value = false
          postsFailed.value = false
        } else void search()
      } else if (pendingSearchRecordCount !== null)
        recordSearchHistory(pendingSearchRecordCount, 'posts')
      const authorSizeChanged = current.authorPageSize !== previous?.authorPageSize
      if (reloadResults || authorSizeChanged || authorsSearchInterrupted) {
        authorsSearchInterrupted = false
        if (
          !reloadResults &&
          authorSizeChanged &&
          authorPages.matchesLimit(current.authorPageSize)
        ) {
          abortAuthorsSearchRequest()
          isLoadingAuthors.value = false
          authorsFailed.value = false
        } else void searchAuthors()
      }
      discoverRequestInterrupted = false
      return
    }

    postsSearchInterrupted = false
    authorsSearchInterrupted = false
    if (
      reloadResults ||
      current.discoverPageSize !== previous?.discoverPageSize ||
      discoverRequestInterrupted
    ) {
      discoverRequestInterrupted = false
      void fetchDiscoverPosts()
    }
    if (
      reloadResults ||
      pageSizeChanged ||
      current.authenticated !== previous?.authenticated ||
      historyRefreshPending
    ) {
      void fetchSearchInsights()
    }
  }

  watch(
    [isSearchPageActive, routeQuery, pageSize, isAuthenticated, sessionEpoch],
    refreshPageRequests
  )
  watch(isAuthenticated, (authenticated) => {
    if (!authenticated) resetHistoryState()
  })
  watch(activeTab, (tab) => {
    if (isSearchPageActive.value && tab === 'authors' && authorError.value !== null) {
      void searchAuthors()
    }
  })

  onMounted(refreshPageRequests)
  onActivated(() => {
    isActive.value = true
  })
  onDeactivated(() => {
    isActive.value = false
    if (isDiscoverLoading.value) {
      discoverRequestInterrupted = true
      cancelDiscoverRequest()
    }
    postsSearchInterrupted ||= isLoading.value
    authorsSearchInterrupted ||= isLoadingAuthors.value
    resetHistoryState()
    historyRefreshPending = true
    cancelSearchRequests()
  })

  onBeforeUnmount(() => {
    disposed = true
    stopSessionObservation()
    resetHistoryState()
    cancelSearchRequests()
    cancelDiscoverRequest()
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
    isLoadingMoreAuthors,
    isDiscoverLoading,
    isHistoryLoading,
    isHistoryMutating,
    error,
    authorError,
    paginationFailed,
    authorsPaginationFailed,
    discoverError,
    historyError,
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
    deleteSearchHistoryItem,
    clearSearchHistory,
    getPostMemo,
    getAuthorMemo,
  }
}
