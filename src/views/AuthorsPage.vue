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
            {{
              refreshFailed
                ? $t(isLoading ? 'journal.browse.retrying' : 'journal.browse.errorKicker')
                : $t('authors.subtitle')
            }}
          </p>
        </template>

        <template #actions>
          <div class="page-hero-shell__actions">
            <ControlButton
              v-if="refreshFailed"
              class="authors-retry"
              :disabled="isLoading || isLoadingMore"
              @click="fetchAuthors()"
            >
              {{ $t('journal.states.retryNamed', { label: $t('nav.authors') }) }}
            </ControlButton>
            <ControlButton @click="goToExplore">{{ $t('nav.explore') }}</ControlButton>
            <span v-if="isLoading && authors.length > 0" class="spinner spinner-sm" />
          </div>
        </template>
      </PageHeroShell>

      <h2 class="sr-only">{{ $t('nav.authors') }}</h2>

      <StateIndicator v-if="error" variant="error" :description="error" @action="fetchAuthors()" />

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

        <template v-else>
          <div class="authors-grid">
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

          <StateIndicator v-if="authors.length === 0 && !hasMore" variant="empty" />

          <LoadMoreSection
            v-if="hasMore"
            :count="authors.length"
            :has-more="hasMore"
            :loading="isLoading || isLoadingMore"
            :error-message="paginationFailed ? t('journal.browse.moreRetryHint') : null"
            :sentinel-ref="setSentinelRef"
            @load-more="loadMore"
          />
        </template>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'AuthorsPage' })

import { ref, computed, onMounted, onUnmounted, onActivated, onDeactivated } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { authorService, type AuthorListItem, ApiError } from '@/api'
import { authorCache, getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import { useForwardedElementRef } from '@/composables/useForwardedElementRef'
import { getFallbackAuthors } from '@/fallbacks/authorsFallback'
import {
  isServiceUnavailableError,
  type PublicPageDataSource,
} from '@/fallbacks/publicPageFallback'
import { ControlButton, PageHeroShell } from '@/components/appearance'
import AuthorCard from '@/components/business/AuthorCard.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { readAuthorCache, tryAuthorCache } from '@/views/authors/authorPageCache'
import {
  type AuthorsCursorState,
  buildAuthorsListParams,
  extractAuthorsCursorState,
  mergeUniqueAuthorsById,
} from '@/views/authors/authorsFeed'

const router = useRouter()

const { t } = useI18n()

const authors = ref<AuthorListItem[]>([])
const isLoading = ref(false)
const isLoadingMore = ref(false)
const error = ref<string | null>(null)
const paginationFailed = ref(false)
const dataSource = ref<PublicPageDataSource>('live')
const refreshFailed = ref(false)

const nextCursor = ref<string | null>(null)
const hasMoreState = ref(false)
const seenCursors = new Set<string>()
const pageSize = 24
const isPageActive = ref(true)

const hasMore = computed(() => hasMoreState.value)
const hasDirectory = computed(() => authors.value.length > 0 || hasMore.value)
const heroBadgeLabel = computed(() =>
  authors.value.length > 0 ? String(authors.value.length) : ''
)

const { elementRef: sentinelRef, setElementRef: setSentinelRef } =
  useForwardedElementRef<HTMLElement>()

let hasPrefetchedAuthorDetailPage = false
let fetchAuthorsController: AbortController | null = null
let directoryGeneration = 0
let resumeRefresh = false
const AUTHORS_LIST_SNAPSHOT_SCOPE = 'authors/list'

function abortFetchAuthors() {
  directoryGeneration++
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

function applyPage(
  items: AuthorListItem[],
  cursor: AuthorsCursorState,
  source: PublicPageDataSource,
  reset = true
) {
  if (reset) seenCursors.clear()
  authors.value = mergeUniqueAuthorsById(reset ? [] : authors.value, items)
  nextCursor.value = cursor.nextCursor
  hasMoreState.value = cursor.hasMore
  if (cursor.hasMore && cursor.nextCursor) seenCursors.add(cursor.nextCursor)
  dataSource.value = source
}

function showRefreshFailure(err?: unknown) {
  if (hasDirectory.value) refreshFailed.value = true
  else error.value = err instanceof ApiError ? err.message : t('common.loadingFailed')
  return false
}

async function previewAuthors(params: object, controller: AbortController) {
  const cached = await readAuthorCache(controller.signal, () => authorCache.getList(params))
  if (!cached || fetchAuthorsController !== controller || !Array.isArray(cached.data)) return
  const cursor = cached.meta?.['next_cursor']
  applyPage(
    cached.data as AuthorListItem[],
    extractAuthorsCursorState({
      next_cursor: typeof cursor === 'string' ? cursor : null,
      has_more: Boolean(cached.meta?.['has_more']),
    }),
    'cached'
  )
}

async function fetchAuthors(reset = true): Promise<boolean> {
  if (!isPageActive.value || isLoading.value || isLoadingMore.value) return false
  const hadData = hasDirectory.value

  if (reset) {
    abortFetchAuthors()
    isLoading.value = true
  } else {
    isLoadingMore.value = true
    paginationFailed.value = false
  }

  error.value = null

  const params = buildAuthorsListParams({
    cursor: reset ? null : nextCursor.value,
    pageSize,
  })
  const controller = new AbortController()
  fetchAuthorsController = controller
  const generation = directoryGeneration
  const preview = reset && !hadData ? previewAuthors(params, controller) : undefined

  try {
    const res = await authorService.listAuthors(params, {
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (controller.signal.aborted) return false

    const cursorState = extractAuthorsCursorState(res)
    if (
      res.has_more &&
      (!cursorState.nextCursor || (!reset && seenCursors.has(cursorState.nextCursor)))
    ) {
      if (reset) {
        // An incomplete first page can be read, but must not displace a usable continuation.
        await preview
        if (controller.signal.aborted) return false
        if (!hasDirectory.value) applyPage(res.items, cursorState, 'live')
        return showRefreshFailure()
      }
      paginationFailed.value = true
      return false
    }
    applyPage(res.items, cursorState, 'live', reset)
    if (reset) {
      refreshFailed.value = false
      paginationFailed.value = false
    }
    void tryAuthorCache(async () => {
      if (reset) {
        await authorCache.setList(params, res.items, res.items.length, undefined, {
          next_cursor: res.next_cursor ?? null,
          has_more: Boolean(res.has_more),
        })
        if (generation !== directoryGeneration) return
      }
      await setPublicSnapshot(AUTHORS_LIST_SNAPSHOT_SCOPE, params, res)
    })

    return true
  } catch (err) {
    if (controller.signal.aborted) return false

    if (!reset) {
      paginationFailed.value = true
      return false
    }

    if (hasDirectory.value) return showRefreshFailure(err)
    // Start both fallback reads within one timeout window, but prefer a usable preview.
    const snapshot = isServiceUnavailableError(err)
      ? readAuthorCache(controller.signal, () =>
          getPublicSnapshot<{
            items: AuthorListItem[]
            next_cursor?: string | null
            has_more?: boolean
          }>(AUTHORS_LIST_SNAPSHOT_SCOPE, params)
        )
      : undefined
    await preview
    if (controller.signal.aborted) return false
    if (hasDirectory.value) return showRefreshFailure(err)

    if (snapshot) {
      const cachedSnapshot = await snapshot
      if (controller.signal.aborted) return false
      const fallbackResult = cachedSnapshot ?? getFallbackAuthors(params)
      const cursorState = extractAuthorsCursorState({
        next_cursor: fallbackResult.next_cursor ?? null,
        has_more: Boolean(fallbackResult.has_more),
      })
      applyPage(fallbackResult.items, cursorState, cachedSnapshot ? 'cached' : 'fallback')
    }
    return showRefreshFailure(err)
  } finally {
    if (fetchAuthorsController === controller) {
      isLoading.value = false
      isLoadingMore.value = false
      fetchAuthorsController = null
    }
  }
}

async function loadMore(): Promise<boolean> {
  if (!hasMore.value) return false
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
  if (
    resumeRefresh ||
    (!hasMore.value && (authors.value.length === 0 || dataSource.value !== 'live'))
  ) {
    resumeRefresh = false
    void fetchAuthors()
  }
})

onDeactivated(() => {
  isPageActive.value = false
  resumeRefresh = isLoading.value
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
