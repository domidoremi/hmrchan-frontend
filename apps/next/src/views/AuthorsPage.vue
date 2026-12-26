<template>
  <div class="authors-page">
    <div class="container">
      <PageHeroShell class="authors-hero" bare>
        <template #heading>
          <div class="page-hero-shell__title-row">
            <h1 class="page-hero-shell__title">{{ $t('nav.authors') }}</h1>
            <span v-if="heroBadgeLabel" class="page-hero-shell__badge">{{ heroBadgeLabel }}</span>
          </div>
          <p class="page-hero-shell__subtitle">{{ $t('authors.subtitle') }}</p>
        </template>

        <template #actions>
          <div class="page-hero-shell__actions">
            <ControlButton @click="goToExplore">{{ $t('nav.explore') }}</ControlButton>
            <ControlButton v-if="isUsingFallback" :disabled="isLoading" @click="fetchAuthors()">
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
        :description="error"
        @action="fetchAuthors"
      />

      <template v-else>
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

          <StateIndicator v-if="authors.length === 0 && !hasMore" variant="empty" tabindex="-1" />

          <LoadMoreSection
            v-if="hasMore && !isLoading"
            :count="authors.length"
            :has-more="hasMore"
            :loading="isLoadingMore"
            :error-message="
              paginationFailed && !isLoadingMore ? t('journal.browse.moreRetryHint') : null
            "
            :sentinel-ref="setSentinelRef"
            @load-more="loadMore"
          />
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
  useTemplateRef,
  onMounted,
  onUnmounted,
  onActivated,
  onDeactivated,
} from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { authorService, type AuthorListItem, type CursorCollectionResponse, ApiError } from '@/api'
import type { ListAuthorsParams } from '@/api/authorService'
import { authorCache, getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { reportClientError } from '@/utils/clientReporter'
import { isContractResourceId } from '@/utils/contractResourceId'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import { usePaginationFocus } from '@/composables/usePaginationFocus'
import { useForwardedElementRef } from '@/composables/useForwardedElementRef'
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

const router = useRouter()

const { t } = useI18n()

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

const { elementRef: sentinelRef, setElementRef: setSentinelRef } =
  useForwardedElementRef<HTMLElement>()
const directory = useTemplateRef<HTMLElement>('directory')
const paginationFocus = usePaginationFocus(directory, '.authors-grid > button:not(:disabled)')

let hasPrefetchedAuthorDetailPage = false
let fetchAuthorsController: AbortController | null = null
let directoryRevision = 0
const AUTHORS_LIST_SNAPSHOT_SCOPE = 'authors/list'

function abortFetchAuthors() {
  directoryRevision += 1
  fetchAuthorsController?.abort()
  fetchAuthorsController = null
  isLoading.value = false
  isLoadingMore.value = false
}

function prefetchAuthorDetailPage() {
  if (hasPrefetchedAuthorDetailPage) return
  hasPrefetchedAuthorDetailPage = true
  import('@/views/AuthorDetailPage.vue').catch(() => {})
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

async function fetchAuthors(reset = true): Promise<boolean> {
  const hadData = hasDirectoryData.value

  if (reset) {
    abortFetchAuthors()
    isLoading.value = true
    if (!hadData) {
      nextCursor.value = null
      paginationFailed.value = false
      seenCursors.clear()
    }
  } else {
    if (isLoadingMore.value) return false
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

  try {
    if (reset && !hadData) {
      const cached = await readCachedAuthorsPage(params, 'list')
      if (controller !== fetchAuthorsController) return false
      if (cached) {
        authors.value = mergeUniqueAuthorsById([], cached.items)
        applyPageCursor(cached.next_cursor, cached.has_more, true)
        dataSource.value = 'cached'
      }
    }

    const res = await authorService.listAuthors(params, {
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (controller !== fetchAuthorsController) return false

    const validCursor = applyPageCursor(res.next_cursor, res.has_more, firstPage)
    if (!validCursor && !reset) return false
    const restoreFocus = reset || hasMore.value ? null : paginationFocus.prepareCompletion()
    const revision = directoryRevision
    const pageItems = mergeUniqueAuthorsById([], res.items)
    authors.value = firstPage ? pageItems : mergeUniqueAuthorsById(authors.value, pageItems)
    dataSource.value = 'live'
    if (!validCursor) return false
    void persistAuthorsPage(params, { ...res, items: pageItems })
    void restoreFocus?.(() => isPageActive.value && revision === directoryRevision)
    return true
  } catch (err) {
    if (controller !== fetchAuthorsController) return false

    if (!reset) {
      paginationFailed.value = true
      return false
    }

    if (hasDirectoryData.value) return false
    const serviceUnavailable = isServiceUnavailableError(err)
    if (serviceUnavailable || isNetworkTransportError(err)) {
      const cachedSnapshot = await readCachedAuthorsPage(params, 'snapshot')
      if (controller !== fetchAuthorsController) return false
      const page = cachedSnapshot ?? (serviceUnavailable ? getFallbackAuthors(params) : null)
      if (page) {
        applyPageCursor(page.next_cursor, page.has_more, true)
        authors.value = mergeUniqueAuthorsById([], page.items)
        dataSource.value = cachedSnapshot ? 'cached' : 'fallback'
        return true
      }
    }

    requestError.value = err instanceof ApiError ? err : 'common.error'
    return false
  } finally {
    if (fetchAuthorsController === controller) {
      isLoading.value = false
      isLoadingMore.value = false
      fetchAuthorsController = null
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
    !paginationFailed.value,
})

function goToAuthor(authorId: string) {
  if (!isContractResourceId(authorId)) return
  router.push(`/author/${authorId}`)
}

function goToExplore() {
  router.push('/explore')
}

onMounted(() => {
  if (authors.value.length === 0) {
    void fetchAuthors()
  }
})

onActivated(() => {
  if (isPageActive.value) return
  isPageActive.value = true
  if (dataSource.value !== 'live' || (authors.value.length === 0 && !hasMore.value)) {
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
