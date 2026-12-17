<template>
  <button
    type="button"
    class="post-card glass-card glass-card--interactive"
    :class="{ 'post-card--contain': imageFit === 'contain' }"
    :data-post-id="post.id"
    @click="handleClick"
    @mouseenter="handleMouseEnter"
    @focus="handleMouseEnter"
  >
    <div class="post-image-wrapper" :style="imageWrapperStyle">
      <!-- Platform Icon Badge -->
      <div
        v-if="post.platform"
        class="platform-badge"
        :class="`platform-badge--${post.platform?.toLowerCase()}`"
      >
        <AnimatedIcon :name="platformAnimation" :fallback-icon="platformIcon" size="sm" />
        <span class="platform-label">{{ platformLabel }}</span>
      </div>

      <div v-if="!isImageLoaded && activeImageSrc" class="post-image-placeholder glass-skeleton" />

      <div
        v-else-if="!activeImageSrc && hasMediaNoThumbnail"
        class="post-image-placeholder post-image-placeholder--media"
      >
        <component :is="mediaTypeIcon" :size="32" />
        <span v-if="post.duration" class="post-media-hint__duration">
          {{ formatDuration(post.duration) }}
        </span>
        <span v-else class="post-media-hint__label">
          {{ post.media_count }} {{ post.media_count > 1 ? 'files' : 'file' }}
        </span>
      </div>

      <div v-else-if="!activeImageSrc" class="post-image-placeholder post-image-placeholder--empty">
        <component :is="platformIcon" :size="28" />
      </div>

      <div v-if="isTextOnlyPost" class="post-card__text-preview">
        <p class="post-card__text-preview-content">
          {{ normalizeText(post.description) || normalizeText(post.content) }}
        </p>
      </div>

      <img
        v-if="activeImageSrc && shouldRenderImage"
        class="post-image"
        :class="{ 'is-loaded': isImageLoaded }"
        :src="activeImageSrc"
        alt=""
        :width="imageWidth"
        :height="imageHeight"
        :loading="imageLoadingStrategy"
        decoding="async"
        :fetchpriority="imageFetchPriority"
        @load="onImageLoad"
        @error="onImageError"
      />

      <!-- Duration Badge (for videos) -->
      <div v-if="post.duration" class="duration-badge">
        <AnimatedIcon name="explore" :fallback-icon="Play" size="sm" />
        {{ formatDuration(post.duration) }}
      </div>

      <!-- Published Time Badge -->
      <div v-if="publishedTime" class="time-badge">
        <AnimatedIcon name="explore" :fallback-icon="Calendar" size="sm" />
        {{ publishedTime }}
      </div>

      <!-- Image Overlay Gradient -->
      <div v-once class="image-overlay" />
    </div>

    <div v-if="showContent" class="post-content">
      <h3 v-if="displayTitle" class="post-title">{{ displayTitle }}</h3>

      <p v-if="cardExcerpt" class="post-excerpt">
        {{ cardExcerpt }}
      </p>

      <div v-if="cardTags.length > 0" class="post-tags">
        <span v-for="tag in cardTags" :key="`post-tag-${tag}`" class="post-tag">#{{ tag }}</span>
      </div>

      <div class="post-meta">
        <div class="post-author-wrapper" v-if="showAuthor && displayAuthorName">
          <PublicAuthorAvatar
            class="post-author-avatar"
            :size="24"
            :src="post.author_avatar_url"
            :author-id="post.author_id"
            alt=""
            loading="lazy"
          />
          <span class="post-author">{{ displayAuthorName }}</span>
        </div>

        <div class="post-stats">
          <Tooltip v-if="post.view_count" :content="t('post.views')">
            <span class="sr-only">{{ post.view_count }} {{ t('post.views') }}</span>
            <span class="post-stat" aria-hidden="true">
              <AnimatedIcon name="explore" :fallback-icon="Eye" size="sm" />
              {{ formatCount(post.view_count) }}
            </span>
          </Tooltip>
          <Tooltip v-if="post.like_count" :content="t('post.likes')">
            <span class="sr-only">{{ post.like_count }} {{ t('post.likes') }}</span>
            <span class="post-stat" aria-hidden="true">
              <AnimatedIcon name="heart" :fallback-icon="Heart" size="sm" />
              {{ formatCount(post.like_count) }}
            </span>
          </Tooltip>
        </div>
      </div>
    </div>

    <span v-else class="sr-only">{{ srOnlyCardLabel }}</span>
  </button>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  watch,
  onUnmounted,
  onRenderTracked,
  onRenderTriggered,
  type Component,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { Calendar, Eye, Film, Globe, Heart, Play } from '@lucide/vue'
import { IconYoutube, IconX, IconTiktok, IconInstagram } from '@/components/icons'
import type { PostListItem } from '@/api'
import PublicAuthorAvatar from './PublicAuthorAvatar.vue'
import { prefetchPostDetail, prefetchRoute } from '@/utils/prefetch'
import { shouldPrefetch } from '@/utils/modernAPIs'
import { reportClientEvent } from '@/utils/clientReporter'
import { warmDecodedImage } from '@/utils/performance'
import {
  normalizeToThumbnailUrl,
  extractMediaIdFromUrl,
  getMediaStreamUrl,
  getMediaThumbnailUrl,
  isMobileDevice,
} from '@/utils/mediaOptimizer'
import { thumbnailCache } from '@/utils/thumbnailCache'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import {
  formatCount,
  formatDuration,
  formatPublishedTime,
  isTitleDerivedFromContent,
  normalizeTag,
  normalizeText,
  resolveDisplayAuthorName,
  resolveDisplayExcerpt,
  resolveDisplayTitle,
  resolvePlatformAnimation,
  resolvePlatformLabel,
} from './post-card/postCardModel'
import {
  isVideoPost,
  resolveOriginalImageStream,
  shouldUpgradeThumbnailToOriginal,
} from './post-card/postCardMediaQuality'

const postAspectRatioCache = new Map<string, string>()
const MAX_ASPECT_RATIO_CACHE_SIZE = 500

function setAspectRatioCache(id: string, ratio: string): void {
  if (postAspectRatioCache.size >= MAX_ASPECT_RATIO_CACHE_SIZE) {
    const keysToDelete = Array.from(postAspectRatioCache.keys()).slice(0, 100)
    keysToDelete.forEach((k) => postAspectRatioCache.delete(k))
  }
  postAspectRatioCache.set(id, ratio)
}

const PLATFORM_ASPECT_RATIOS: Record<string, string> = {
  tiktok: '9 / 16',
  youtube: '16 / 9',
  twitter: '16 / 9',
  bilibili: '16 / 9',
  pixiv: '3 / 4',
  weibo: '4 / 3',
  instagram: '4 / 5',
}

const DEFAULT_ASPECT_RATIO = '16 / 9'

interface PostCardProps {
  post: PostListItem
  showContent?: boolean
  showAuthor?: boolean

  showExcerpt?: boolean
  thumbnailSize?: 'small' | 'medium' | 'large' | 'responsive'
  aspectRatio?: string | number
  /** Media sizing strategy for the card thumbnail */
  imageFit?: 'cover' | 'contain'

  priority?: boolean

  prefetchOnHover?: boolean

  preloadLargeImageOnHover?: boolean

  preferOriginalImage?: boolean
}

const props = withDefaults(defineProps<PostCardProps>(), {
  showContent: true,
  showAuthor: true,
  // on touch devices we default to showing excerpt in the card (no hover)
  showExcerpt: isMobileDevice(),
  thumbnailSize: 'responsive',
  imageFit: 'cover',
  priority: false,
  preferOriginalImage: false,
})

const imageFit = computed(() => props.imageFit)
const thumbnailFailed = ref(false)
const preferredOriginalSrc = ref<string | null>(null)
const highQualitySrc = ref<string | null>(null)
const qualityUpgradeAttempted = ref(false)
let imageProbe: AbortController | null = null

const emit = defineEmits<{
  click: [postId: string, thumbnailSrc: string | null]
  'height-change': []
}>()

const { t } = useI18n()
const publishedTime = computed(() => formatPublishedTime(props.post.published_at, t))
const renderDebugEnabled =
  import.meta.env.DEV &&
  typeof window !== 'undefined' &&
  (window as Window & { __MOMI_RENDER_DEBUG__?: boolean }).__MOMI_RENDER_DEBUG__ === true

if (renderDebugEnabled) {
  onRenderTracked((event) => {
    console.debug('[render:tracked][PostCard]', event.type, String(event.key))
  })

  onRenderTriggered((event) => {
    console.debug('[render:triggered][PostCard]', event.type, String(event.key))
  })
}

const displayAuthorName = computed(() =>
  resolveDisplayAuthorName({
    authorName: props.post.author_name,
    authorUsername: props.post.author_username,
  })
)

const titleFromContent = computed(() =>
  isTitleDerivedFromContent({
    title: props.post.title,
    description: props.post.description,
  })
)

const displayTitle = computed(() =>
  resolveDisplayTitle({
    title: props.post.title,
    description: props.post.description,
    titleFromContent: titleFromContent.value,
  })
)

const displayExcerpt = computed(() =>
  resolveDisplayExcerpt({
    description: props.post.description,
    titleFromContent: titleFromContent.value,
  })
)

const cardExcerpt = computed(() => {
  if (!props.showContent) return ''
  if (!props.showExcerpt) return ''
  return displayExcerpt.value
})

const cardTags = computed(() =>
  (props.post.tags ?? [])
    .map((tag) => normalizeTag(tag))
    .filter(Boolean)
    .slice(0, 2)
)

const srOnlyCardLabel = computed(() => {
  const actionLabel = t('post.viewDetail')
  const subject = displayTitle.value || platformLabel.value
  return subject ? `${subject} · ${actionLabel}` : actionLabel
})

const isImageLoaded = ref(false)
const shouldRenderImage = ref(true)
const imageWidth = ref(640)
const imageHeight = ref(360)

let detailPrefetch: { postId: string } | null = null
let isUnmounted = false
let preloadedLargeImageUrl: string | null = null

const platformIconMap: Record<string, Component> = {
  youtube: IconYoutube,
  twitter: IconX,
  tiktok: IconTiktok,
  instagram: IconInstagram,
  bilibili: Globe,
  pixiv: Globe,
  weibo: Globe,
}

const platformIcon = computed(() => {
  const platform = props.post.platform?.toLowerCase()
  return platform ? (platformIconMap[platform] ?? Globe) : Globe
})

const platformAnimation = computed(() => {
  return resolvePlatformAnimation(props.post.platform)
})

const platformLabel = computed(() => {
  return resolvePlatformLabel(props.post.platform)
})

const effectiveThumbnailSize = computed(() => {
  if (props.thumbnailSize === 'responsive') {
    return 'large'
  }
  return props.thumbnailSize
})

const thumbnailSrc = computed(() => {
  if (!props.post.thumbnail_url || thumbnailFailed.value) return null

  const mediaId = extractMediaIdFromUrl(props.post.thumbnail_url)
  if (props.preferOriginalImage) return preferredOriginalSrc.value

  const rawSize = effectiveThumbnailSize.value || 'medium'
  const size = rawSize

  if (mediaId) {
    if (thumbnailCache.isFailed(mediaId, size)) return null
    const cached = thumbnailCache.get(mediaId, size)
    if (cached) return cached
  }

  const optimized =
    normalizeToThumbnailUrl(props.post.thumbnail_url, rawSize) || props.post.thumbnail_url

  if (mediaId) {
    thumbnailCache.set(mediaId, optimized, size)
  }

  return optimized
})

const activeImageSrc = computed(() => highQualitySrc.value || thumbnailSrc.value)

// A card may only use the media placeholder when the post is genuinely typed
// image/video. Text-only posts can still carry an inflated media_count from
// list payloads, which must never be treated as "media present".
const mediaType = computed(() => (props.post.media_type ?? '').trim().toLowerCase())
const hasVideoMedia = computed(
  () => mediaType.value === 'video' || mediaType.value.startsWith('video/')
)
const hasImageMedia = computed(
  () => mediaType.value === 'image' || mediaType.value.startsWith('image/')
)
const hasMediaTypedCard = computed(() => hasVideoMedia.value || hasImageMedia.value)

const isTextOnlyPost = computed(() => {
  if (thumbnailSrc.value) return false
  const count = props.post.media_count ?? 0
  if (count > 0 && hasMediaTypedCard.value) return false
  const text = normalizeText(props.post.description) || normalizeText(props.post.content)
  return text.length > 0
})

const hasMediaNoThumbnail = computed(() => {
  if (thumbnailSrc.value) return false
  return (props.post.media_count ?? 0) > 0 && hasMediaTypedCard.value
})

const videoPost = computed(() => isVideoPost(props.post.post_type, props.post.duration))
const mediaTypeIcon = computed(() => (videoPost.value ? Play : Film))

const preloadedAspectRatio = ref<string | null>(null)

const wrapperAspectRatio = computed(() => {
  if (props.aspectRatio !== undefined && props.aspectRatio !== null && props.aspectRatio !== '') {
    return String(props.aspectRatio)
  }

  if (isTextOnlyPost.value) {
    return '16 / 10'
  }

  if (props.post.thumbnail_width && props.post.thumbnail_height) {
    const ratio = (props.post.thumbnail_width / props.post.thumbnail_height).toFixed(4)
    setAspectRatioCache(props.post.id, ratio)
    return ratio
  }

  if (preloadedAspectRatio.value) return preloadedAspectRatio.value

  const cached = postAspectRatioCache.get(props.post.id)
  if (cached) return cached

  const platform = props.post.platform?.toLowerCase()
  if (platform && PLATFORM_ASPECT_RATIOS[platform]) {
    return PLATFORM_ASPECT_RATIOS[platform]
  }

  return DEFAULT_ASPECT_RATIO
})

const imageWrapperStyle = computed<Record<string, string>>(() => {
  if (isTextOnlyPost.value) return {}
  return { aspectRatio: wrapperAspectRatio.value }
})

const shouldPrefetchDetailOnHover = computed(() => props.prefetchOnHover === true)

const shouldPreloadLargeImageOnHover = computed(() => props.preloadLargeImageOnHover === true)

const imageLoadingStrategy = computed(() => (props.priority ? 'eager' : 'lazy'))

const imageFetchPriority = computed(() => (props.priority ? 'high' : 'low'))

function preloadImageDimensions() {
  if (props.post.thumbnail_width && props.post.thumbnail_height) {
    imageWidth.value = props.post.thumbnail_width
    imageHeight.value = props.post.thumbnail_height
    const ratio = (props.post.thumbnail_width / props.post.thumbnail_height).toFixed(4)
    preloadedAspectRatio.value = ratio
    setAspectRatioCache(props.post.id, ratio)
    return
  }

  const cachedRatio = postAspectRatioCache.get(props.post.id)
  if (cachedRatio) {
    const ratio = parseFloat(cachedRatio)
    if (!isNaN(ratio)) {
      imageWidth.value = 640
      imageHeight.value = Math.round(640 / ratio)
      preloadedAspectRatio.value = cachedRatio
    }
    return
  }

  const platform = props.post.platform?.toLowerCase()
  if (platform && PLATFORM_ASPECT_RATIOS[platform]) {
    preloadedAspectRatio.value = PLATFORM_ASPECT_RATIOS[platform]
  } else {
    preloadedAspectRatio.value = DEFAULT_ASPECT_RATIO
  }
}

watch(
  [
    () => props.post.id,
    () => props.post.thumbnail_url,
    mediaType,
    videoPost,
    effectiveThumbnailSize,
    () => props.preferOriginalImage,
  ],
  (_value, _previous, onCleanup) => {
    onCleanup(() => {
      imageProbe?.abort()
      imageProbe = null
    })
    thumbnailFailed.value = false
    preferredOriginalSrc.value = null
    highQualitySrc.value = null
    qualityUpgradeAttempted.value = false
    shouldRenderImage.value = true
    preloadedAspectRatio.value = null
    preloadImageDimensions()

    if (props.preferOriginalImage) {
      resolvePreferredOriginalSource()
    }

    if (props.priority && thumbnailSrc.value) {
      void warmDecodedImage(thumbnailSrc.value)
    }
  },
  { immediate: true }
)

watch(thumbnailSrc, () => {
  isImageLoaded.value = false
})

async function probeOriginalImage(thumbnailUrl: string, apply: (src: string | null) => void) {
  const controller = new AbortController()
  imageProbe = controller
  const stream = await resolveOriginalImageStream(thumbnailUrl, controller.signal)
  if (controller.signal.aborted) return
  imageProbe = null
  apply(stream)
}

function resolvePreferredOriginalSource() {
  const thumbnailUrl = props.post.thumbnail_url
  if (!thumbnailUrl) return

  const mediaId = extractMediaIdFromUrl(thumbnailUrl)
  if (!mediaId) {
    preferredOriginalSrc.value = thumbnailUrl
    return
  }

  if (hasImageMedia.value) {
    preferredOriginalSrc.value = getMediaStreamUrl(mediaId)
  } else if (hasVideoMedia.value || videoPost.value) {
    preferredOriginalSrc.value = getMediaThumbnailUrl(mediaId, 'large')
  } else {
    void probeOriginalImage(thumbnailUrl, (stream) => {
      preferredOriginalSrc.value = stream ?? getMediaThumbnailUrl(mediaId, 'large')
    })
  }
}

function preloadLargeImage() {
  if (!shouldPreloadLargeImageOnHover.value || !shouldPrefetch()) return

  const mediaId = extractMediaIdFromUrl(props.post.thumbnail_url)
  if (!mediaId) return

  const largeUrl = getMediaThumbnailUrl(mediaId, 'large')
  if (preloadedLargeImageUrl === largeUrl) return
  preloadedLargeImageUrl = largeUrl
  void warmDecodedImage(largeUrl).then((success) => {
    if (!success && preloadedLargeImageUrl === largeUrl) {
      preloadedLargeImageUrl = null
    }
  })
}

function onImageLoad(event: Event) {
  const img = event.target as HTMLImageElement | null

  if (
    img &&
    props.post.thumbnail_url &&
    !props.preferOriginalImage &&
    !hasVideoMedia.value &&
    shouldPrefetch() &&
    shouldUpgradeThumbnailToOriginal({
      attempted: qualityUpgradeAttempted.value,
      pending: imageProbe !== null,
      highQualitySrc: highQualitySrc.value,
      thumbnailSize: effectiveThumbnailSize.value,
      duration: props.post.duration,
      postType: props.post.post_type,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      renderedWidth: img.clientWidth,
      renderedHeight: img.clientHeight,
      pixelRatio: window.devicePixelRatio || 1,
      fit: props.imageFit,
    })
  ) {
    qualityUpgradeAttempted.value = true
    void probeOriginalImage(props.post.thumbnail_url, (stream) => {
      if (stream && shouldPrefetch()) highQualitySrc.value = stream
    })
  }

  if (img?.naturalWidth && img?.naturalHeight) {
    const ratio = (img.naturalWidth / img.naturalHeight).toFixed(4)

    setAspectRatioCache(props.post.id, ratio)
  }
  isImageLoaded.value = true

  emit('height-change')
}

function onImageError() {
  if (props.preferOriginalImage && preferredOriginalSrc.value?.includes('/stream')) {
    const mediaId = props.post.thumbnail_url
      ? extractMediaIdFromUrl(props.post.thumbnail_url)
      : null
    preferredOriginalSrc.value = mediaId ? getMediaThumbnailUrl(mediaId, 'large') : null
    isImageLoaded.value = false
    shouldRenderImage.value = true
    return
  }

  if (highQualitySrc.value) {
    highQualitySrc.value = null
    isImageLoaded.value = true
    shouldRenderImage.value = true
    return
  }

  const mediaId = props.post.thumbnail_url ? extractMediaIdFromUrl(props.post.thumbnail_url) : null
  const size = effectiveThumbnailSize.value || 'medium'

  if (mediaId) {
    thumbnailCache.markFailure(mediaId, size)
    reportClientEvent(
      'media.thumbnail_forbidden',
      {
        inferred: true,
        postId: props.post.id,
        mediaId,
        size,
      },
      { severity: 'warn' }
    )
  }

  thumbnailFailed.value = true
  isImageLoaded.value = true
  shouldRenderImage.value = false
}

onUnmounted(() => {
  isUnmounted = true
})

async function prefetchPostDetailPage() {
  const postId = props.post.id
  if (!shouldPrefetchDetailOnHover.value || detailPrefetch?.postId === postId) return

  const attempt = { postId }
  detailPrefetch = attempt
  const canStart = () =>
    !isUnmounted && props.post.id === postId && shouldPrefetchDetailOnHover.value
  void prefetchRoute('post-detail', () => import('@/views/PostDetailPage.vue'), { canStart })
  const ready = await prefetchPostDetail(postId, { canStart })
  if (!ready && detailPrefetch === attempt) detailPrefetch = null
}

function handleMouseEnter() {
  void prefetchPostDetailPage()
  preloadLargeImage()
}

function handleClick() {
  emit('click', props.post.id, activeImageSrc.value)
}
</script>

<style scoped>
.post-card {
  display: block;
  width: 100%;
  text-align: left;
  border: 0;
  padding: 0;
  background: var(--glass-bg);
  overflow: hidden;
  cursor: pointer;
  transition:
    box-shadow 220ms var(--ease-out),
    border-color 220ms var(--ease-out);
}

.post-card:hover {
  box-shadow:
    0 1.1rem 2rem -1.4rem rgba(15, 23, 42, 0.26),
    0 0.375rem 0.75rem -0.625rem rgba(15, 23, 42, 0.14);
}

.post-card:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* ========== Image Wrapper ========== */
.post-image-wrapper {
  position: relative;
  width: 100%;
  overflow: hidden;
  background: var(--glass-bg-light);
}

.platform-badge {
  position: absolute;
  top: var(--spacing-2);
  left: var(--spacing-2);
  z-index: 12;
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  min-block-size: calc(var(--appearance-chip-min-block-size) - 0.6875rem);
  padding-block: max(0.25rem, calc(var(--ui-control-padding-y-sm) - 0.1875rem));
  padding-inline: max(0.75rem, calc(var(--appearance-chip-padding-inline) * 0.72));
  border-radius: var(--radius-full);
  background: rgba(15, 23, 42, 0.68);
  backdrop-filter: blur(0.75rem);
  -webkit-backdrop-filter: blur(0.75rem);
  color: #fff;
  font-size: 0.6875rem;
  font-weight: var(--font-semibold);
  letter-spacing: 0.02em;
  line-height: var(--appearance-ui-line-height);
  transition:
    transform var(--transition-fast),
    background var(--transition-fast);
  border: 1px solid rgba(255, 255, 255, 0.12);
}

.platform-label {
  display: inline;
}

/* Platform colors */
.platform-badge--youtube {
  background: rgba(255, 0, 0, 0.85);
}

.platform-badge--twitter {
  background: rgba(29, 161, 242, 0.85);
}

.platform-badge--tiktok {
  background: linear-gradient(135deg, #25f4ee 0%, #fe2c55 100%);
  border-color: transparent;
}

.platform-badge--bilibili {
  background: rgba(251, 114, 153, 0.85);
}

.platform-badge--instagram {
  background: linear-gradient(135deg, #f9ce34 0%, #ee2a7b 45%, #6228d7 100%);
  border-color: transparent;
}

/* ========== Duration Badge ========== */
.duration-badge {
  position: absolute;
  bottom: var(--spacing-2);
  right: var(--spacing-2);
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 0.1875rem;
  min-block-size: calc(var(--appearance-chip-min-block-size) - 0.8125rem);
  padding-block: 0.1875rem;
  padding-inline: max(0.625rem, calc(var(--appearance-chip-padding-inline) * 0.6));
  border-radius: var(--radius-full);
  font-size: 0.6875rem;
  font-weight: var(--font-semibold);
  font-variant-numeric: tabular-nums;
  line-height: var(--appearance-ui-line-height);
  color: #fff;
  background: rgba(15, 23, 42, 0.72);
  backdrop-filter: blur(0.375rem);
  -webkit-backdrop-filter: blur(0.375rem);
}

/* ========== Time Badge ========== */
.time-badge {
  position: absolute;
  bottom: var(--spacing-2);
  left: var(--spacing-2);
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 0.1875rem;
  min-block-size: calc(var(--appearance-chip-min-block-size) - 0.8125rem);
  padding-block: 0.1875rem;
  padding-inline: max(0.625rem, calc(var(--appearance-chip-padding-inline) * 0.6));
  border-radius: var(--radius-full);
  font-size: 0.6875rem;
  font-weight: var(--font-medium);
  font-variant-numeric: tabular-nums;
  line-height: var(--appearance-ui-line-height);
  color: rgba(255, 255, 255, 0.92);
  background: rgba(15, 23, 42, 0.5);
  backdrop-filter: blur(0.375rem);
  -webkit-backdrop-filter: blur(0.375rem);
}

/* ========== Image ========== */
.post-image {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
  opacity: 0;
  transform: scale(1.01);
  transition:
    opacity var(--duration-normal) var(--ease-out),
    transform var(--duration-normal) var(--ease-out);
  will-change: opacity, transform;
}

.post-card--contain .post-image {
  object-fit: contain;
}

.post-image.is-loaded {
  opacity: 1;
  transform: scale(1);
}

.post-card:hover .post-image.is-loaded {
  transform: scale(1.01);
}

.post-card--contain:hover .post-image.is-loaded {
  transform: scale(1);
}

.post-image-placeholder {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.post-card__text-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-md);
  text-align: center;
}

.post-card__text-preview-content {
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.post-image-placeholder--empty {
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--glass-bg-light);
  color: var(--color-text-tertiary);
  opacity: 0.5;
}

/* ========== Text-Only Post Placeholder ========== */
.post-image-placeholder--text {
  display: flex;
  align-items: flex-start;
  padding: var(--spacing-4);
  background: var(--glass-bg-light);
  overflow: hidden;
}

.post-text-preview {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  width: 100%;
  min-height: 0;
}

.post-text-preview__icon {
  color: var(--color-text-tertiary);
  opacity: 0.6;
  flex-shrink: 0;
}

.post-text-preview__content {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.6;
  color: var(--color-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 6;
  line-clamp: 6;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
  overflow-wrap: anywhere;
}

/* ========== Media-No-Thumbnail Placeholder ========== */
.post-image-placeholder--media {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-2);
  background: var(--glass-bg-light);
  color: var(--color-text-tertiary);
}

.post-media-hint__duration {
  font-size: var(--text-xs);
  font-weight: var(--font-semibold);
  font-variant-numeric: tabular-nums;
  color: var(--color-text-secondary);
}

.post-media-hint__label {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

/* ========== Image Overlay ========== */
.image-overlay {
  position: absolute;
  inset: 0;
  z-index: 1;
  background: linear-gradient(180deg, transparent 0%, transparent 50%, rgba(0, 0, 0, 0.15) 100%);
  pointer-events: none;
  transition: opacity var(--transition-fast);
}

.post-card:hover .image-overlay {
  opacity: 0;
}

/* ========== Content Section ========== */
.post-content {
  display: flex;
  flex-direction: column;
  gap: clamp(0.625rem, 0.9vw, 0.875rem);
  padding: clamp(
    var(--appearance-surface-padding-sm),
    1vw + 0.25rem,
    var(--appearance-surface-padding-md)
  );
  border-top: 1px solid rgba(148, 163, 184, 0.08);
}

.post-title {
  font-size: clamp(1rem, 1.1vw, 1.08rem);
  font-weight: var(--font-semibold);
  color: var(--color-text-primary);
  margin: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.35;
  transition: color var(--transition-fast);
  text-wrap: balance;
}

.post-excerpt {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  margin: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.6;
}

.post-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
}

.post-tag {
  display: inline-flex;
  align-items: center;
  min-block-size: calc(var(--appearance-chip-min-block-size) - 0.8125rem);
  padding-block: 0.1875rem;
  padding-inline: max(0.625rem, calc(var(--appearance-chip-padding-inline) * 0.6));
  border-radius: var(--radius-full);
  font-size: 0.6875rem;
  line-height: var(--appearance-ui-line-height);
  color: var(--color-text-secondary);
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.14);
}

.post-card:hover .post-title {
  color: var(--color-primary);
}

[data-color-mode='dark'] .post-tag {
  background: rgba(15, 23, 42, 0.78);
  border-color: rgba(255, 255, 255, 0.08);
  color: var(--color-gray-200);
}

.post-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-top: 0.125rem;
}

.post-author-wrapper {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  min-width: 0;
  flex: 1;
}

.post-author-avatar.public-author-avatar {
  width: 1.5rem;
  height: 1.5rem;
  border-radius: var(--radius-full);
  flex-shrink: 0;
  background: var(--glass-bg-subtle);
  border: 1px solid rgba(148, 163, 184, 0.16);
}

.post-author {
  font-size: var(--text-xs);
  font-weight: var(--font-medium);
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.post-stats {
  display: flex;
  gap: var(--spacing-2);
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  margin-inline-start: auto;
  flex-shrink: 0;
}

.post-stat {
  display: flex;
  align-items: center;
  gap: 0.1875rem;
  font-variant-numeric: tabular-nums;
  opacity: 0.82;
}

.post-stat svg {
  opacity: 0.62;
}

/* ========== Mobile - Disable Hover ========== */
@media (hover: none) {
  .post-card:hover .post-image.is-loaded {
    transform: scale(1);
  }
}

/* ========== Reduced Motion ========== */
@media (prefers-reduced-motion: reduce) {
  .post-image {
    transition: opacity 0.1s;
  }
}
</style>
