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
        ref="imageElement"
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
  onActivated,
  onDeactivated,
  onUnmounted,
  onRenderTracked,
  onRenderTriggered,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { Calendar, Eye, Film, Heart, Play } from '@lucide/vue'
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
  normalizeText,
} from './post-card/postCardModel'
import { usePostCardPresentation } from './post-card/usePostCardPresentation'
import { isVideoPost, shouldUpgradeThumbnailToOriginal } from './post-card/postCardMediaQuality'
import { usePostCardImageProbe } from './post-card/usePostCardImageProbe'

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
const isActive = ref(true)
const retryVersion = ref(0)
const imageProbe = usePostCardImageProbe(() => props.preferOriginalImage || shouldPrefetch())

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

const {
  displayAuthorName,
  displayTitle,
  cardExcerpt,
  cardTags,
  srOnlyCardLabel,
  platformIcon,
  platformAnimation,
  platformLabel,
} = usePostCardPresentation(props, t)

const imageElement = ref<HTMLImageElement | null>(null)
const isImageLoaded = ref(false)
const shouldRenderImage = ref(true)
const imageWidth = ref(640)
const imageHeight = ref(360)

let detailPrefetch: { postId: string } | null = null
let isUnmounted = false
let preloadedLargeImageUrl: string | null = null

const effectiveThumbnailSize = computed(() => {
  if (props.thumbnailSize === 'responsive') {
    return 'large'
  }
  return props.thumbnailSize
})

const thumbnailSrc = computed(() => {
  void retryVersion.value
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
    onCleanup(imageProbe.cancel)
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

function retryImage() {
  if (!props.post.thumbnail_url) return
  const mediaId = extractMediaIdFromUrl(props.post.thumbnail_url)
  const size = props.preferOriginalImage ? 'large' : effectiveThumbnailSize.value
  if (!thumbnailFailed.value && !(mediaId && thumbnailCache.isFailed(mediaId, size))) return
  if (mediaId) {
    thumbnailCache.delete(mediaId, size)
  }
  imageProbe.cancel()
  thumbnailFailed.value = false
  preferredOriginalSrc.value = null
  highQualitySrc.value = null
  qualityUpgradeAttempted.value = false
  shouldRenderImage.value = true
  isImageLoaded.value = false
  retryVersion.value++
  if (props.preferOriginalImage) resolvePreferredOriginalSource()
}

watch(
  [thumbnailSrc, thumbnailFailed, isActive],
  ([source, failed, active], _, onCleanup) => {
    if (!active || !props.post.thumbnail_url || (!failed && (source || props.preferOriginalImage)))
      return
    window.addEventListener('online', retryImage, { once: true })
    onCleanup(() => window.removeEventListener('online', retryImage))
  },
  { immediate: true, flush: 'sync' }
)

onActivated(() => {
  if (isActive.value) return
  isActive.value = true
  retryImage()
})
onDeactivated(() => {
  isActive.value = false
})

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
    void imageProbe.probe(thumbnailUrl, (stream) => {
      preferredOriginalSrc.value = stream ?? getMediaThumbnailUrl(mediaId, 'large')
    })
  }
}

function preloadLargeImage() {
  if (!isActive.value || !shouldPreloadLargeImageOnHover.value || !shouldPrefetch()) return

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
  const img = imageElement.value
  if (!isActive.value || !img || event.currentTarget !== img) return

  if (
    props.post.thumbnail_url &&
    !props.preferOriginalImage &&
    !hasVideoMedia.value &&
    shouldPrefetch() &&
    shouldUpgradeThumbnailToOriginal({
      attempted: qualityUpgradeAttempted.value,
      pending: imageProbe.isPending(),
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
    void imageProbe.probe(props.post.thumbnail_url, (stream) => {
      if (stream && shouldPrefetch()) highQualitySrc.value = stream
    })
  }

  if (img.naturalWidth && img.naturalHeight) {
    const ratio = (img.naturalWidth / img.naturalHeight).toFixed(4)

    setAspectRatioCache(props.post.id, ratio)
  }
  isImageLoaded.value = true

  emit('height-change')
}

function onImageError(event: Event) {
  if (!isActive.value || event.currentTarget !== imageElement.value) return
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
  const size = props.preferOriginalImage ? 'large' : effectiveThumbnailSize.value || 'medium'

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
    !isUnmounted && isActive.value && props.post.id === postId && shouldPrefetchDetailOnHover.value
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

<style scoped src="./post-card/post-card-view.css"></style>
