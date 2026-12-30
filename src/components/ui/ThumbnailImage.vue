<template>
  <img
    v-if="shouldRenderImage"
    :key="`${resolvedSrc}:${loadState}`"
    ref="imageElement"
    v-bind="attrs"
    :src="resolvedSrc"
    :srcset="resolvedSrcset"
    :sizes="resolvedSizes"
    :alt="alt"
    :loading="loading"
    :decoding="decoding"
    :fetchpriority="fetchPriority"
    @error="handleImageError"
  />
  <slot v-else name="fallback" />
</template>

<script setup lang="ts">
defineOptions({
  name: 'ThumbnailImage',
  inheritAttrs: false,
})

import { computed, onActivated, onDeactivated, ref, useAttrs, watch } from 'vue'
import type { MediaThumbnailSize } from '@/utils/mediaOptimizer'
import { resolveThumbnailSrc, resolveThumbnailSrcset } from '@/utils/thumbnailPresentation'

interface Props {
  src?: string | null | undefined
  alt?: string
  size?: MediaThumbnailSize
  responsive?: boolean
  sizes?: string
  loading?: 'lazy' | 'eager'
  decoding?: 'async' | 'sync' | 'auto'
  fetchPriority?: 'high' | 'low' | 'auto'
}

const props = withDefaults(defineProps<Props>(), {
  src: null,
  alt: '',
  size: 'medium',
  responsive: false,
  loading: 'lazy',
  decoding: 'async',
  fetchPriority: 'auto',
})

const attrs = useAttrs()
const loadState = ref<'initial' | 'retry' | 'failed'>('initial')
const isActive = ref(true)
const imageElement = ref<HTMLImageElement | null>(null)

const resolvedSrc = computed(() => resolveThumbnailSrc(props.src, props.size))
const resolvedSrcset = computed(() =>
  props.responsive && loadState.value === 'initial' ? resolveThumbnailSrcset(props.src) : undefined
)
const resolvedSizes = computed(() => (resolvedSrcset.value ? props.sizes || undefined : undefined))
const shouldRenderImage = computed(() => Boolean(resolvedSrc.value && loadState.value !== 'failed'))

watch(resolvedSrc, () => {
  loadState.value = 'initial'
})

function retryImage() {
  if (loadState.value === 'failed') loadState.value = 'initial'
}

watch(
  [loadState, isActive],
  ([state, active], _, onCleanup) => {
    if (state !== 'failed' || !active) return
    window.addEventListener('online', retryImage, { once: true })
    onCleanup(() => window.removeEventListener('online', retryImage))
  },
  { flush: 'sync' }
)

onActivated(() => {
  retryImage()
  isActive.value = true
})
onDeactivated(() => {
  isActive.value = false
})

function handleImageError(event: Event) {
  const image = imageElement.value
  if (!image || event.currentTarget !== image) {
    return
  }

  loadState.value =
    resolvedSrcset.value && image.currentSrc && image.currentSrc !== image.src ? 'retry' : 'failed'
}
</script>
