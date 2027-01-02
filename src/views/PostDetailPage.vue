<template>
  <div class="post-detail-page">
    <button type="button" class="post-back-fab" :aria-label="t('common.back')" @click="goBack">
      <svg class="post-back-fab__ring" viewBox="0 0 36 36" aria-hidden="true">
        <circle
          class="post-back-fab__ring-bg"
          cx="18"
          cy="18"
          r="16"
          fill="none"
          stroke-width="2"
        />
        <circle
          class="post-back-fab__ring-indicator"
          cx="18"
          cy="18"
          r="16"
          fill="none"
          stroke-width="2.5"
          :stroke-dasharray="backCircumference"
          :stroke-dashoffset="backDashOffset"
          transform="rotate(-90 18 18)"
        />
      </svg>
      <span class="post-back-fab__icon">
        <AnimatedIcon name="explore" :fallback-icon="ArrowLeft" size="md" />
      </span>
      <span class="post-back-fab__pulse" />
    </button>

    <section ref="stageRef" class="post-stage" @wheel="handleWheel">
      <StateIndicator
        v-if="error && !isUsingFallback"
        variant="error"
        :description="error.message ?? t('common.error')"
        @action="retryPost"
      />

      <div v-else-if="isLoading" class="post-shell post-shell--skeleton">
        <div class="post-media">
          <div class="media-viewer">
            <div class="media-skeleton skeleton" />
          </div>
        </div>
        <aside class="post-panel">
          <Skeleton width="70%" height="32px" />
          <Skeleton width="40%" height="20px" />
          <Skeleton height="100px" />
        </aside>
      </div>

      <template v-else-if="post">
        <div class="post-shell" :class="peekDirection ? `is-peeking-${peekDirection}` : undefined">
          <div class="post-media">
            <div
              v-if="post.media_files && post.media_files.length > 0"
              class="media-viewer"
              :style="activeMediaViewerStyle"
            >
              <button
                v-if="showMediaNavButtons"
                type="button"
                class="media-nav prev"
                :aria-label="t('common.previous')"
                :disabled="!canGoPrevMedia"
                @click="prevMedia"
              >
                <AnimatedIcon name="explore" :fallback-icon="ChevronLeft" size="md" />
              </button>

              <Transition :name="mediaTransitionName" mode="out-in">
                <div
                  v-if="activeMedia?.file_type === 'image'"
                  :key="`img-${activeMedia.id}`"
                  class="media-item-container media-clickable"
                  @click="openLightbox()"
                >
                  <img
                    v-if="mediaLoadState === 'loading' && placeholderSrc"
                    class="media-placeholder"
                    :src="placeholderSrc"
                    :alt="post?.title || ''"
                    aria-hidden="true"
                  />

                  <div v-if="mediaLoadState === 'error'" class="media-image-error" @click.stop>
                    <p role="alert">{{ t('error.mediaLoadFailed') }}</p>
                    <Button size="sm" @click="retryImage">{{ t('common.retry') }}</Button>
                  </div>
                  <img
                    v-else
                    ref="activeImageRef"
                    class="media-viewer-item"
                    :class="{ 'is-loaded': mediaLoadState === 'loaded' }"
                    :src="activeImageSrc"
                    :srcset="activeImageSrcset || undefined"
                    :sizes="detailMediaImageSizes"
                    :alt="post?.title || ''"
                    :width="activeMedia.width || undefined"
                    :height="activeMedia.height || undefined"
                    decoding="async"
                    loading="eager"
                    :fetchpriority="activeMediaIndex === 0 || linkedMediaId ? 'high' : 'auto'"
                    @load="onMediaLoad"
                    @error="onImageError"
                  />
                  <span
                    v-if="mediaLoadState === 'retrying'"
                    class="media-image-retry"
                    role="status"
                  >
                    {{ t('common.loading') }}
                  </span>
                </div>
                <div
                  v-else-if="activeMedia?.file_type === 'video' && activeMedia.id"
                  :key="`video-${activeMedia.id}`"
                  class="media-item-container media-item-container--viewer"
                >
                  <VideoPlayer
                    class="media-viewer-item is-loaded"
                    :src="activeVideoSrc"
                    v-bind="videoPlayback(activeMedia.id)"
                    :poster="activeVideoPoster"
                    :style="activeMediaElementStyle"
                    playsinline
                    preload="none"
                    :suspended="isLightboxOpen"
                    :subtitles="activeMedia.subtitles ?? null"
                    @ready="onMediaLoad"
                  />
                </div>
                <div
                  v-else
                  :key="`fallback-${activeMedia?.id ?? activeMediaIndex}`"
                  class="media-item-container"
                >
                  <div class="media-skeleton skeleton" />
                </div>
              </Transition>

              <!-- Keep the focus return target mounted while the selected media changes. -->
              <button
                v-if="
                  activeMedia?.file_type === 'image' ||
                  (activeMedia?.file_type === 'video' && activeMedia.id)
                "
                ref="expandImageRef"
                type="button"
                class="media-viewer-expand"
                :class="{ 'media-viewer-expand--video': activeMedia.file_type === 'video' }"
                :aria-label="t('common.clickToEnlarge')"
                @click.stop="openLightbox()"
              >
                <AnimatedIcon name="explore" :fallback-icon="Maximize2" size="sm" />
              </button>
              <button
                v-if="showMediaNavButtons"
                type="button"
                class="media-nav next"
                :aria-label="t('common.next')"
                :disabled="!canGoNextMedia"
                @click="nextMedia"
              >
                <AnimatedIcon name="explore" :fallback-icon="ChevronRight" size="md" />
              </button>
            </div>

            <div v-else-if="isMediaPending" class="media-viewer">
              <div class="media-skeleton skeleton" />
            </div>

            <div v-else-if="fallbackVideoSrc" class="media-viewer">
              <VideoPlayer
                :key="post.id"
                class="media-viewer-item is-loaded"
                :src="fallbackVideoSrc"
                :poster="fallbackThumbnailUrl || undefined"
                :subtitles="post.subtitles ?? null"
                :suspended="isLightboxOpen"
                playsinline
                preload="none"
              />
            </div>

            <div v-else class="post-media-empty">
              <ThumbnailImage
                :key="post.id"
                class="post-image"
                :src="fallbackThumbnailUrl"
                size="large"
                responsive
                :sizes="detailMediaImageSizes"
                :alt="post.title || ''"
                width="1280"
                height="720"
                loading="eager"
                fetch-priority="high"
              >
                <template #fallback>
                  <div v-if="textOnlyPostText" class="post-media-text-only">
                    <p class="post-media-text-only__content">{{ textOnlyPostText }}</p>
                  </div>
                  <div v-else-if="!detailFetched" class="post-image skeleton" />
                  <p v-else class="post-media-text-only" role="status">
                    {{ t(fallbackThumbnailUrl ? 'error.mediaLoadFailed' : 'post.noMedia') }}
                  </p>
                </template>
              </ThumbnailImage>
            </div>
          </div>

          <aside class="post-panel">
            <header class="post-header">
              <h1
                v-if="detailTitle"
                class="post-title"
                :class="{ 'post-title--long': detailTitle.length > 140 }"
              >
                {{ detailTitle }}
              </h1>
              <p class="post-meta">
                {{ t('post.by') }}
                <button
                  type="button"
                  class="author-link"
                  @click="post?.author_id && goToAuthor(post.author_id)"
                >
                  {{ post?.author_name || '' }}
                </button>
                <span v-if="publishedMeta" class="post-date">· {{ publishedMeta }}</span>
              </p>
              <div class="post-stats">
                <span class="post-stat">
                  <AnimatedIcon name="explore" :fallback-icon="Eye" size="sm" />
                  {{ post?.view_count ?? 0 }} {{ t('post.views') }}
                </span>
                <span class="post-stat">
                  <AnimatedIcon name="heart" :fallback-icon="Heart" size="sm" />
                  {{ post?.like_count ?? 0 }} {{ t('post.likes') }}
                </span>
              </div>
            </header>

            <div v-if="detailDescription" class="post-description-block">
              <p class="post-description post-description--clamped">{{ detailDescription }}</p>
              <button
                v-if="shouldShowReadFullText"
                type="button"
                class="post-description-more"
                @click="openTextModal"
              >
                {{ t('post.readFullText') }}
              </button>
            </div>

            <div v-if="shouldShowThumbnailRail" ref="thumbnailRail" class="media-thumbnails">
              <template v-if="hasMultipleMedia">
                <button
                  v-for="(media, idx) in post?.media_files ?? []"
                  :key="media.id"
                  type="button"
                  class="thumbnail-btn"
                  :class="{ active: idx === activeMediaIndex }"
                  :aria-label="
                    t(media.file_type === 'video' ? 'media.videoPosition' : 'media.imagePosition', {
                      index: idx + 1,
                      total: mediaCount,
                    })
                  "
                  :aria-pressed="idx === activeMediaIndex"
                  @click="selectMedia(idx)"
                >
                  <ThumbnailImage
                    class="thumbnail-img"
                    :src="getMediaThumbnailUrl(media.id, 'small')"
                    size="small"
                    width="72"
                    height="72"
                  >
                    <template #fallback>
                      <span class="thumbnail-fallback" aria-hidden="true">
                        <Video v-if="media.file_type === 'video'" />
                        <ImageIcon v-else />
                        {{ idx + 1 }}
                      </span>
                    </template>
                  </ThumbnailImage>
                </button>
              </template>
              <template v-else>
                <div
                  v-for="placeholderIndex in thumbnailPlaceholderCount"
                  :key="`thumb-placeholder-${placeholderIndex}`"
                  class="thumbnail-btn thumbnail-btn--placeholder"
                  aria-hidden="true"
                >
                  <div class="thumbnail-img skeleton" />
                </div>
              </template>
            </div>

            <div class="post-actions">
              <Suspense>
                <template #default>
                  <PostActionStrip
                    :post-id="postId"
                    :share-media="hasMultipleMedia ? activeMedia : null"
                    :subtitles-available="subtitlesAvailable"
                    :external-links="post?.external_links"
                  />
                </template>
                <template #fallback>
                  <div class="post-actions-placeholder" aria-hidden="true">
                    <span class="post-actions-placeholder__pill skeleton" />
                    <span class="post-actions-placeholder__button skeleton" />
                    <span class="post-actions-placeholder__button skeleton" />
                  </div>
                </template>
              </Suspense>
            </div>
          </aside>
        </div>
      </template>

      <Transition name="fade">
        <div v-if="postNavHint" class="post-nav-hint" :data-direction="postNavHint">
          {{ postNavHint === 'left' ? t('post.swipeAgainNext') : t('post.swipeAgainPrev') }}
        </div>
      </Transition>

      <Transition name="fade">
        <div
          v-if="isTextModalOpen"
          class="post-text-overlay"
          role="dialog"
          aria-modal="true"
          :aria-label="t('post.content')"
          @pointerdown.capture="beginTextModalBackdropGesture"
          @pointerup.capture="validateTextModalBackdropRelease"
          @pointercancel.capture="cancelTextModalBackdropGesture"
          @click="closeTextModalOnBackdrop"
        >
          <div ref="textModalPanelRef" class="post-text-panel" tabindex="-1">
            <header class="post-text-header">
              <h3 class="post-text-title">{{ t('post.content') }}</h3>
              <button type="button" class="post-text-close" @click="closeTextModal">
                {{ t('common.close') }}
              </button>
            </header>
            <div class="post-text-body" tabindex="0" role="region" :aria-label="t('post.content')">
              <p class="post-text-content">{{ detailDescription }}</p>
            </div>
          </div>
        </div>
      </Transition>
    </section>

    <section
      v-if="post && postId && postId !== 'undefined'"
      ref="commentsSectionRef"
      class="post-comments content-auto-xl"
    >
      <CommentList v-if="shouldLoadComments" :post-id="postId" />
      <div v-else class="post-comments__placeholder glass-card">
        <span class="post-comments__placeholder-label">{{ t('comment.title') }}</span>
      </div>
    </section>

    <!-- Media Lightbox -->
    <MediaLightbox
      v-if="post?.media_files?.length"
      v-model:is-open="isLightboxOpen"
      :media-list="post?.media_files ?? []"
      :initial-index="lightboxInitialIndex"
      :video-playback="videoPlayback"
      :alt="post?.title || ''"
      @close="restoreLightboxSelection"
    />
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'PostDetailPage' })

import {
  ref,
  shallowRef,
  computed,
  onMounted,
  watch,
  onUnmounted,
  onActivated,
  onDeactivated,
  useTemplateRef,
  nextTick,
} from 'vue'
import { useRouter, useRoute, type HistoryState } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useDocumentVisibility } from '@vueuse/core'
import {
  createLazyObserver,
  getPreferredScrollBehavior,
  preconnect,
  preloadResource,
  runWhenIdle,
  throttleRAF,
} from '@/utils/performance'
import { formatDate } from '@/utils/date'
import { getContractResourceId } from '@/utils/contractResourceId'
import { matchesPublicId } from '@/types/publicId'
import { notificationDetailReady } from '@/router/notificationDetail'
import { explorePostNavigation } from '@/features/journal/exploreReturnState'
import { favoritePostNavigation } from '@/features/journal/favoriteReturnState'
import { getLinkedCommentId, scrollToLinkedComment } from '@/router/commentAnchor'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Eye,
  Heart,
  Image as ImageIcon,
  Maximize2,
  Video,
} from '@lucide/vue'
import { useAuthStore, useSettingsStore } from '@/stores'
import { backOrReplace } from '@/router/backEntry'
import { useI18n } from 'vue-i18n'
import { useFocusTrap } from '@/composables/useFocusTrap'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'
import { postService, type PostDetailResponse, ApiError } from '@/api'
import {
  getMediaStreamUrl,
  getMediaThumbnailSrcset,
  getMediaThumbnailUrl,
  resolveMediaSources,
} from '@/utils/mediaOptimizer'
import { revealActiveThumbnail } from '@/utils/mediaGallery'
import { createResizeObserver, shouldPrefetch } from '@/utils/modernAPIs'
import { postMediaLinkOpened } from '@/utils/postMediaLink'
import { shouldUseStalePostDetailOnError, useCachedPost } from '@/composables/useCachedPosts'
import { trackPostView } from '@/composables/useViewTracking'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
} from '@/services/authSessionScope'
import {
  getPostNavigationContext,
  getPostNavigationSummary,
  updatePostNavigationIndex,
} from '@/utils/postNavigation'
import { buildFallbackPostDetail, getFallbackPostDetailById } from '@/fallbacks/postFallback'
import {
  isServiceUnavailableError,
  type PublicPageDataSource,
} from '@/fallbacks/publicPageFallback'
import { resolveThumbnailSrc, resolveThumbnailSrcset } from '@/utils/thumbnailPresentation'
import { optionalSessionStorage } from '@/utils/optionalStorage'
import { reportClientError } from '@/utils/clientReporter'
import Button from '@/components/ui/Button.vue'
import ThumbnailImage from '@/components/ui/ThumbnailImage.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import VideoPlayer from '@/components/ui/VideoPlayer.vue'
import { defineAsyncComponent } from 'vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import { applyPageMeta } from '@/utils/pageMeta'
import { usePostDetailTextModal } from './post-detail/usePostDetailTextModal'
import { usePostVideoPositions } from './post-detail/usePostVideoPositions'
import {
  buildActiveMediaElementStyle,
  buildActiveMediaViewerStyle,
  buildDetailDescription,
  buildPostDetailPageMeta,
  buildPostDetailNotFoundRouteParams,
  buildDetailTitle,
  buildPublishedMeta,
  computePostDetailScrollProgress,
  getThumbnailPlaceholderCount,
  isMediaPending as computeIsMediaPending,
  isPostDetailAbortError,
  normalizePostDetailGallery,
  resolveActiveImageSource,
  resolveActiveImageSrcset,
  resolveAdjacentImagePreloadTargets,
  resolveAutoAdvanceMediaTransition,
  resolveFallbackThumbnailUrl,
  resolveFallbackVideoSource,
  resolvePlaceholderSource,
  resolvePostDetailFallbackCandidate,
  resolvePostDetailFallbackRecoveryFromError,
  resolvePostDetailFetchErrorOutcome,
  resolvePostDetailMediaHintSource,
  resolvePostDetailNavigationRequest,
  resolvePostDetailNavigationTarget,
  resolvePostDetailText,
  resolvePostDetailTouchNavigationDirection,
  resolvePostDetailWheelIntent,
  resolvePostDetailMediaState,
  type PostDetailMediaLike,
  resolveSelectedMediaTransition,
  resolveSteppedMediaTransition,
  shouldIgnorePostDetailInteractionTarget,
  shouldLoadCommentsForViewport,
  shouldShowThumbnailRail as computeShouldShowThumbnailRail,
  type PostDetailAdjacentMediaPreloadTarget,
  type PostDetailMediaTransition,
  type PostDetailNavigationTarget,
} from './post-detail/postDetailModel'

const PostActionStrip = defineAsyncComponent({
  loader: () => import('@/components/business/PostActionStrip.vue'),
})
const CommentList = defineAsyncComponent(() => import('@/components/comment/CommentList.vue'))
const MediaLightbox = defineAsyncComponent({
  loader: () => import('@/components/ui/MediaLightbox.vue'),
  onError(error, retry, fail, attempts) {
    const message = error instanceof Error ? error.message : String(error ?? '')
    const isChunkLoadError =
      /dynamically imported module|chunkloaderror|failed to fetch dynamically imported module/i.test(
        message
      )

    if (isChunkLoadError && attempts <= 1) {
      retry()
      return
    }

    fail()
  },
})

const router = useRouter()
const route = useRoute()
const { t } = useI18n()
const authStore = useAuthStore()
const settingsStore = useSettingsStore()

const { isAuthenticated, isInitialized } = storeToRefs(authStore)
const { settings } = storeToRefs(settingsStore)

const postId = computed(() => (route.name === 'post-detail' ? (route.params['id'] as string) : ''))
const videoPlayback = usePostVideoPositions(postId)
const post = ref<PostDetailResponse | null>(null)
const isLoading = ref(false)
const error = ref<{ message: string | null } | null>(null)
const detailFetched = ref(false)
let postLifetime: AbortController | null = null
const dataSource = ref<PublicPageDataSource>('live')
const isUsingFallback = computed(() => dataSource.value === 'fallback')

const { load: loadCachedPost } = useCachedPost<PostDetailResponse>(postService.getPost, {
  shouldUseStaleOnError: shouldUseStalePostDetailOnError,
})

const activeMediaIndex = ref(0)
const mediaQuery = computed(() => {
  const id = route.query['mediaId']
  return typeof id === 'string' ? id.trim() : ''
})
// Keep a linked item still until the reader makes a choice, even while a summary is refreshing.
const linkedMediaId = ref(mediaQuery.value)
type GalleryMediaIdentity = Pick<PostDetailMediaLike, 'id' | 'file_type'>
const mediaToRestore = shallowRef<
  (GalleryMediaIdentity & { postId: string; query: string }) | null
>(null)
const mediaTransitionName = ref('media-fade')
const mediaLoadState = ref<'loading' | 'loaded' | 'error' | 'retrying'>('loading')
const isRecoveringImage = computed(
  () => mediaLoadState.value === 'error' || mediaLoadState.value === 'retrying'
)
const cachedThumbnailUrl = ref<string | null>(null)
const preloadedImages = ref(new Map<string, string>())
const pendingImages = new Map<string, HTMLImageElement>()
const autoPlayTimer = ref<number | null>(null)
const autoPlayResumeTimer = ref<number | null>(null)
const isAutoPlayPaused = ref(false)
const shouldLoadComments = ref(false)
const allowAdjacentMediaPreload = ref(false)

const stageRef = useTemplateRef<HTMLElement>('stageRef')
const thumbnailRail = useTemplateRef<HTMLElement>('thumbnailRail')
const activeImageRef = useTemplateRef<HTMLImageElement>('activeImageRef')
const expandImageRef = useTemplateRef<HTMLButtonElement>('expandImageRef')
const commentsSectionRef = useTemplateRef<HTMLElement>('commentsSectionRef')
const textModalPanelRef = useTemplateRef<HTMLElement>('textModalPanelRef')
let commentsObserver: IntersectionObserver | null = null
let detachCommentsFallbackListeners: (() => void) | null = null
let stageListenersAttached = false
let isPageActive = false
let clearPendingStageListenerArming: (() => void) | null = null
let cancelIdleStageListenerArming: (() => void) | null = null
let cancelIdlePostViewTracking: (() => void) | null = null

// Back FAB progress (matches BackToTop visual language)
const backScrollProgress = ref(0)
const backRingRadius = 16
const backCircumference = 2 * Math.PI * backRingRadius

const backDashOffset = computed(() => {
  return backCircumference * (1 - backScrollProgress.value)
})

const handleScroll = throttleRAF(() => {
  const scrollTop = window.scrollY || document.documentElement.scrollTop
  backScrollProgress.value = computePostDetailScrollProgress({
    scrollTop,
    scrollHeight: document.documentElement.scrollHeight,
    clientHeight: document.documentElement.clientHeight,
  })
})

const pendingPostSwitch = shallowRef<PostDetailNavigationTarget | null>(null)
const wheelAccumulator = ref(0)
let touchStart: { identifier: number; x: number; y: number } | null = null
const lastWheelTime = ref(0)

const peekDirection = ref<'left' | 'right' | null>(null)
let peekTimer: number | null = null

const pendingPostNav = ref<{
  direction: 1 | -1
  expiresAt: number
  origin: string | number
} | null>(null)
const postNavHint = ref<'left' | 'right' | null>(null)
let postNavHintTimer: number | null = null

const isLightboxOpen = ref(false)
const lightboxInitialIndex = ref(0)
let lightboxOpeningMedia: GalleryMediaIdentity | null = null

const detailTitle = computed(() => buildDetailTitle(post.value))
const detailDescription = computed(() => buildDetailDescription(post.value))

const publishedMeta = computed(() => buildPublishedMeta(post.value, { formatDate, translate: t }))

const {
  isTextModalOpen,
  shouldShowReadFullText,
  openTextModal,
  closeTextModal,
  beginTextModalBackdropGesture,
  validateTextModalBackdropRelease,
  cancelTextModalBackdropGesture,
  closeTextModalOnBackdrop,
  releaseTextModalBindings,
  resumeTextModalBindings,
} = usePostDetailTextModal({
  detailDescription,
  textModalPanelRef,
})

useFocusTrap(textModalPanelRef, isTextModalOpen, {
  autoFocus: false,
  restoreFocus: false,
  onEscape: closeTextModal,
})

const mediaState = computed(() => resolvePostDetailMediaState(post.value, activeMediaIndex.value))
const activeMedia = computed(() => mediaState.value.activeMedia)
const activeImageCandidateIndex = ref(0)
const activeImageCandidates = computed(() => {
  const media = activeMedia.value
  if (!media || media.file_type !== 'image') return []
  const preferred = resolveActiveImageSource(media, { getMediaThumbnailUrl })
  if (!media.stream_url && !media.file_path) return preferred ? [preferred] : []
  return Array.from(
    new Set([
      ...resolveMediaSources({ media_id: media.id, ...media }).imageCandidates,
      ...(media.id ? [getMediaThumbnailUrl(media.id, 'large')] : []),
    ])
  )
})
const activeVideoSrc = computed(() => {
  const media = activeMedia.value
  if (!media?.id) return ''
  return media.stream_url || media.file_path
    ? resolveMediaSources({ media_id: media.id, ...media }).streamUrl || ''
    : getMediaStreamUrl(media.id)
})
const activeVideoPoster = computed(() => {
  const media = activeMedia.value
  if (!media?.id) return undefined
  return media.thumbnail_url || media.thumbnail_path
    ? resolveMediaSources({ media_id: media.id, ...media }).posterUrl || undefined
    : getMediaThumbnailUrl(media.id, 'medium')
})

const detailMediaImageSizes =
  '(min-width: 1100px) 60rem, (min-width: 900px) calc(100vw - 31rem), 100vw'

const fallbackVideoSrc = computed(() => resolveFallbackVideoSource(post.value))
const subtitlesAvailable = computed(() =>
  fallbackVideoSrc.value
    ? Boolean(post.value?.subtitles?.length)
    : mediaState.value.subtitlesAvailable
)
const hasMultipleMedia = computed(() => mediaState.value.hasMultipleMedia)
const mediaCount = computed(() => mediaState.value.mediaCount)
const canGoPrevMedia = computed(() => mediaState.value.canGoPrevMedia)
const canGoNextMedia = computed(() => mediaState.value.canGoNextMedia)
const showMediaNavButtons = computed(() => mediaState.value.showMediaNavButtons)

const isMediaPending = computed(() => computeIsMediaPending(post.value, detailFetched.value))

const textOnlyPostText = computed(() => resolvePostDetailText(post.value))

const isImageSequence = computed(() => mediaState.value.isImageSequence)
const documentVisibility = useDocumentVisibility()
const motionAllowsAutoPlay = ref(false)
const canAutoPlay = computed(
  () =>
    hasMultipleMedia.value &&
    isImageSequence.value &&
    !linkedMediaId.value &&
    !mediaToRestore.value &&
    motionAllowsAutoPlay.value &&
    documentVisibility.value === 'visible' &&
    !isLightboxOpen.value &&
    !isTextModalOpen.value &&
    !isRecoveringImage.value &&
    !isAutoPlayPaused.value
)

const canSwipeNavigate = computed(
  () =>
    settings.value.enableSwipeNavigation &&
    !pendingPostSwitch.value &&
    !isLightboxOpen.value &&
    !isTextModalOpen.value
)

const activeMediaViewerStyle = computed<Record<string, string>>(() =>
  buildActiveMediaViewerStyle(activeMedia.value)
)

const activeMediaElementStyle = computed<Record<string, string>>(() =>
  buildActiveMediaElementStyle(activeMedia.value)
)

const activeImageSrc = computed(
  () => activeImageCandidates.value[activeImageCandidateIndex.value] || ''
)

const activeImageSrcset = computed(() =>
  resolveActiveImageSrcset(activeMedia.value, { getMediaThumbnailSrcset })
)

const fallbackThumbnailUrl = computed(() => resolveFallbackThumbnailUrl(post.value))

const shouldShowThumbnailRail = computed(() =>
  computeShouldShowThumbnailRail(post.value, detailFetched.value)
)

const thumbnailPlaceholderCount = computed(() =>
  getThumbnailPlaceholderCount(post.value?.media_count)
)

function primeImageRequest(url: string | null, srcset?: string | null) {
  if (!url || !postLifetime || !shouldPrefetch()) return

  let resolvedUrl: URL
  try {
    resolvedUrl = new URL(url, document.baseURI)
  } catch {
    return
  }
  if (resolvedUrl.protocol !== 'https:' && resolvedUrl.protocol !== 'http:') return

  const { signal } = postLifetime
  if (resolvedUrl.origin !== window.location.origin) preconnect(resolvedUrl.origin, signal)
  const responsive = srcset ? { srcset, sizes: detailMediaImageSizes } : undefined
  preloadResource(resolvedUrl.href, 'image', signal, responsive)
}

function hintPostMedia() {
  if (isMediaPending.value) return
  if (linkedMediaId.value && !matchesPublicId(linkedMediaId.value, activeMedia.value?.id)) return
  primeImageRequest(
    resolvePostDetailMediaHintSource(
      post.value,
      { getMediaThumbnailUrl, resolveThumbnailSrc },
      activeMediaIndex.value
    ),
    activeMedia.value ? activeImageSrcset.value : resolveThumbnailSrcset(fallbackThumbnailUrl.value)
  )
}

const placeholderSrc = computed(() => {
  return resolvePlaceholderSource({
    activeMedia: activeMedia.value,
    activeMediaIndex: activeMediaIndex.value,
    cachedThumbnailUrl: cachedThumbnailUrl.value,
    preloadedImages: preloadedImages.value,
    getMediaThumbnailUrl,
  })
})

function commitMediaTransition(
  transition: PostDetailMediaTransition | null,
  options: { userInitiated?: boolean } = {}
): boolean {
  if (!transition) return false
  mediaToRestore.value = null
  linkedMediaId.value = ''
  if (pendingPostNav.value) resetStageGestures()
  if (options.userInitiated) {
    pauseAutoPlay()
    allowAdjacentMediaPreload.value = true
  }
  mediaTransitionName.value = transition.mediaTransitionName
  mediaLoadState.value = 'loading'
  activeMediaIndex.value = transition.activeMediaIndex
  return true
}

function selectMedia(index: number) {
  mediaToRestore.value = null
  if (!matchesPublicId(linkedMediaId.value, activeMedia.value?.id)) linkedMediaId.value = ''
  commitMediaTransition(
    resolveSelectedMediaTransition(index, activeMediaIndex.value, mediaCount.value),
    { userInitiated: true }
  )
}

function prevMedia(): boolean {
  return commitMediaTransition(
    resolveSteppedMediaTransition(activeMediaIndex.value, mediaCount.value, -1),
    { userInitiated: true }
  )
}

function nextMedia(): boolean {
  return commitMediaTransition(
    resolveSteppedMediaTransition(activeMediaIndex.value, mediaCount.value, 1),
    { userInitiated: true }
  )
}

function onMediaLoad(event?: Event) {
  if (event && event.currentTarget !== activeImageRef.value) return
  mediaLoadState.value = 'loaded'
  if (event && activeImageRef.value?.currentSrc && activeMedia.value?.id) {
    const key = getMediaThumbnailUrl(activeMedia.value.id, 'medium')
    preloadedImages.value.set(key, activeImageRef.value.currentSrc)
  }

  if (isPageActive && allowAdjacentMediaPreload.value) {
    preloadAdjacentMedia()
  }
}

function onImageError(event: Event) {
  if (event.currentTarget !== activeImageRef.value) return
  if (activeImageCandidateIndex.value + 1 < activeImageCandidates.value.length) {
    activeImageCandidateIndex.value++
    return
  }
  mediaLoadState.value = 'error'
}

function retryImage(event: MouseEvent) {
  if (event.currentTarget === document.activeElement) {
    expandImageRef.value?.focus({ preventScroll: true })
  }
  activeImageCandidateIndex.value = 0
  mediaLoadState.value = 'retrying'
}

function syncAutoPlayMotion() {
  motionAllowsAutoPlay.value = document.body.dataset['motion'] === 'full'
}

function syncAutoPlay() {
  stopAutoPlay()
  if (!isPageActive || !canAutoPlay.value) return
  autoPlayTimer.value = window.setInterval(advanceMedia, 4500)
}

function stopAutoPlay() {
  if (autoPlayTimer.value === null) return
  window.clearInterval(autoPlayTimer.value)
  autoPlayTimer.value = null
}
function resetAutoPlay() {
  stopAutoPlay()
  if (autoPlayResumeTimer.value !== null) window.clearTimeout(autoPlayResumeTimer.value)
  autoPlayResumeTimer.value = null
  isAutoPlayPaused.value = false
}
function scheduleAutoPlayResume() {
  if (!hasMultipleMedia.value || !isImageSequence.value) return
  if (autoPlayResumeTimer.value !== null) window.clearTimeout(autoPlayResumeTimer.value)
  autoPlayResumeTimer.value = window.setTimeout(() => {
    autoPlayResumeTimer.value = null
    isAutoPlayPaused.value = false
  }, 3000)
}

function pauseAutoPlay() {
  if (!hasMultipleMedia.value || !isImageSequence.value) return
  isAutoPlayPaused.value = true
  stopAutoPlay()
  scheduleAutoPlayResume()
}

function advanceMedia() {
  commitMediaTransition(resolveAutoAdvanceMediaTransition(activeMediaIndex.value, mediaCount.value))
}

function preloadAdjacentImage({
  mediaId,
  thumbnailUrl,
  fullSizeUrl,
  shouldPreloadThumbnail,
}: PostDetailAdjacentMediaPreloadTarget) {
  if (!shouldPreloadThumbnail || pendingImages.has(thumbnailUrl)) return
  const image = new Image()
  pendingImages.set(thumbnailUrl, image)
  const finish = () => {
    image.onload = null
    image.onerror = null
    pendingImages.delete(thumbnailUrl)
  }
  image.onload = () => {
    finish()
    preloadedImages.value.set(thumbnailUrl, image.currentSrc || image.src)
  }
  image.onerror = finish
  image.fetchPriority = 'low'
  image.decoding = 'async'
  const srcset = getMediaThumbnailSrcset(mediaId)
  if (srcset) {
    image.sizes = detailMediaImageSizes
    image.srcset = srcset
  }
  image.src = fullSizeUrl
}

function cancelAdjacentPreloads() {
  for (const image of pendingImages.values()) {
    image.onload = null
    image.onerror = null
    image.removeAttribute('src')
    image.removeAttribute('srcset')
  }
  pendingImages.clear()
}

function preloadAdjacentMedia() {
  if (!shouldPrefetch()) return
  const preloadTargets = resolveAdjacentImagePreloadTargets({
    mediaFiles: post.value?.media_files,
    activeMediaIndex: activeMediaIndex.value,
    preloadedImages: preloadedImages.value,
    getMediaThumbnailUrl,
  })

  preloadTargets.forEach(preloadAdjacentImage)
}

function syncNavigationContext() {
  const favorite = favoritePostNavigation(router, postId.value)
  if (favorite !== undefined) return favorite
  const explore = explorePostNavigation(router, postId.value)
  if (explore !== undefined) return explore
  const { postList } = router.options.history.state
  if (typeof postList !== 'string' || !postList) return null

  const context = getPostNavigationContext(postList)
  const currentIndex = context?.ids.findIndex((id) => matchesPublicId(id, postId.value)) ?? -1
  if (!context || currentIndex < 0) return null

  if (currentIndex !== context.index) updatePostNavigationIndex(currentIndex, postList)
  return { ids: context.ids, index: currentIndex, state: { postList } }
}

function disconnectCommentsObserver() {
  commentsObserver?.disconnect()
  commentsObserver = null
}

const checkCommentsVisibility = throttleRAF(() => {
  if (typeof window === 'undefined' || shouldLoadComments.value) return

  const section = commentsSectionRef.value
  if (!section) return

  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0
  if (viewportHeight <= 0) return

  if (shouldLoadCommentsForViewport({ rect: section.getBoundingClientRect(), viewportHeight })) {
    loadCommentsWhenVisible()
  }
})

function stopCommentsFallbackListeners() {
  detachCommentsFallbackListeners?.()
  detachCommentsFallbackListeners = null
  checkCommentsVisibility.cancel?.()
}

function startCommentsFallbackListeners() {
  if (
    typeof window === 'undefined' ||
    shouldLoadComments.value ||
    detachCommentsFallbackListeners
  ) {
    checkCommentsVisibility()
    return
  }

  const onViewportChange = () => {
    checkCommentsVisibility()
  }

  window.addEventListener('scroll', onViewportChange, { passive: true })
  window.addEventListener('resize', onViewportChange, { passive: true })

  detachCommentsFallbackListeners = () => {
    window.removeEventListener('scroll', onViewportChange)
    window.removeEventListener('resize', onViewportChange)
  }

  checkCommentsVisibility()
}

function loadCommentsWhenVisible() {
  if (shouldLoadComments.value) return
  shouldLoadComments.value = true
  disconnectCommentsObserver()
  stopCommentsFallbackListeners()
}

function observeCommentsSection() {
  if (typeof window === 'undefined' || shouldLoadComments.value) return

  const section = commentsSectionRef.value
  if (!section) return

  startCommentsFallbackListeners()
  disconnectCommentsObserver()
  if ('IntersectionObserver' in window) {
    commentsObserver = createLazyObserver(
      () => {
        loadCommentsWhenVisible()
      },
      { rootMargin: '320px 0px' }
    )
    commentsObserver.observe(section)
  }
}

function showPeek(direction: 'left' | 'right') {
  peekDirection.value = direction
  if (peekTimer) window.clearTimeout(peekTimer)
  peekTimer = window.setTimeout(() => {
    peekDirection.value = null
  }, 220)
}

function showPostNavHint(direction: 'left' | 'right') {
  postNavHint.value = direction
  if (postNavHintTimer) window.clearTimeout(postNavHintTimer)
  postNavHintTimer = window.setTimeout(() => {
    postNavHint.value = null
  }, 900)
}

function resetStageGestures() {
  cancelTouch()
  wheelAccumulator.value = 0
  lastWheelTime.value = 0
  pendingPostNav.value = null
  peekDirection.value = null
  postNavHint.value = null
  if (peekTimer !== null) window.clearTimeout(peekTimer)
  if (postNavHintTimer !== null) window.clearTimeout(postNavHintTimer)
  peekTimer = null
  postNavHintTimer = null
}

async function navigateToPost(target: PostDetailNavigationTarget, state?: HistoryState) {
  pendingPostSwitch.value = target
  try {
    const path = `/post/${target.postId}`
    await router.push(state ? { path, state } : path)
  } catch (err) {
    reportClientError('post.navigation_failed', err)
  } finally {
    if (pendingPostSwitch.value === target) pendingPostSwitch.value = null
  }
}

function applyPostNavigationDirection(direction: 1 | -1): boolean {
  if (direction > 0 ? nextMedia() : prevMedia()) return true

  // History can move between identical URLs or expire between the two gestures.
  const context = syncNavigationContext()
  const target = resolvePostDetailNavigationTarget({
    context,
    currentPostId: postId.value,
    offset: direction,
  })
  if (!context || !target) {
    if (pendingPostNav.value) resetStageGestures()
    return false
  }

  const now = Date.now()
  const origin =
    'postList' in context.state
      ? context.state.postList
      : 'favoriteFrom' in context.state
        ? `favorites:${context.state.favoriteFrom}`
        : context.state.exploreFrom
  const request = resolvePostDetailNavigationRequest({
    direction,
    pending: pendingPostNav.value?.origin === origin ? pendingPostNav.value : null,
    now,
  })

  if (request.action === 'navigate') {
    pendingPostNav.value = null
    void navigateToPost(target, context.state)
  } else {
    pendingPostNav.value = { ...request.pending, origin }
    showPeek(request.hint)
    showPostNavHint(request.hint)
  }
  return true
}

function handleWheel(event: WheelEvent) {
  if (!isPageActive || !canSwipeNavigate.value) return
  if (event.ctrlKey || event.metaKey) return
  if (shouldIgnorePostDetailInteractionTarget(event.target)) return

  const deltaUnit =
    event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? window.innerWidth
        : 1
  const wheelIntent = resolvePostDetailWheelIntent({
    deltaX: event.deltaX * deltaUnit,
    deltaY: event.deltaY * deltaUnit,
    shiftKey: event.shiftKey,
    now: performance.now(),
    state: { accumulator: wheelAccumulator.value, lastEventTime: lastWheelTime.value },
  })
  wheelAccumulator.value = wheelIntent.state.accumulator
  lastWheelTime.value = wheelIntent.state.lastEventTime

  if (!wheelIntent.direction) return
  const handled = applyPostNavigationDirection(wheelIntent.direction)
  if (handled && wheelIntent.shouldPreventDefault) event.preventDefault()
}

function cancelTouch() {
  touchStart = null
}

function handleTouchStart(event: TouchEvent) {
  cancelTouch()
  if (!canSwipeNavigate.value || event.touches.length !== 1) return
  if (shouldIgnorePostDetailInteractionTarget(event.target)) return

  const touch = event.touches[0]
  if (touch) touchStart = { identifier: touch.identifier, x: touch.clientX, y: touch.clientY }
}

function handleTouchEnd(event: TouchEvent) {
  const start = touchStart
  cancelTouch()
  if (!start || !canSwipeNavigate.value) return
  if (event.touches.length !== 0 || event.changedTouches.length !== 1) return
  if (shouldIgnorePostDetailInteractionTarget(event.target)) return

  const touch = event.changedTouches[0]
  if (!touch || touch.identifier !== start.identifier) return

  const direction = resolvePostDetailTouchNavigationDirection({
    start,
    end: { x: touch.clientX, y: touch.clientY },
  })
  if (!direction) return

  applyPostNavigationDirection(direction)
}

function goBack() {
  backOrReplace(router, '/')
}

const navigateToAuthor = useNavigationFeedback(
  () => post.value?.author_name ?? '',
  [postId, () => post.value?.author_id]
)

function goToAuthor(authorId: string) {
  void navigateToAuthor(`/author/${authorId}`)
}

function openLightbox(index?: number) {
  pauseAutoPlay()
  allowAdjacentMediaPreload.value = true
  lightboxInitialIndex.value = index ?? activeMediaIndex.value
  lightboxOpeningMedia = post.value?.media_files?.[lightboxInitialIndex.value] ?? null
  isLightboxOpen.value = true
}

function syncPostMeta(currentPost: PostDetailResponse | null | undefined) {
  const pageMeta = buildPostDetailPageMeta(currentPost, route.path)
  if (pageMeta) applyPageMeta(pageMeta)
}

function cancelPostDetailIdleWork() {
  cancelIdleStageListenerArming?.()
  cancelIdleStageListenerArming = null
  cancelIdlePostViewTracking?.()
  cancelIdlePostViewTracking = null
}

function schedulePostViewTracking(currentPostId: string, signal: AbortSignal) {
  if (
    typeof window === 'undefined' ||
    !detailFetched.value ||
    !matchesPublicId(post.value?.id, currentPostId) ||
    isUsingFallback.value ||
    error.value
  )
    return
  cancelIdlePostViewTracking?.()

  function queueVisit() {
    cancelIdlePostViewTracking = null
    if (!isAuthenticated.value) return
    const session = captureAuthSessionSnapshot()
    function recordVisit() {
      cancelIdlePostViewTracking = null
      if (
        signal.aborted ||
        postId.value !== currentPostId ||
        !isPageActive ||
        !detailFetched.value ||
        !matchesPublicId(post.value?.id, currentPostId) ||
        isUsingFallback.value ||
        error.value
      )
        return
      if (!isAuthSessionSnapshotCurrent(session)) return
      if (documentVisibility.value !== 'visible') {
        cancelIdlePostViewTracking = watch(documentVisibility, scheduleVisit, {
          once: true,
          flush: 'sync',
        })
        return
      }
      void trackPostView(currentPostId, isAuthenticated.value)
    }
    function scheduleVisit() {
      cancelIdlePostViewTracking = runWhenIdle(recordVisit, 1500)
    }
    scheduleVisit()
  }

  if (isInitialized.value) queueVisit()
  else cancelIdlePostViewTracking = watch(isInitialized, queueVisit, { once: true, flush: 'sync' })
}

type PostDetailContentState = 'cached-summary' | 'cached' | 'live' | 'fallback'

function findGalleryMediaIndex(detail: PostDetailResponse, media: GalleryMediaIdentity | null) {
  if (!media?.id) return -1
  return (
    detail.media_files?.findIndex(
      (file) => matchesPublicId(file.id, media.id) && file.file_type === media.file_type
    ) ?? -1
  )
}

function restoreLightboxSelection(media: GalleryMediaIdentity | null) {
  if (!post.value) return
  const index = findGalleryMediaIndex(post.value, media)
  if (index < 0 || index === activeMediaIndex.value) return
  // A previously missing target can load behind an open lightbox. Only a new choice overrides it.
  if (index === findGalleryMediaIndex(post.value, lightboxOpeningMedia)) return
  selectMedia(index)
}

function revealSelectedThumbnail() {
  if (hasMultipleMedia.value) revealActiveThumbnail(thumbnailRail.value)
}

function takeRestoredMediaIndex(detail: PostDetailResponse, isFinal: boolean) {
  if (linkedMediaId.value) {
    const index =
      detail.media_files?.findIndex(({ id }) => matchesPublicId(id, linkedMediaId.value)) ?? -1
    if (index < 0 && isFinal) linkedMediaId.value = ''
    return index
  }
  if (!matchesPublicId(mediaToRestore.value?.postId, detail.id)) return -1
  const index = findGalleryMediaIndex(detail, mediaToRestore.value)
  if (index >= 0 || isFinal) mediaToRestore.value = null
  return index
}

function applyPostDetailContent(detail: PostDetailResponse, state: PostDetailContentState) {
  const postDetail = normalizePostDetailGallery(detail)
  post.value = postDetail
  detailFetched.value = state !== 'cached-summary'
  activeMediaIndex.value = Math.max(0, takeRestoredMediaIndex(postDetail, detailFetched.value))
  hintPostMedia()
  mediaLoadState.value = state === 'fallback' ? 'loaded' : 'loading'
  if (state !== 'cached-summary') dataSource.value = state
  if (state === 'fallback') error.value = null
  syncNavigationContext()
  syncPostMeta(postDetail)
}

function refreshPostDetail(detail: PostDetailResponse) {
  const postDetail = normalizePostDetailGallery(detail)
  const hadLink = Boolean(linkedMediaId.value)
  const restoredIndex = takeRestoredMediaIndex(postDetail, true)
  const retainedIndex = findGalleryMediaIndex(postDetail, activeMedia.value)
  const files = postDetail.media_files ?? []
  const changedSelection = restoredIndex >= 0 && restoredIndex !== retainedIndex
  if (changedSelection) {
    mediaLoadState.value = 'loading'
    activeMediaIndex.value = restoredIndex
  } else if (retainedIndex < 0) {
    mediaLoadState.value = 'loading'
    activeMediaIndex.value = hadLink
      ? 0
      : Math.max(0, Math.min(activeMediaIndex.value, files.length - 1))
  } else {
    activeMediaIndex.value = retainedIndex
  }
  if (!files.length) isLightboxOpen.value = false
  post.value = postDetail
  detailFetched.value = true
  if (changedSelection) hintPostMedia()
  syncPostMeta(postDetail)
}

function applyFallbackPost(postDetail: PostDetailResponse) {
  applyPostDetailContent(postDetail, 'fallback')
}

function resolveFallbackPostDetail(currentPostId: string, err: unknown): PostDetailResponse | null {
  const navigationSummary = getPostNavigationSummary(currentPostId)
  const recovery = resolvePostDetailFallbackRecoveryFromError({
    err,
    hasNavigationSummary: Boolean(navigationSummary),
    isNotFoundError: (error) =>
      error instanceof ApiError && (error.status === 404 || error.status === 410),
    isServiceUnavailableError,
  })

  return resolvePostDetailFallbackCandidate({
    recovery,
    navigationSummary,
    buildNavigationFallback: buildFallbackPostDetail,
    resolveStaticFallback: () => getFallbackPostDetailById(currentPostId),
  })
}

async function redirectToPostNotFound(currentPostId: string) {
  if (route.name !== 'post-detail' || postId.value !== currentPostId) return
  await router.replace({
    name: 'not-found',
    params: buildPostDetailNotFoundRouteParams(currentPostId),
    query: route.query,
    hash: route.hash,
  })
}

function cancelPostRequest() {
  cancelAdjacentPreloads()
  postLifetime?.abort()
  postLifetime = null
  isLoading.value = false
}

async function retryPost() {
  const hash = route.hash
  const commentId = getLinkedCommentId(hash)
  const request = fetchPost()
  if (!commentId || !postLifetime) return request

  const { signal } = postLifetime
  await nextTick()
  if (route.hash !== hash) return request
  void scrollToLinkedComment(commentId, getPreferredScrollBehavior(), {
    signal,
    timeoutAfter: request,
  })
  return request
}

async function fetchPost() {
  cancelPostRequest()
  if (!postId.value) return
  if (!getContractResourceId(postId.value)) {
    error.value = null
    await redirectToPostNotFound(postId.value)
    return
  }

  postLifetime = new AbortController()
  const { signal } = postLifetime
  const currentPostId = postId.value

  isLoading.value = true
  error.value = null
  detailFetched.value = false
  shouldLoadComments.value = false
  allowAdjacentMediaPreload.value = false
  disconnectCommentsObserver()
  stopCommentsFallbackListeners()

  const cachedThumb = optionalSessionStorage.getItem(`post-thumbnail-${currentPostId}`)
  if (cachedThumb) {
    cachedThumbnailUrl.value = cachedThumb
    if (!linkedMediaId.value) primeImageRequest(cachedThumb)
  }

  let showedCachedPost = false
  let liveId: string | undefined
  try {
    let receivedCache = false
    const result = await loadCachedPost(currentPostId, { signal }, (cached) => {
      if (signal.aborted) return
      receivedCache = true
      showedCachedPost = true
      applyPostDetailContent(cached, 'cached-summary')
      isLoading.value = false
    })
    if (signal.aborted) return

    const source = result.fromCache ? 'cached' : 'live'
    if (receivedCache) {
      refreshPostDetail(result.data)
      dataSource.value = source
    } else {
      applyPostDetailContent(result.data, source)
    }
    schedulePostViewTracking(currentPostId, signal)
    if (!result.fromCache) liveId = result.data.id
  } catch (err) {
    if (signal.aborted || isPostDetailAbortError(err)) return
    cancelIdlePostViewTracking?.()
    cancelIdlePostViewTracking = null
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      post.value = null
      detailFetched.value = false
      dataSource.value = 'live'
      error.value = { message: err.message }
      return
    }
    const fallbackPost = resolveFallbackPostDetail(currentPostId, err)
    if (fallbackPost) {
      applyFallbackPost(fallbackPost)
      return
    }
    const fetchErrorOutcome = resolvePostDetailFetchErrorOutcome({
      err,
      isNotFoundError: (error) =>
        error instanceof ApiError && (error.status === 404 || error.status === 410),
      getApiErrorMessage: (error) => (error instanceof ApiError ? error.message : null),
    })
    if (showedCachedPost && fetchErrorOutcome.action !== 'not-found-redirect') return

    switch (fetchErrorOutcome.action) {
      case 'not-found-redirect':
        post.value = null
        error.value = null
        detailFetched.value = false
        dataSource.value = 'live'
        await redirectToPostNotFound(currentPostId)
        return
      case 'api-error':
        error.value = { message: fetchErrorOutcome.message }
        return
      case 'generic-error':
        error.value = { message: null }
    }
  } finally {
    if (!signal.aborted) {
      isLoading.value = false
      if (liveId) void notificationDetailReady(route, 'post-detail', liveId, signal)
    }
  }
}

onMounted(() => {
  isPageActive = true
  syncAutoPlayMotion()
  document.addEventListener('journalmotionchange', syncAutoPlayMotion)
  syncNavigationContext()
  void fetchPost()
  scheduleStageListeners()
})

watch(thumbnailRail, (rail, _, onCleanup) => {
  if (!rail) return
  const observer = createResizeObserver(revealSelectedThumbnail)
  observer?.observe(rail)
  onCleanup(() => observer?.disconnect())
})
watch([activeMediaIndex, () => post.value?.media_files], revealSelectedThumbnail, { flush: 'post' })

function updateLinkedMedia(target: string) {
  mediaToRestore.value = null
  linkedMediaId.value = target
  if (!post.value) return
  isLightboxOpen.value = false
  const index = target ? takeRestoredMediaIndex(post.value, detailFetched.value) : 0
  if (index < 0 || index === activeMediaIndex.value) return
  mediaLoadState.value = 'loading'
  activeMediaIndex.value = index
  hintPostMedia()
}

postMediaLinkOpened.on((href) => {
  if (postId.value && route.fullPath === href) updateLinkedMedia(mediaQuery.value)
})

watch([postId, mediaQuery], ([nextId, target], [prevId, previousTarget]) => {
  if (nextId === prevId) {
    if (nextId) updateLinkedMedia(target)
    return
  }
  // A reader can leave the linked slide before visiting the author. Preserve that choice on Back.
  if (
    nextId &&
    (!matchesPublicId(nextId, mediaToRestore.value?.postId) ||
      mediaToRestore.value?.query !== target)
  ) {
    mediaToRestore.value = null
  } else if (!nextId && prevId && !mediaToRestore.value && !linkedMediaId.value) {
    const media = post.value?.media_files?.[activeMediaIndex.value]
    if (media?.id)
      mediaToRestore.value = {
        postId: prevId,
        query: previousTarget,
        id: media.id,
        file_type: media.file_type,
      }
  }
  linkedMediaId.value = nextId && !mediaToRestore.value ? target : ''
  cancelPostDetailIdleWork()
  resetStageGestures()
  if (pendingPostSwitch.value?.postId === nextId) {
    optionalSessionStorage.setItem('post-detail-transition', pendingPostSwitch.value.transition)
  }
  pendingPostSwitch.value = null
  isLightboxOpen.value = false
  releaseTextModalBindings()
  resetAutoPlay()
  post.value = null
  dataSource.value = 'live'

  if (prevId && prevId !== nextId) {
    optionalSessionStorage.removeItem(`post-thumbnail-${prevId}`)
  }
  cachedThumbnailUrl.value = null
  preloadedImages.value.clear()
  shouldLoadComments.value = false
  allowAdjacentMediaPreload.value = false
  disconnectCommentsObserver()
  stopCommentsFallbackListeners()
  syncNavigationContext()
  void fetchPost()
})

watch(
  [commentsSectionRef, () => post.value?.id ?? null, shouldLoadComments, () => route.hash],
  ([section, currentPostId, commentsLoaded, hash]) => {
    if (!section || !currentPostId || commentsLoaded) return
    if (getLinkedCommentId(hash)) {
      loadCommentsWhenVisible()
      return
    }
    void nextTick(() => {
      observeCommentsSection()
    })
  },
  { flush: 'post' }
)

watch(canAutoPlay, syncAutoPlay)

watch(activeMedia, () => {
  activeImageCandidateIndex.value = 0
})

watch(canSwipeNavigate, (enabled) => {
  if (!enabled) resetStageGestures()
})

function attachStageListeners() {
  if (stageListenersAttached) return
  cancelIdleStageListenerArming?.()
  cancelIdleStageListenerArming = null
  clearPendingStageListenerArming?.()
  clearPendingStageListenerArming = null
  stageListenersAttached = true
  handleScroll()
  window.addEventListener('scroll', handleScroll, { passive: true })

  if (stageRef.value) {
    stageRef.value.addEventListener('touchstart', handleTouchStart, { passive: true })
    stageRef.value.addEventListener('touchend', handleTouchEnd, { passive: true })
    stageRef.value.addEventListener('touchcancel', cancelTouch, { passive: true })
  }
}

function detachStageListeners() {
  pendingPostSwitch.value = null
  resetStageGestures()
  cancelIdleStageListenerArming?.()
  cancelIdleStageListenerArming = null
  clearPendingStageListenerArming?.()
  clearPendingStageListenerArming = null
  if (!stageListenersAttached) return
  stageListenersAttached = false
  window.removeEventListener('scroll', handleScroll)
  handleScroll.cancel?.()

  if (stageRef.value) {
    stageRef.value.removeEventListener('touchstart', handleTouchStart)
    stageRef.value.removeEventListener('touchend', handleTouchEnd)
    stageRef.value.removeEventListener('touchcancel', cancelTouch)
  }
}

function scheduleStageListeners() {
  if (
    typeof window === 'undefined' ||
    !isPageActive ||
    stageListenersAttached ||
    clearPendingStageListenerArming
  ) {
    return
  }

  const activate = () => {
    if (!isPageActive || stageListenersAttached) return
    cancelIdleStageListenerArming?.()
    cancelIdleStageListenerArming = null
    clearPendingStageListenerArming?.()
    clearPendingStageListenerArming = null
    attachStageListeners()
  }

  const onPointerDown = () => activate()
  const onKeyDown = () => activate()
  const onWheel = () => activate()

  window.addEventListener('pointerdown', onPointerDown, { passive: true, once: true })
  window.addEventListener('keydown', onKeyDown, { once: true })
  window.addEventListener('wheel', onWheel, { passive: true, once: true })

  clearPendingStageListenerArming = () => {
    window.removeEventListener('pointerdown', onPointerDown)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('wheel', onWheel)
  }

  cancelIdleStageListenerArming?.()
  cancelIdleStageListenerArming = runWhenIdle(activate, 1200)
}

onActivated(() => {
  isPageActive = true
  scheduleStageListeners()
  resumeTextModalBindings()
  syncAutoPlay()
})

onDeactivated(() => {
  isPageActive = false
  cancelPostRequest()
  isLightboxOpen.value = false
  cancelPostDetailIdleWork()
  resetAutoPlay()
  detachStageListeners()
  disconnectCommentsObserver()
  stopCommentsFallbackListeners()
  releaseTextModalBindings()
})

onUnmounted(() => {
  isPageActive = false
  document.removeEventListener('journalmotionchange', syncAutoPlayMotion)
  cancelPostRequest()
  cancelPostDetailIdleWork()
  detachStageListeners()
  resetAutoPlay()
  disconnectCommentsObserver()
  stopCommentsFallbackListeners()

  optionalSessionStorage.removeItem(`post-thumbnail-${postId.value}`)
})
</script>

<style scoped src="../styles/page-systems/post-detail-page-view.css"></style>
