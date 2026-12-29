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
              v-if="isUsingFallback || (hasCachedPages && !error)"
              class="authors-retry"
              :disabled="isLoading"
              @click="fetchAuthors()"
            >
              {{ $t('common.retry') }}
            </ControlButton>
            <span v-if="isLoading && authors.length > 0" class="spinner spinner-sm" />
          </div>
        </template>
      </PageHeroShell>

      <h2 class="sr-only">{{ $t('nav.authors') }}</h2>

      <StateIndicator
        v-if="error && !isUsingFallback"
        variant="error"
        :description="error.message ?? $t('common.error')"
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

        <template v-else>
          <div ref="authorsGrid" class="authors-grid">
            <AuthorCard
              v-for="author in authors"
              :key="author.id"
              :author="author"
              :prefetch-on-hover="true"
              @click="goToAuthor"
              @mouseenter="prefetchAuthorDetailPage"
              @focus="prefetchAuthorDetailPage"
            />
          </div>

          <LoadMoreSection
            v-if="hasMore || isLoadingMore"
            :count="authors.length"
            has-more
            :loading="isLoading || isLoadingMore"
            :preserve-button-focus="!isLoading"
            :error-message="paginationFailed ? t('journal.browse.moreRetryHint') : null"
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
            <StateIndicator v-if="!authors.length" variant="empty" />
            <template v-else>{{ t('common.noMoreItems') }}</template>
          </div>
        </template>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'AuthorsPage' })

import {
  ref,
  computed,
  nextTick,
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
import { waitForFeedTask } from '@/utils/feedPagination'
import { shouldPrefetch } from '@/utils/modernAPIs'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import { useForwardedElementRef } from '@/composables/useForwardedElementRef'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'
import { getFallbackAuthors } from '@/fallbacks/authorsFallback'
import { isServiceUnavailableError } from '@/fallbacks/publicPageFallback'
import { ControlButton, PageHeroShell } from '@/components/appearance'
import AuthorCard from '@/components/business/AuthorCard.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import {
  buildAuthorsListParams,
  extractAuthorsCursorState,
  mergeUniqueAuthorsById,
} from '@/views/authors/authorsFeed'

const route = useRoute()

const { t } = useI18n()
const navigate = useNavigationFeedback(() => t('nav.authors'), [() => route.fullPath])

const authors = ref<AuthorListItem[]>([])
const isLoading = ref(false)
const isLoadingMore = ref(false)
const error = ref<{ message: string | null } | null>(null)
const paginationFailed = ref(false)
const paginationFinished = ref(false)
const authorsGrid = useTemplateRef<HTMLDivElement>('authorsGrid')
const paginationStatus = useTemplateRef<HTMLDivElement>('paginationStatus')
const isUsingFallback = ref(false)
const hasCachedPages = ref(false)

const nextCursor = ref<string | null>(null)
const seenCursors = new Set<string>()
const pageSize = 24
const isPageActive = ref(true)

const hasMore = computed(() => nextCursor.value !== null)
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
let needsFirstPageRefresh = false
const AUTHORS_LIST_SNAPSHOT_SCOPE = 'authors/list'

function abortFetchAuthors() {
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

function applyAuthorsPage(items: AuthorListItem[], cursor: string | null, reset: boolean) {
  const merged = mergeUniqueAuthorsById(reset ? [] : authors.value, items)
  authors.value = merged
  nextCursor.value = cursor
  paginationFinished.value = !reset && !cursor
  if (reset || !cursor) seenCursors.clear()
  if (cursor) seenCursors.add(cursor)
  return merged
}

async function resolveAuthorsContinuation(
  live: Promise<CursorCollectionResponse<AuthorListItem>>,
  params: ListAuthorsParams,
  signal: AbortSignal
) {
  try {
    return { page: await live, fromCache: false }
  } catch (err) {
    if (signal.aborted || !isServiceUnavailableError(err)) throw err
    const cached = await getPublicSnapshot<CursorCollectionResponse<AuthorListItem>>(
      AUTHORS_LIST_SNAPSHOT_SCOPE,
      params
    )
    if (!cached) throw err
    return { page: cached, fromCache: true }
  }
}

async function fetchAuthors(reset = true, trigger?: HTMLButtonElement): Promise<boolean> {
  const previousCount = authors.value.length
  const hadData = previousCount > 0

  if (reset) {
    if (isLoading.value) return false
    abortFetchAuthors()
    needsFirstPageRefresh = true
    error.value = null
    isLoading.value = true
    if (!hadData) {
      authors.value = []
      nextCursor.value = null
      seenCursors.clear()
    }
  } else {
    if (isLoadingMore.value) return false
    isLoadingMore.value = true
  }

  paginationFailed.value = false

  const params = buildAuthorsListParams({
    cursor: reset ? null : nextCursor.value,
    pageSize,
  })
  const controller = new AbortController()
  fetchAuthorsController = controller
  const requestToken = ++fetchAuthorsToken

  try {
    const live = authorService.listAuthors(params, {
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (reset && !hadData) {
      const read = authorCache.getList(params)
      // Only a successful response supersedes the cache; on failure keep cards for retry.
      const cached = await Promise.race([
        read,
        live.then(
          () => undefined,
          () => read
        ),
      ])
      if (controller.signal.aborted || requestToken !== fetchAuthorsToken) return false
      if (cached) {
        const cursor = cached.meta?.['next_cursor']
        const cursorState = extractAuthorsCursorState({
          next_cursor: typeof cursor === 'string' ? cursor : null,
          has_more: cached.meta?.['has_more'] === true,
        })
        applyAuthorsPage(cached.data as AuthorListItem[], cursorState.nextCursor, true)
      }
    }

    const { page: res, fromCache } = reset
      ? { page: await live, fromCache: false }
      : await waitForFeedTask(
          resolveAuthorsContinuation(live, params, controller.signal),
          controller.signal
        )
    if (controller.signal.aborted || requestToken !== fetchAuthorsToken) return false

    const cursorState = extractAuthorsCursorState(res)
    if (
      !reset &&
      res.has_more &&
      (!cursorState.nextCursor || seenCursors.has(cursorState.nextCursor))
    ) {
      paginationFailed.value = true
      return false
    }
    const items = applyAuthorsPage(res.items, cursorState.nextCursor, reset)
    if (fromCache) {
      hasCachedPages.value = true
      needsFirstPageRefresh = true
    }

    if (trigger) {
      await nextTick()
      if (controller.signal.aborted || requestToken !== fetchAuthorsToken) return false
      focusAfterAppend(trigger, previousCount)
    }
    if (paginationFinished.value) isLoadingMore.value = false
    if (fromCache) return true

    const meta = { next_cursor: cursorState.nextCursor, has_more: cursorState.hasMore }
    if (reset) {
      isUsingFallback.value = false
      hasCachedPages.value = false
      needsFirstPageRefresh = false
      await authorCache.setList(params, items, items.length, undefined, meta)
      if (controller.signal.aborted || requestToken !== fetchAuthorsToken) return false
    }
    const snapshot = setPublicSnapshot(
      AUTHORS_LIST_SNAPSHOT_SCOPE,
      params,
      reset ? { ...res, items, ...meta } : res
    )
    await (reset ? snapshot : waitForFeedTask(snapshot, controller.signal))

    return true
  } catch (err) {
    if (controller.signal.aborted || requestToken !== fetchAuthorsToken) return false

    if (!reset) {
      paginationFailed.value = true
      return false
    }

    if (isServiceUnavailableError(err) && authors.value.length === 0) {
      const cachedSnapshot = await getPublicSnapshot<{
        items: AuthorListItem[]
        total?: number
        next_cursor?: string | null
        has_more?: boolean
      }>(AUTHORS_LIST_SNAPSHOT_SCOPE, params)
      if (controller.signal.aborted || requestToken !== fetchAuthorsToken) return false
      const fallbackResult = cachedSnapshot ?? getFallbackAuthors(params)
      const cursorState = extractAuthorsCursorState({
        next_cursor: fallbackResult.next_cursor ?? null,
        has_more: Boolean(fallbackResult.has_more),
      })
      applyAuthorsPage(fallbackResult.items, cursorState.nextCursor, true)
      // Preview cards do not replace a successful first page. Retry when the view returns.
      isUsingFallback.value = authors.value.length > 0
    }

    if (needsFirstPageRefresh) {
      error.value = { message: err instanceof ApiError ? err.message : null }
    }

    return false
  } finally {
    if (requestToken === fetchAuthorsToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (fetchAuthorsController === controller) {
        fetchAuthorsController = null
      }
    }
  }
}

function focusAfterAppend(trigger: HTMLButtonElement, previousCount: number) {
  if (!trigger.isConnected || trigger.ownerDocument.activeElement !== trigger) return
  // The directory keeps existing cards in order and only appends unique authors.
  const firstNew = authorsGrid.value?.children.item(previousCount)
  if (firstNew instanceof HTMLButtonElement) firstNew.focus()
  else paginationStatus.value?.focus()
}

async function loadMore(event?: MouseEvent): Promise<boolean> {
  if (!hasMore.value || isLoading.value || isLoadingMore.value) return false

  const button = event?.currentTarget
  const focused =
    button instanceof HTMLButtonElement && button.ownerDocument.activeElement === button
  return fetchAuthors(false, focused ? button : undefined)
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
  isPageActive.value = true
  if ((needsFirstPageRefresh || authors.value.length === 0) && !isLoading.value) {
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
