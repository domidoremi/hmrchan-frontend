<template>
  <div class="authors-page">
    <div class="container">
      <PageHeroShell class="authors-hero" bare>
        <template #heading>
          <div class="page-hero-shell__title-row">
            <h1 class="page-hero-shell__title">{{ $t('nav.authors') }}</h1>
            <span v-if="heroBadgeLabel" class="page-hero-shell__badge">{{ heroBadgeLabel }}</span>
          </div>
          <p class="page-hero-shell__subtitle" aria-live="polite">
            {{ $t(subtitleKey) }}
          </p>
        </template>

        <template #actions>
          <div class="page-hero-shell__actions">
            <ControlButton @click="goToExplore">{{ $t('nav.explore') }}</ControlButton>
            <ControlButton
              v-if="isUsingFallback || (dataSource !== 'live' && !error)"
              class="authors-retry"
              :disabled="isLoading"
              @click="fetchAuthors()"
            >
              {{ $t('common.retry') }}
            </ControlButton>
            <span
              v-if="isLoading && authors.length > 0"
              class="spinner spinner-sm"
              aria-hidden="true"
            />
          </div>
        </template>
      </PageHeroShell>

      <h2 class="sr-only">{{ $t('nav.authors') }}</h2>

      <p
        v-if="dataSource !== 'live'"
        class="authors-source-notice authors-source-status"
        role="status"
      >
        {{ t(dataSource === 'cached' ? 'authors.cachedDirectory' : 'authors.fallbackDirectory') }}
      </p>

      <StateIndicator
        v-if="error && !isUsingFallback"
        variant="error"
        :description="error"
        @action="fetchAuthors"
      />

      <template v-if="!error || authors.length > 0">
        <div v-if="isLoading && authors.length === 0" class="authors-grid">
          <div v-for="i in 8" :key="i" class="author-skeleton-card page-list-card">
            <Skeleton variant="avatar" width="64px" height="64px" />
            <div class="author-skeleton__info">
              <Skeleton width="60%" height="20px" />
              <Skeleton width="40%" height="14px" />
            </div>
          </div>
        </div>

        <section v-else ref="directory" tabindex="-1" :aria-label="t('nav.authors')">
          <div class="authors-grid">
            <AuthorCard
              v-for="author in authors"
              :key="author.id"
              :data-pagination-id="author.id"
              :author="author"
              :disabled="!isContractResourceId(author.id)"
              :prefetch-on-hover="true"
              @click="goToAuthor"
              @mouseenter="prefetchAuthorDetailPage"
              @focus="prefetchAuthorDetailPage"
            />
          </div>

          <LoadMoreSection
            v-if="(hasMore || isLoadingMore) && !isLoading"
            :count="authors.length"
            has-more
            :loading="isLoading || isLoadingMore"
            :preserve-button-focus="!isLoading"
            :error-message="
              paginationFailed && !isLoadingMore ? t('journal.browse.moreRetryHint') : null
            "
            :sentinel-ref="setSentinelRef"
            @load-more="loadMore"
          />
          <div
            v-if="!hasMore && (paginationFinished || !authors.length)"
            ref="paginationStatus"
            class="authors-pagination-status"
            role="status"
            tabindex="-1"
          >
            <StateIndicator v-if="!authors.length" variant="empty" tabindex="-1" />
            <template v-else>{{ t('common.noMoreItems') }}</template>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'AuthorsPage' })

import {
  ref,
  shallowRef,
  computed,
  onMounted,
  onUnmounted,
  onActivated,
  onDeactivated,
  useTemplateRef,
} from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { authorService, type AuthorListItem, type CursorCollectionResponse, ApiError } from '@/api'
import type { ListAuthorsParams } from '@/api/authorService'
import { authorCache, getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { reportClientError } from '@/utils/clientReporter'
import { isContractResourceId } from '@/utils/contractResourceId'
import { waitForFeedTask } from '@/utils/feedPagination'
import { shouldPrefetch } from '@/utils/modernAPIs'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import { usePaginationFocus } from '@/composables/usePaginationFocus'
import { useForwardedElementRef } from '@/composables/useForwardedElementRef'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'
import { getFallbackAuthors } from '@/fallbacks/authorsFallback'
import {
  isNetworkTransportError,
  isServiceUnavailableError,
  type PublicPageDataSource,
} from '@/fallbacks/publicPageFallback'
import { ControlButton, PageHeroShell } from '@/components/appearance'
import AuthorCard from '@/components/business/AuthorCard.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import {
  buildAuthorsListParams,
  extractAuthorsCursorState,
  isCachedAuthorList,
  mergeUniqueAuthorsById,
} from '@/views/authors/authorsFeed'

const route = useRoute()

const { t } = useI18n()
const navigate = useNavigationFeedback(() => t('nav.authors'), [() => route.fullPath])

const authors = ref<AuthorListItem[]>([])
const isLoading = ref(false)
const isLoadingMore = ref(false)
const requestError = shallowRef<ApiError | 'common.error' | null>(null)
const error = computed(() => {
  const failure = requestError.value
  if (failure instanceof ApiError) {
    return failure.messageKey ? t(failure.messageKey) : failure.message
  }
  return failure ? t(failure) : null
})
const paginationFailed = ref(false)
const paginationFinished = ref(false)
const directory = useTemplateRef<HTMLElement>('directory')
const paginationFocus = usePaginationFocus(directory, '.authors-grid > button:not(:disabled)')
const hasCachedPages = ref(false)
const dataSource = ref<PublicPageDataSource>('live')
const isUsingFallback = computed(() => dataSource.value === 'fallback')

const nextCursor = ref<string | null>(null)
const seenCursors = new Set<string>()
const pageSize = 24
const isPageActive = ref(true)

const hasMore = computed(() => nextCursor.value !== null || paginationFailed.value)
const hasDirectoryData = computed(() => authors.value.length > 0 || nextCursor.value !== null)
const heroBadgeLabel = computed(() =>
  authors.value.length > 0 ? String(authors.value.length) : ''
)
const subtitleKey = computed(() => {
  if (isLoading.value && (isUsingFallback.value || hasCachedPages.value)) return 'common.loading'
  if (hasCachedPages.value) return 'authors.cachedPages'
  return isUsingFallback.value ? 'error.serviceUnavailable' : 'authors.subtitle'
})

const { elementRef: sentinelRef, setElementRef: setSentinelRef } =
  useForwardedElementRef<HTMLElement>()

let hasPrefetchedAuthorDetailPage = false
let fetchAuthorsController: AbortController | null = null
let fetchAuthorsToken = 0
let directoryRevision = 0
let needsFirstPageRefresh = false
const AUTHORS_LIST_SNAPSHOT_SCOPE = 'authors/list'

function abortFetchAuthors() {
  directoryRevision++
  fetchAuthorsToken++
  fetchAuthorsController?.abort()
  fetchAuthorsController = null
  isLoading.value = false
  isLoadingMore.value = false
}

function prefetchAuthorDetailPage() {
  if (hasPrefetchedAuthorDetailPage || !shouldPrefetch()) return
  hasPrefetchedAuthorDetailPage = true
  import('@/views/AuthorDetailPage.vue').catch(() => {
    hasPrefetchedAuthorDetailPage = false
  })
}

function applyPageCursor(cursor: unknown, more: unknown, firstPage: boolean) {
  if (firstPage) {
    seenCursors.clear()
    nextCursor.value = null
  }
  const state = extractAuthorsCursorState({
    next_cursor: typeof cursor === 'string' && cursor.trim() ? cursor : null,
    has_more: more === true,
  })
  paginationFailed.value = more === true && (!state.nextCursor || seenCursors.has(state.nextCursor))
  if (paginationFailed.value) return false

  nextCursor.value = state.hasMore ? state.nextCursor : null
  if (nextCursor.value) seenCursors.add(nextCursor.value)
  return true
}

async function readCachedAuthorsPage(params: ListAuthorsParams, source: 'list' | 'snapshot') {
  try {
    if (source === 'list') {
      const cached = await authorCache.getList(params)
      if (!cached || !isCachedAuthorList(cached.data)) return undefined
      return {
        items: cached.data,
        next_cursor: cached.meta?.['next_cursor'],
        has_more: cached.meta?.['has_more'],
      }
    }
    const snapshot = await getPublicSnapshot<CursorCollectionResponse<unknown>>(
      AUTHORS_LIST_SNAPSHOT_SCOPE,
      params
    )
    if (snapshot && isCachedAuthorList(snapshot.items))
      return { ...snapshot, items: snapshot.items }
  } catch (readError) {
    reportClientError('authors.cache_read_failed', readError, { source })
  }
  return undefined
}

async function persistAuthorsPage(
  params: ListAuthorsParams,
  page: CursorCollectionResponse<AuthorListItem>
) {
  if (params.cursor === null) {
    const revision = directoryRevision
    try {
      await authorCache.setList(params, page.items, page.items.length, undefined, {
        next_cursor: page.next_cursor ?? null,
        has_more: Boolean(page.has_more),
      })
    } catch {
      // The snapshot can still be saved if the list cache fails.
    }
    // Appending a page is safe, but a reset or leaving invalidates this first page.
    if (revision !== directoryRevision) return
  }
  try {
    await setPublicSnapshot(AUTHORS_LIST_SNAPSHOT_SCOPE, params, page)
  } catch {
    // Optional persistence must not turn a successful response into an error.
  }
}

async function resolveAuthorsContinuation(
  live: Promise<CursorCollectionResponse<AuthorListItem>>,
  params: ListAuthorsParams,
  signal: AbortSignal
) {
  try {
    return { page: await live, fromCache: false as const }
  } catch (err) {
    if (signal.aborted || (!isServiceUnavailableError(err) && !isNetworkTransportError(err)))
      throw err
    const cached = await readCachedAuthorsPage(params, 'snapshot')
    if (!cached) throw err
    return { page: cached, fromCache: true as const }
  }
}

async function fetchAuthors(reset = true): Promise<boolean> {
  if (!isPageActive.value || isLoading.value || (!reset && isLoadingMore.value)) return false
  const hadData = hasDirectoryData.value

  if (reset) {
    abortFetchAuthors()
    needsFirstPageRefresh = true
    isLoading.value = true
    if (!hadData) {
      nextCursor.value = null
      paginationFailed.value = false
      seenCursors.clear()
    }
  } else {
    isLoadingMore.value = true
  }
  requestError.value = null

  const params = buildAuthorsListParams({
    cursor: reset ? null : nextCursor.value,
    pageSize,
  })
  const firstPage = params.cursor === null
  const controller = new AbortController()
  fetchAuthorsController = controller
  const requestToken = ++fetchAuthorsToken
  const isCurrent = () => !controller.signal.aborted && requestToken === fetchAuthorsToken

  try {
    if (reset && !hadData) {
      const cached = await waitForFeedTask(readCachedAuthorsPage(params, 'list'), controller.signal)
      if (!isCurrent()) return false
      if (cached) {
        authors.value = mergeUniqueAuthorsById([], cached.items)
        applyPageCursor(cached.next_cursor, cached.has_more, true)
        dataSource.value = 'cached'
      }
    }

    const live = authorService.listAuthors(params, {
      signal: controller.signal,
      skipErrorToast: true,
    })
    const { page: res, fromCache } = await waitForFeedTask(
      reset
        ? live.then((page) => ({ page, fromCache: false as const }))
        : resolveAuthorsContinuation(live, params, controller.signal),
      controller.signal
    )
    if (!isCurrent()) return false

    const validCursor = applyPageCursor(res.next_cursor, res.has_more, firstPage)
    if (!validCursor && !reset) return false
    const restoreFocus = reset || hasMore.value ? null : paginationFocus.prepareCompletion()
    const revision = directoryRevision
    const pageItems = mergeUniqueAuthorsById([], res.items)
    authors.value = firstPage ? pageItems : mergeUniqueAuthorsById(authors.value, pageItems)
    paginationFinished.value = !reset && !hasMore.value
    if (fromCache) {
      if (dataSource.value === 'live') dataSource.value = 'cached'
      hasCachedPages.value = true
      needsFirstPageRefresh = true
    } else if (firstPage) {
      dataSource.value = 'live'
      hasCachedPages.value = false
      needsFirstPageRefresh = false
    }

    void restoreFocus?.(() => isPageActive.value && revision === directoryRevision)
    if (paginationFinished.value) isLoadingMore.value = false
    if (!validCursor) return false
    if (!fromCache) void persistAuthorsPage(params, { ...res, items: pageItems })
    return true
  } catch (err) {
    if (!isCurrent()) return false
    if (!reset) {
      paginationFailed.value = true
      return false
    }
    if (hasDirectoryData.value) return false

    const serviceUnavailable = isServiceUnavailableError(err)
    if (serviceUnavailable || isNetworkTransportError(err)) {
      const cached = await readCachedAuthorsPage(params, 'snapshot')
      if (!isCurrent()) return false
      const page = cached ?? (serviceUnavailable ? getFallbackAuthors(params) : null)
      if (page) {
        applyPageCursor(page.next_cursor, page.has_more, true)
        authors.value = mergeUniqueAuthorsById([], page.items)
        dataSource.value = cached ? 'cached' : 'fallback'
        return true
      }
    }
    requestError.value = err instanceof ApiError ? err : 'common.error'
    return false
  } finally {
    if (requestToken === fetchAuthorsToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (fetchAuthorsController === controller) fetchAuthorsController = null
    }
  }
}

async function loadMore(): Promise<boolean> {
  if (!hasMore.value || isLoading.value || isLoadingMore.value) return false

  return fetchAuthors(false)
}

useInfiniteScroll(sentinelRef, loadMore, {
  rootMargin: '800px',
  enabled: () =>
    isPageActive.value &&
    hasMore.value &&
    !isLoading.value &&
    !isLoadingMore.value &&
    !error.value &&
    !paginationFailed.value,
})

function goToAuthor(authorId: string) {
  if (!isContractResourceId(authorId)) return
  return navigate(`/author/${authorId}`)
}

function goToExplore() {
  return navigate('/explore')
}

onMounted(() => {
  if (authors.value.length === 0) {
    void fetchAuthors()
  }
})

onActivated(() => {
  if (isPageActive.value) return
  isPageActive.value = true
  if (
    (needsFirstPageRefresh || dataSource.value !== 'live' || !hasDirectoryData.value) &&
    !isLoading.value
  ) {
    void fetchAuthors()
  }
})

onDeactivated(() => {
  isPageActive.value = false
  abortFetchAuthors()
})

onUnmounted(() => {
  abortFetchAuthors()
})
</script>

<style scoped>
.authors-page {
  position: relative;
  padding: var(--spacing-4) 0 var(--spacing-8);
  min-height: 100svh;
  min-height: 100dvh;
}

.authors-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--spacing-3);
}

.authors-pagination-status {
  color: var(--color-text-secondary);
  text-align: center;
}

.authors-pagination-status:focus-visible {
  outline: 0.125rem solid var(--color-ring);
  outline-offset: 0.25rem;
}

.author-skeleton-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--spacing-4);
  padding: var(--spacing-4);
  pointer-events: none;
}

.author-skeleton__info {
  display: grid;
  gap: var(--spacing-2);
  inline-size: 100%;
}

@media (min-width: 640px) {
  .authors-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1024px) {
  .authors-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (min-width: 1280px) {
  .authors-grid {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
}

@media (min-width: 1600px) {
  .authors-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}

@media (min-width: 1920px) {
  .authors-grid {
    grid-template-columns: repeat(7, minmax(0, 1fr));
  }
}
</style>
