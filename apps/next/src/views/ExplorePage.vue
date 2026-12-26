<template>
  <div class="explore-page">
    <div class="container">
      <PageHeroShell class="explore-hero" bare>
        <template #heading>
          <h1 class="page-hero-shell__title">{{ $t('explore.title') }}</h1>
          <p class="page-hero-shell__subtitle">{{ $t('explore.subtitle') }}</p>
          <span class="sr-only" aria-live="polite">{{ heroBadgeLabel }}</span>
        </template>

        <template #actions>
          <div class="page-actions page-actions--comfortable">
            <ControlButton
              class="search-trigger"
              :aria-label="$t('search.title')"
              @click="goToSearch"
            >
              <template #start>
                <AnimatedIcon name="search" :fallback-icon="Search" size="sm" />
              </template>
              <span class="search-trigger-text">{{ $t('explore.searchAction') }}</span>
              <template #end>
                <kbd class="search-kbd">/</kbd>
              </template>
            </ControlButton>
            <span v-if="isLoading && posts.length > 0" class="spinner spinner-sm" />
          </div>
        </template>
      </PageHeroShell>

      <nav class="explore-filter-tabs" :aria-label="$t('explore.platformFilter')">
        <button
          v-for="filter in editorialFilters"
          :key="filter.id"
          type="button"
          class="explore-filter-tab"
          :class="{ 'explore-filter-tab--active': activeEditorialFilter === filter.id }"
          :aria-pressed="activeEditorialFilter === filter.id"
          @click="activeEditorialFilter = filter.id"
        >
          {{ filter.label }}
        </button>
      </nav>

      <div class="collection-tools">
        <label
          ><span>{{ t('spatial.find') }}</span
          ><input
            v-model="feedSearch"
            type="search"
            maxlength="160"
            :placeholder="t('spatial.findLoaded')"
        /></label>
        <label
          ><span class="sr-only">{{ t('spatial.sort') }}</span
          ><select v-model="feedSort">
            <option value="latest">{{ t('explore.newest') }}</option>
            <option value="popular">{{ t('explore.popular') }}</option>
          </select></label
        >
        <span class="collection-tools__count" aria-live="polite">{{
          t('spatial.matches', { count: filteredVisiblePosts.length })
        }}</span>
        <div class="collection-tools__layouts" :aria-label="t('spatial.arrangement')">
          <button
            v-for="layout in feedLayouts"
            :key="layout"
            type="button"
            :aria-pressed="feedLayout === layout"
            @click="feedLayout = layout"
          >
            {{ t(`spatial.${layout}`) }}
          </button>
        </div>
      </div>

      <StateIndicator
        v-if="error && !isUsingFallback"
        variant="error"
        title-tag="h2"
        :description="error"
        @action="fetchPosts"
      />

      <template v-else>
        <div
          v-if="isLoading && posts.length === 0"
          class="posts-masonry-js"
          :style="{ '--masonry-columns': skeletonColumnCount }"
        >
          <div
            v-for="colIndex in skeletonColumnCount"
            :key="`skeleton-col-${colIndex}`"
            class="masonry-column"
          >
            <PostCardSkeleton v-for="i in skeletonPerColumn" :key="`skeleton-${colIndex}-${i}`" />
          </div>
        </div>

        <template v-else>
          <section v-if="feedLayout === 'wall' && editorialLeadPost" class="explore-editorial-grid">
            <div class="explore-story-stage">
              <button
                type="button"
                class="explore-story explore-story--lead"
                :data-post-id="editorialLeadPost.id"
                @click="goToPost(editorialLeadPost.id, editorialLeadPost.thumbnail_url ?? null)"
              >
                <img
                  :src="resolveEditorialImage(editorialLeadPost)"
                  :alt="editorialLeadPost.title || $t('post.untitled')"
                  fetchpriority="high"
                  @error="handleEditorialImageError(editorialLeadPost)"
                />
                <span class="explore-story__shade" aria-hidden="true" />
                <span class="explore-story__copy">
                  <strong>{{ editorialLeadPost.title || $t('post.untitled') }}</strong>
                  <small>{{ formatEditorialMeta(editorialLeadPost) }}</small>
                </span>
              </button>

              <div class="explore-story-stage__supporting">
                <button
                  v-for="post in editorialSupportPosts"
                  :key="post.id"
                  type="button"
                  class="explore-story explore-story--supporting"
                  :data-post-id="post.id"
                  @click="goToPost(post.id, post.thumbnail_url ?? null)"
                >
                  <img
                    :src="resolveEditorialImage(post)"
                    :alt="post.title || $t('post.untitled')"
                    loading="lazy"
                    @error="handleEditorialImageError(post)"
                  />
                  <span class="explore-story__shade" aria-hidden="true" />
                  <span class="explore-story__copy">
                    <strong>{{ post.title || $t('post.untitled') }}</strong>
                    <small>{{ formatEditorialMeta(post) }}</small>
                  </span>
                </button>
              </div>
            </div>

            <aside class="explore-weekly-rail" :aria-label="$t('explore.weeklyPopular')">
              <h2>{{ $t('explore.weeklyPopular') }}</h2>
              <ol>
                <li v-for="(post, index) in editorialRailPosts" :key="post.id">
                  <button
                    type="button"
                    :data-post-id="post.id"
                    @click="goToPost(post.id, post.thumbnail_url ?? null)"
                  >
                    <span>{{ String(index + 1).padStart(2, '0') }}</span>
                    <strong>{{ post.title || $t('post.untitled') }}</strong>
                  </button>
                </li>
              </ol>
            </aside>
          </section>

          <StateIndicator v-if="filteredVisiblePosts.length === 0" variant="empty" title-tag="h2" />

          <section
            v-if="feedLayout === 'wall' && masonryVisiblePosts.length > 0"
            class="explore-archive"
          >
            <h2>{{ $t('explore.moreStories') }}</h2>
            <div
              ref="masonryContainerRef"
              class="posts-masonry-js"
              :style="{ '--masonry-columns': columnCount }"
            >
              <div v-for="(column, colIndex) in columns" :key="colIndex" class="masonry-column">
                <PostCard
                  v-for="post in column"
                  :key="post.id"
                  :post="post"
                  image-fit="cover"
                  :prefer-original-image="true"
                  @click="goToPost"
                />
              </div>
            </div>
          </section>

          <TransitionGroup
            v-if="feedLayout !== 'wall'"
            name="collection-feed"
            tag="div"
            class="collection-feed"
            :class="`collection-feed--${feedLayout}`"
          >
            <div
              v-for="post in filteredVisiblePosts"
              :key="post.id"
              :data-post-id="post.id"
              tabindex="-1"
            >
              <PostCard
                :post="post"
                image-fit="cover"
                :prefer-original-image="true"
                @click="goToPost"
              />
            </div>
          </TransitionGroup>

          <LoadMoreSection
            v-if="posts.length > 0"
            :count="visiblePosts.length"
            :total="loadMoreTotal"
            :has-more="hasMoreForUi"
            :loading="isLoadingMore"
            :error-message="paginationFailed ? t('journal.browse.moreRetryHint') : null"
            :sentinel-ref="setSentinelRef"
            @load-more="loadMore"
          />
        </template>
      </template>
    </div>

    <NextPostFab
      container-selector=".explore-page"
      card-selector=".collection-feed > *, .explore-story, .explore-weekly-rail button, .masonry-column > *"
    />
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'ExplorePage' })

import {
  ref,
  shallowReactive,
  computed,
  onMounted,
  onBeforeUnmount,
  onActivated,
  onDeactivated,
  onRenderTracked,
  onRenderTriggered,
  watch,
  watchPostEffect,
  watchSyncEffect,
  nextTick,
  onWatcherCleanup,
  useTemplateRef,
} from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { readBrowseState, feedLayouts, type FeedSource } from '@/utils/browseState'
import { useI18n } from 'vue-i18n'
import { Search } from '@lucide/vue'
import { ApiError } from '@/api/client'
import { postService, type PostListItem } from '@/api/postService'
import { getPublicPostList } from '@/utils/cache'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import { useProgressiveRender } from '@/composables/useProgressiveRender'
import { useMasonryColumns } from '@/composables/useMasonryColumns'
import { useForwardedElementRef } from '@/composables/useForwardedElementRef'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import { throttleRAF } from '@/utils/performance'
import { createResizeObserver } from '@/utils/modernAPIs'
import {
  extractMediaIdFromUrl,
  getMediaStreamUrl,
  getMediaThumbnailUrl,
  normalizeMediaKind,
} from '@/utils/mediaOptimizer'
import { storePostNavigationContext } from '@/utils/postNavigation'
import { cachePostThumbnailPreview } from '@/utils/thumbnailPresentation'
import type { PublicPageDataSource } from '@/fallbacks/publicPageFallback'
import {
  buildExploreListParams,
  extractExploreCursorState,
  mergeUniquePostsById,
} from '@/views/explore/exploreFeed'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import PostCard from '@/components/business/PostCard.vue'
import PostCardSkeleton from '@/components/business/PostCardSkeleton.vue'
import { resolveOriginalImageStream } from '@/components/business/post-card/postCardMediaQuality'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import NextPostFab from '@/components/ui/NextPostFab.vue'
import { ControlButton, PageHeroShell } from '@/components/appearance'

const router = useRouter()
const route = useRoute()
const browse = computed(() => readBrowseState(route.query))
function updateBrowse(key: string, value: string) {
  void router.replace({ query: { ...route.query, [key]: value || undefined } })
}
const feedLayout = computed({
  get: () => browse.value.layout,
  set: (value) => updateBrowse('layout', value),
})
const feedSearch = computed({ get: () => browse.value.q, set: (value) => updateBrowse('q', value) })
const feedSort = computed({
  get: () => browse.value.sort,
  set: (value) => updateBrowse('sort', value),
})
let returnPostId: string | null = null
const { t, locale } = useI18n()
const renderDebugEnabled =
  import.meta.env.DEV &&
  typeof window !== 'undefined' &&
  (window as Window & { __MOMI_RENDER_DEBUG__?: boolean }).__MOMI_RENDER_DEBUG__ === true

if (renderDebugEnabled) {
  onRenderTracked((event) => {
    console.debug('[render:tracked][ExplorePage]', event.type, String(event.key))
  })

  onRenderTriggered((event) => {
    console.debug('[render:triggered][ExplorePage]', event.type, String(event.key))
  })
}

const posts = ref<PostListItem[]>([])
const isLoading = ref(false)
const isLoadingMore = ref(false)
const paginationFailed = ref(false)
const errorState = ref<{ kind: 'generic' } | { kind: 'api'; message: string } | null>(null)
const error = computed(() => {
  const currentError = errorState.value
  if (!currentError) return null
  return currentError.kind === 'generic' ? t('common.error') : currentError.message
})
const dataSource = ref<PublicPageDataSource>('live')
const isUsingFallback = computed(() => dataSource.value === 'fallback')
const nextCursor = ref<string | null>(null)
const hasMoreFromCursor = ref(false)
const seenCursors = new Set<string>()

const total = ref(0)
let fetchPostsToken = 0
let fetchPostsController: AbortController | null = null
let retryResetOnActivation = false
let exploreFallbackModulePromise: Promise<typeof import('@/fallbacks/exploreFallback')> | null =
  null
let publicFallbackModulePromise: Promise<typeof import('@/fallbacks/publicPageFallback')> | null =
  null

const isMobile = typeof window !== 'undefined' && window.innerWidth < 768
const pageSize = usePreferredPageSize({
  fallback: isMobile ? 8 : 24,
  min: 8,
  max: 50,
  mobileCap: 12,
})

const masonryContainerRef = useTemplateRef<HTMLElement>('masonryContainerRef')

const {
  columns,
  columnCount,
  distributePosts,
  distributePostsRoundRobin,
  getColumnWidth,
  initColumns,
} = useMasonryColumns({
  initialColumnCount: calculateColumnCount(),
})

const hasKnownTotal = computed(() => false)
const hasMore = computed(() => hasMoreFromCursor.value)

const skeletonColumnCount = computed(() => columnCount.value)
const skeletonPerColumn = computed(() => Math.ceil(12 / skeletonColumnCount.value))

const { elementRef: sentinelRef, setElementRef: setSentinelRef } =
  useForwardedElementRef<HTMLElement>()

const initialRenderCount = computed(() =>
  isMobile ? Math.min(pageSize.value, 6) : Math.min(pageSize.value, 18)
)
const progressiveBatchSize = computed(() => Math.min(pageSize.value, 12))
type ExploreEditorialFilter = FeedSource

const EDITORIAL_IMAGE_FALLBACK =
  '/snapshot-media/home/hero-spotlight-f2e0f8f6-0434-4e37-874e-bb9b506585bf.webp'
const activeEditorialFilter = computed({
  get: () => browse.value.source,
  set: (value) => updateBrowse('source', value),
})
const editorialImages = shallowReactive(new Map<string, { key: string; candidates: string[] }>())
const editorialFilters = computed<Array<{ id: ExploreEditorialFilter; label: string }>>(() => [
  { id: 'latest', label: t('spatial.all') },
  { id: 'youtube', label: 'YouTube' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'x', label: 'X' },
])
function popularity(post: PostListItem) {
  return (post.like_count ?? 0) + (post.view_count ?? 0) * 0.02
}

const filteredLoadedPosts = computed(() => {
  const query = feedSearch.value.trim().toLocaleLowerCase()
  const filter = activeEditorialFilter.value
  const items = posts.value.filter((post) => {
    if (filter !== 'latest') {
      const platform = post.platform?.toLowerCase()
      if ((platform === 'twitter' ? 'x' : platform) !== filter) return false
    }
    return (
      !query || `${post.title ?? ''} ${post.author_name ?? ''}`.toLocaleLowerCase().includes(query)
    )
  })
  if (feedSort.value === 'popular')
    items.sort((left, right) => popularity(right) - popularity(left))
  return items
})
const {
  visibleItems: visiblePosts,
  hasMoreToRender,
  revealNextBatch,
} = useProgressiveRender(filteredLoadedPosts, {
  initialCount: initialRenderCount,
  batchSize: progressiveBatchSize,
})

const filteredVisiblePosts = visiblePosts
const editorialLeadPost = computed(() => filteredVisiblePosts.value[0] ?? null)
const editorialSupportPosts = computed(() => filteredVisiblePosts.value.slice(1, 3))
const editorialRailPosts = computed(() => filteredVisiblePosts.value.slice(3, 7))
const masonryVisiblePosts = computed(() => filteredVisiblePosts.value.slice(7))

watch(
  () =>
    feedLayout.value === 'wall'
      ? filteredVisiblePosts.value
          .slice(0, 3)
          .map((post) => ({ post, key: getEditorialImageResolutionKey(post) }))
      : [],
  (editorialPosts) => {
    for (const id of editorialImages.keys()) {
      if (!editorialPosts.some(({ post }) => post.id === id)) editorialImages.delete(id)
    }
    for (const { post, key } of editorialPosts) void resolveEditorialImageSource(post, key)
  },
  { immediate: true }
)

let renderedMasonryPosts: PostListItem[] = []
const isActive = ref(true)

const hasMoreForUi = computed(() => hasMore.value || hasMoreToRender.value)
const heroBadgeLabel = computed(() => {
  if (visiblePosts.value.length > 0) {
    return `${visiblePosts.value.length} ${t('search.tab.posts')}`
  }

  return t('search.tab.posts')
})
const loadMoreTotal = computed(() =>
  hasKnownTotal.value
    ? total.value
    : Math.max(
        visiblePosts.value.length,
        posts.value.length + (hasMore.value ? pageSize.value : 0),
        1
      )
)

const onGlobalKeydown = (event: KeyboardEvent) => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return

  const target = event.target as HTMLElement | null
  const tagName = target?.tagName?.toLowerCase()
  const isEditable =
    tagName === 'input' ||
    tagName === 'textarea' ||
    (target instanceof HTMLElement && target.isContentEditable)
  if (isEditable) return

  event.preventDefault()
  goToSearch()
}

function goToPost(postId: string, thumbnailSrc: string | null) {
  returnPostId = postId
  storePostNavigationContext(filteredLoadedPosts.value, postId, 'explore')
  cachePostThumbnailPreview(postId, thumbnailSrc)
  router.push(`/post/${postId}`)
}

function goToSearch() {
  router.push({ name: 'search' })
}

function getEditorialImageResolutionKey(post: PostListItem): string {
  return JSON.stringify([post.thumbnail_url, normalizeMediaKind(post.media_type)])
}

function resolveEditorialImage(post: PostListItem): string {
  return editorialImages.get(post.id)?.candidates[0] ?? EDITORIAL_IMAGE_FALLBACK
}

async function resolveEditorialImageSource(post: PostListItem, key: string): Promise<void> {
  if (editorialImages.get(post.id)?.key === key) return
  const thumbnailUrl = post.thumbnail_url
  const mediaId = extractMediaIdFromUrl(thumbnailUrl)
  const kind = normalizeMediaKind(post.media_type)
  const poster = mediaId ? getMediaThumbnailUrl(mediaId, 'large') : thumbnailUrl
  const candidates = poster ? [poster] : []
  if (mediaId && kind === 'image') candidates.unshift(getMediaStreamUrl(mediaId))
  const entry = shallowReactive({ key, candidates })
  editorialImages.set(post.id, entry)
  if (!mediaId || !thumbnailUrl || kind !== 'unknown') return

  const stream = await resolveOriginalImageStream(thumbnailUrl)
  if (stream && editorialImages.get(post.id) === entry) {
    entry.candidates = [stream, ...entry.candidates]
  }
}

function handleEditorialImageError(post: PostListItem): void {
  const entry = editorialImages.get(post.id)
  if (!entry?.candidates.length) return
  entry.candidates = entry.candidates.slice(1)
}

function formatEditorialMeta(post: PostListItem): string {
  const source = post.author_name || post.platform
  if (!post.published_at) return source

  const timestamp = Date.parse(post.published_at)
  if (!Number.isFinite(timestamp)) return source

  const date = new Intl.DateTimeFormat(locale.value, {
    month: 'short',
    day: 'numeric',
  }).format(new Date(timestamp))
  return `${source} · ${date}`
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError'
}

function canContinueFromCursor(next: string | null, hasMore: boolean): boolean {
  return !hasMore || Boolean(next?.trim() && !seenCursors.has(next))
}

function rememberCursor(next: string | null, hasMore: boolean): void {
  if (hasMore && next?.trim()) {
    seenCursors.add(next)
  }
}

function abortFetchPostsRequest() {
  fetchPostsController?.abort()
  fetchPostsController = null
}

function loadExploreFallbackModule() {
  if (!exploreFallbackModulePromise) {
    exploreFallbackModulePromise = import('@/fallbacks/exploreFallback')
  }

  return exploreFallbackModulePromise
}

function loadPublicFallbackModule() {
  if (!publicFallbackModulePromise) {
    publicFallbackModulePromise = import('@/fallbacks/publicPageFallback')
  }

  return publicFallbackModulePromise
}

async function fetchPosts(reset = true, controller = new AbortController()) {
  if (!reset && (isLoadingMore.value || isLoading.value)) return false

  const requestToken = ++fetchPostsToken
  const hadData = posts.value.length > 0
  const requestSignal = controller.signal

  if (reset) {
    abortFetchPostsRequest()
  }
  fetchPostsController = controller

  if (reset) {
    isLoading.value = true
    isLoadingMore.value = false
    paginationFailed.value = false
    total.value = 0
    nextCursor.value = null
    hasMoreFromCursor.value = false
    seenCursors.clear()
    if (!hadData) {
      posts.value = []
    }
  } else {
    isLoadingMore.value = true
    paginationFailed.value = false
  }

  errorState.value = null

  try {
    const requestParams = buildExploreListParams({
      cursor: reset ? null : nextCursor.value,
      pageSize: pageSize.value,
    })
    const result = await getPublicPostList(
      requestParams,
      (params, config) => postService.listPosts(params, { ...config, skipErrorToast: true }),
      { signal: requestSignal }
    )
    const items = result.data as PostListItem[]
    const meta = result.meta ?? {}
    const cursorState = extractExploreCursorState({
      next_cursor:
        typeof meta['next_cursor'] === 'string' || meta['next_cursor'] === null
          ? (meta['next_cursor'] as string | null)
          : null,
      has_more: Boolean(meta['has_more']),
    })
    const responseHasMore = Boolean(meta['has_more'])

    if (requestSignal?.aborted || requestToken !== fetchPostsToken) {
      return false
    }
    if (!reset && !canContinueFromCursor(cursorState.nextCursor, responseHasMore)) {
      paginationFailed.value = true
      return false
    }

    dataSource.value = result.source === 'network' ? 'live' : 'cached'
    total.value = result.total

    if (reset) {
      posts.value = items
    } else {
      posts.value = mergeUniquePostsById(posts.value, items)
    }
    nextCursor.value = cursorState.nextCursor
    hasMoreFromCursor.value = cursorState.hasMore
    rememberCursor(cursorState.nextCursor, cursorState.hasMore)

    await nextTick()
    if (requestSignal?.aborted || requestToken !== fetchPostsToken) {
      return false
    }
    applyVisiblePosts(reset)

    return true
  } catch (err) {
    if (requestSignal?.aborted || isAbortError(err) || requestToken !== fetchPostsToken) {
      return false
    }

    const publicFallbackModule = await loadPublicFallbackModule()
    if (requestSignal?.aborted || requestToken !== fetchPostsToken) {
      return false
    }
    if (publicFallbackModule.isServiceUnavailableError(err)) {
      const { getFallbackExplorePosts } = await loadExploreFallbackModule()
      if (requestSignal?.aborted || requestToken !== fetchPostsToken) {
        return false
      }
      const fallbackResult = getFallbackExplorePosts({
        cursor: reset ? null : nextCursor.value,
        limit: pageSize.value,
      })
      const fallbackCursorState = extractExploreCursorState(fallbackResult)
      const fallbackHasMore = Boolean(fallbackResult.has_more)

      if (!reset && !canContinueFromCursor(fallbackCursorState.nextCursor, fallbackHasMore)) {
        paginationFailed.value = true
        return false
      }

      dataSource.value = 'fallback'
      errorState.value = null

      if (reset) {
        posts.value = fallbackResult.items
      } else {
        posts.value = mergeUniquePostsById(posts.value, fallbackResult.items)
      }
      nextCursor.value = fallbackCursorState.nextCursor
      hasMoreFromCursor.value = fallbackCursorState.hasMore
      rememberCursor(fallbackCursorState.nextCursor, fallbackCursorState.hasMore)

      await nextTick()
      if (requestSignal?.aborted || requestToken !== fetchPostsToken) {
        return false
      }
      applyVisiblePosts(reset)
      return true
    }

    if (!reset) {
      paginationFailed.value = true
    } else if (posts.value.length === 0) {
      errorState.value =
        err instanceof ApiError ? { kind: 'api', message: err.message } : { kind: 'generic' }
    }

    return false
  } finally {
    if (requestToken === fetchPostsToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (fetchPostsController === controller) {
        fetchPostsController = null
      }
    }
  }
}

async function loadMore(): Promise<boolean> {
  if (hasMoreToRender.value) {
    revealNextBatch()
    await nextTick()
    applyVisiblePosts(false)
    return true
  }

  if (!hasMore.value || isLoading.value || isLoadingMore.value) return false

  const requestRoute = router.currentRoute.value
  const request = fetchPosts(false)
  const requestToken = fetchPostsToken
  const ok = await request
  if (
    ok &&
    isActive.value &&
    requestToken === fetchPostsToken &&
    requestRoute === router.currentRoute.value &&
    hasMoreToRender.value
  ) {
    revealNextBatch()
    await nextTick()
    if (
      isActive.value &&
      requestToken === fetchPostsToken &&
      requestRoute === router.currentRoute.value
    ) {
      applyVisiblePosts(false)
    }
  }
  return ok
}

useInfiniteScroll(sentinelRef, loadMore, {
  rootMargin: '800px',
  enabled: () =>
    isActive.value &&
    hasMoreForUi.value &&
    !isLoading.value &&
    !isLoadingMore.value &&
    !paginationFailed.value,
})

function calculateColumnCount(): number {
  if (typeof window === 'undefined') return 4
  const width = window.innerWidth

  if (width < 768) return 1
  if (width < 1024) return 2
  if (width < 1440) return 3
  if (width < 1920) return 4
  return 5
}

function applyVisiblePosts(reset = false) {
  const current = masonryVisiblePosts.value
  const newColumnCount = calculateColumnCount()
  const rebuild =
    reset ||
    newColumnCount !== columnCount.value ||
    !renderedMasonryPosts.every((post, index) => current[index] === post)

  if (rebuild) {
    columnCount.value = newColumnCount
    initColumns()
  }

  const startIndex = rebuild ? 0 : renderedMasonryPosts.length
  const items = startIndex === 0 ? current : current.slice(startIndex)
  if (items.length > 0) {
    if (newColumnCount === 1) {
      distributePostsRoundRobin(items, startIndex)
    } else {
      const containerWidth = masonryContainerRef.value?.clientWidth || 1200
      distributePosts(items, getColumnWidth(containerWidth), true)
    }
  }
  renderedMasonryPosts = current
}

let resizeObserver: ResizeObserver | null = null
let observedResizeElement: HTMLElement | null = null

const handleContainerResize = throttleRAF(() => {
  if (calculateColumnCount() !== columnCount.value) applyVisiblePosts(true)
})

function detachResizeObserver() {
  resizeObserver?.disconnect()
  resizeObserver = null
  observedResizeElement = null
}
function attachGlobalListeners() {
  window.addEventListener('keydown', onGlobalKeydown)
}

function detachGlobalListeners() {
  window.removeEventListener('keydown', onGlobalKeydown)
}

function attachResizeObserver(el: HTMLElement) {
  if (observedResizeElement === el && resizeObserver) return

  detachResizeObserver()

  observedResizeElement = el
  resizeObserver = createResizeObserver(handleContainerResize)
  resizeObserver?.observe(el)
}

watch(pageSize, () => {
  const controller = new AbortController()
  onWatcherCleanup(() => controller.abort())
  if (posts.value.length === 0 && !isLoading.value) return
  void fetchPosts(true, controller)
})

watch([activeEditorialFilter, feedSearch, feedSort, feedLayout], async () => {
  await nextTick()
  applyVisiblePosts(true)
})

watchSyncEffect(() => {
  errorState.value = null
})

onMounted(() => {
  initColumns()

  if (posts.value.length === 0) {
    fetchPosts()
  } else {
    nextTick(() => {
      applyVisiblePosts(true)
    })
  }

  attachGlobalListeners()
  if (masonryContainerRef.value) {
    attachResizeObserver(masonryContainerRef.value)
  }
})

watchPostEffect(() => {
  const el = masonryContainerRef.value
  if (!el || !isActive.value) {
    detachResizeObserver()
    return
  }
  attachResizeObserver(el)
})
onActivated(() => {
  if (returnPostId)
    void nextTick(() => {
      const element = Array.from(
        document.querySelectorAll<HTMLElement>('button[data-post-id]')
      ).find((node) => node.dataset['postId'] === returnPostId)
      element?.focus({ preventScroll: true })
      returnPostId = null
    })
  isActive.value = true
  if (retryResetOnActivation) {
    retryResetOnActivation = false
    void fetchPosts()
  }
  attachGlobalListeners()
  if (masonryContainerRef.value) {
    attachResizeObserver(masonryContainerRef.value)
  }
})

onDeactivated(() => {
  retryResetOnActivation = isLoading.value
  isActive.value = false
  abortFetchPostsRequest()
  fetchPostsToken += 1
  isLoading.value = false
  isLoadingMore.value = false
  detachGlobalListeners()
  detachResizeObserver()
  handleContainerResize.cancel?.()
})

onBeforeUnmount(() => {
  editorialImages.clear()
  isActive.value = false
  abortFetchPostsRequest()
  fetchPostsToken += 1
  isLoading.value = false
  isLoadingMore.value = false
  detachGlobalListeners()
  detachResizeObserver()
  handleContainerResize.cancel?.()
})
</script>

<style scoped src="../styles/page-systems/explore-page-view.css"></style>
