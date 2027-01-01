<template>
  <Teleport to="body">
    <Transition name="lightbox-fade">
      <div
        v-if="isOpen"
        class="lightbox-overlay"
        role="dialog"
        aria-modal="true"
        :aria-label="$t('common.imageViewer')"
        @click.self="close"
      >
        <div
          ref="containerRef"
          class="lightbox-shell"
          tabindex="-1"
          @mousemove="showControlsTemporarily"
          @touchstart="showControlsTemporarily"
        >
          <header class="lightbox-header">
            <div v-if="hasMultiple" class="lightbox-title">
              <span class="lightbox-count">{{ currentIndex + 1 }} / {{ mediaList.length }}</span>
            </div>
            <div class="lightbox-header-actions">
              <button
                v-return-focus-on-remove
                v-if="allowDownload && isImageMedia"
                type="button"
                class="icon-btn"
                :aria-label="$t('common.download')"
                @click="downloadCurrent"
              >
                <AnimatedIcon name="explore" :fallback-icon="Download" size="sm" />
              </button>
              <button
                type="button"
                class="icon-btn"
                :aria-label="$t('common.close')"
                @click="close"
              >
                <AnimatedIcon name="sparkle" :fallback-icon="X" size="md" />
              </button>
            </div>
          </header>

          <Transition :name="transitionName" mode="out-in">
            <div
              v-if="currentMedia"
              v-return-focus-on-remove
              :key="currentMediaKey"
              class="lightbox-content"
              ref="contentRef"
              @wheel="handleWheel"
            >
              <div
                class="media-stage"
                :class="{ 'media-stage--video': currentMediaKind === 'video' }"
                :style="mediaStyle"
                @mousedown.left="startDrag"
                @touchstart="handleStageTouchStart"
                @touchmove="handleStageTouchMove"
                @touchend="handleStageTouchEnd"
                @touchcancel="resetGesture"
                @dblclick="toggleZoom"
              >
                <div v-if="isImageMedia && !isLoaded && !hasError" class="media-loading">
                  <span class="spinner spinner-lg" />
                </div>

                <div v-if="hasError" class="media-error glass-card">
                  <AnimatedIcon name="sparkle" :fallback-icon="AlertTriangle" size="lg" />
                  <p>{{ $t('error.mediaLoadFailed') || $t('common.loadingFailed') }}</p>
                  <div class="media-error-actions">
                    <Button size="sm" variant="secondary" @click="retryLoad">
                      <AnimatedIcon name="loading" :fallback-icon="RefreshCw" size="sm" />
                      {{ $t('common.retry') }}
                    </Button>
                    <Button size="sm" variant="ghost" @click="close">
                      {{ $t('common.close') }}
                    </Button>
                  </div>
                </div>

                <img
                  v-if="isImageMedia"
                  :key="currentMediaKey"
                  class="lightbox-media"
                  :class="{ 'is-loaded': isLoaded, 'is-dragging': isDragging }"
                  :src="fullSizeUrl"
                  :alt="alt"
                  draggable="false"
                  :data-media-key="currentMediaKey"
                  @load="onMediaLoad"
                  @error="onMediaError"
                />

                <VideoPlayer
                  ref="videoPlayer"
                  v-else-if="currentMediaKind === 'video'"
                  class="lightbox-media is-loaded"
                  :src="fullSizeUrl"
                  :poster="currentMediaSources.posterUrl || undefined"
                  :subtitles="currentMedia?.subtitles ?? null"
                  playsinline
                />
              </div>
            </div>
          </Transition>

          <button
            v-if="hasMultiple"
            v-return-focus-on-remove
            type="button"
            class="lightbox-nav prev"
            :aria-label="$t('common.previous')"
            @click="prev"
          >
            <AnimatedIcon name="explore" :fallback-icon="ChevronLeft" size="xl" />
          </button>
          <button
            v-if="hasMultiple"
            v-return-focus-on-remove
            type="button"
            class="lightbox-nav next"
            :aria-label="$t('common.next')"
            @click="next"
          >
            <AnimatedIcon name="explore" :fallback-icon="ChevronRight" size="xl" />
          </button>

          <div
            v-if="showImageToolbar"
            v-return-focus-on-remove
            class="lightbox-toolbar"
            :class="{ hidden: !controlsVisible }"
          >
            <button
              type="button"
              class="icon-btn"
              :aria-label="$t('common.zoomOut')"
              @click="zoomOut"
            >
              <AnimatedIcon name="explore" :fallback-icon="ZoomOut" size="sm" />
            </button>
            <div class="zoom-slider">
              <input
                type="range"
                min="0.5"
                max="4"
                step="0.25"
                :value="scale"
                :aria-label="$t('common.zoomSlider')"
                @keydown.left.right.stop
                @input="onZoomInput"
              />
            </div>
            <button
              type="button"
              class="icon-btn"
              :aria-label="$t('common.zoomIn')"
              @click="zoomIn"
            >
              <AnimatedIcon name="explore" :fallback-icon="ZoomIn" size="sm" />
            </button>
            <button
              type="button"
              class="icon-btn"
              :aria-label="$t('common.resetZoom')"
              @click="resetZoom"
            >
              <AnimatedIcon name="loading" :fallback-icon="RotateCcw" size="sm" />
            </button>
            <span class="zoom-indicator">{{ Math.round(scale * 100) }}%</span>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, watchPostEffect, onUnmounted, useTemplateRef } from 'vue'
import {
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Download,
  AlertTriangle,
  RefreshCw,
} from '@lucide/vue'
import { resolveMediaSources } from '@/utils/mediaOptimizer'
import { useFocusTrap } from '@/composables/useFocusTrap'
import { mediaSelectionKey, resolveRefreshedMediaIndex } from '@/utils/mediaSelection'
import { warmDecodedImage } from '@/utils/performance'
import VideoPlayer from './VideoPlayer.vue'
import { shouldIgnoreMediaShortcut } from './mediaShortcuts'
import Button from './Button.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'

export interface MediaItem {
  id: string
  file_type: string
  media_type?: string | null
  stream_url?: string | null
  thumbnail_url?: string | null
  file_path?: string | null
  thumbnail_path?: string | null
  width?: number | null
  height?: number | null
  duration?: number | null
  subtitles?:
    | Array<{
        language: string
        format?: string | null
        label?: string | null
        url?: string | null
        file_path?: string | null
        path?: string | null
      }>
    | null
    | undefined
}

const props = withDefaults(
  defineProps<{
    isOpen: boolean
    mediaList: MediaItem[]
    initialIndex?: number
    alt?: string
    allowDownload?: boolean
    showToolbar?: boolean
  }>(),
  {
    initialIndex: 0,
    alt: '',
    allowDownload: false,
    showToolbar: true,
  }
)

const emit = defineEmits<{
  close: [selectedIndex?: number]
  'update:isOpen': [value: boolean]
}>()

const containerRef = useTemplateRef<HTMLElement>('containerRef')
const contentRef = useTemplateRef<HTMLElement>('contentRef')
const videoPlayer = useTemplateRef<InstanceType<typeof VideoPlayer>>('videoPlayer')

const isLightboxOpen = computed(() => props.isOpen)
const { isTopMost } = useFocusTrap(containerRef, isLightboxOpen, {
  onEscape: handleEscape,
  initialFocus: '.lightbox-shell',
})

function normalizeMediaIndex(index: number) {
  const integerIndex = Number.isFinite(index) ? Math.trunc(index) : 0
  return Math.max(0, Math.min(integerIndex, props.mediaList.length - 1))
}

let hasNavigated = false
const currentIndex = ref(normalizeMediaIndex(props.initialIndex))
const isLoaded = ref(false)
const hasError = ref(false)
const imageReloadToken = ref(0)
const controlsVisible = ref(true)
const transitionName = ref('lightbox-slide-left')
const shouldFocusShell = ref(false)

const scale = ref(1)
const translateX = ref(0)
const translateY = ref(0)
const isDragging = ref(false)
const dragStart = ref({ x: 0, y: 0, translateX: 0, translateY: 0 })

const swipeStart = ref<{ x: number; y: number } | null>(null)
const swipeOffsetX = ref(0)
const swipeOffsetY = ref(0)
const isSwiping = ref(false)

const MIN_SCALE = 0.5
const MAX_SCALE = 4
const ZOOM_STEP = 0.25
const CONTROLS_HIDE_DELAY = 2500
let controlsTimer: ReturnType<typeof setTimeout> | null = null
let ownsBodyScrollLock = false

function releaseBodyScrollLock() {
  if (!ownsBodyScrollLock) return
  ownsBodyScrollLock = false
  unlockBodyScroll()
}

const currentMedia = computed(() => props.mediaList[currentIndex.value] ?? null)
const currentMediaSources = computed(() => {
  const media = currentMedia.value
  return resolveMediaSources(media ? { media_id: media.id, ...media } : null)
})
const currentMediaKind = computed(() => currentMediaSources.value.kind)
const isImageMedia = computed(() => currentMediaKind.value === 'image')
const hasMultiple = computed(() => props.mediaList.length > 1)
const showImageToolbar = computed(() => props.showToolbar && isImageMedia.value)
const fullSizeUrl = computed(() => {
  const source = currentMediaSources.value
  return source.streamUrl || (source.kind === 'image' && source.displayUrl) || ''
})

const currentMediaKey = computed(
  () => `${currentMedia.value?.id ?? 'unknown'}-${imageReloadToken.value}`
)
function warmCurrentImage() {
  if (!isImageMedia.value || !fullSizeUrl.value) return
  void warmDecodedImage(fullSizeUrl.value)
}

const mediaStyle = computed(() => {
  const x = translateX.value + (scale.value <= 1 ? swipeOffsetX.value : 0)
  const y = translateY.value + (scale.value <= 1 ? swipeOffsetY.value : 0)

  return {
    transform: `translate(${x}px, ${y}px) scale(${scale.value})`,
    cursor: scale.value > 1 ? (isDragging.value ? 'grabbing' : 'grab') : 'default',
    transition: isDragging.value || isSwiping.value ? 'none' : 'transform 180ms var(--ease-out)',
  }
})

const openMediaKeys = computed(() => (props.isOpen ? props.mediaList.map(mediaSelectionKey) : null))

watch(
  [openMediaKeys, () => props.initialIndex],
  ([keys, initialIndex], [previousKeys, previousInitialIndex]) => {
    if (!keys) {
      unbindGlobalEvents()
      releaseBodyScrollLock()
      clearControlsTimer()
      return
    }
    if (!keys.length) {
      close()
      return
    }
    currentIndex.value =
      previousKeys && Object.is(previousInitialIndex, initialIndex)
        ? resolveRefreshedMediaIndex(
            currentIndex.value,
            previousKeys[currentIndex.value],
            props.mediaList
          )
        : normalizeMediaIndex(initialIndex)
    if (previousKeys) return
    hasNavigated = false
    bindGlobalEvents()
    lockBodyScroll()
    ownsBodyScrollLock = true
    shouldFocusShell.value = true
  },
  { immediate: true }
)

const vReturnFocusOnRemove = {
  beforeUnmount(element: HTMLElement) {
    if (props.isOpen && isTopMost() && element.contains(document.activeElement)) {
      containerRef.value?.focus({ preventScroll: true })
    }
  },
}

watchPostEffect(() => {
  if (!props.isOpen || !shouldFocusShell.value) return
  showControlsTemporarily()
  shouldFocusShell.value = false
})

watch(
  [isLightboxOpen, () => currentMedia.value?.id, currentMediaKind, fullSizeUrl],
  ([open]) => {
    if (!open || !currentMedia.value) return
    isLoaded.value = false
    hasError.value = false
    imageReloadToken.value += 1
    resetZoom()
    resetGesture()
    warmCurrentImage()
    prefetchAround(currentIndex.value)
  },
  { immediate: true }
)

function handleEscape() {
  if (!videoPlayer.value?.dismissPanel()) close()
}

function close() {
  emit('update:isOpen', false)
  // Merely dismissing a cached slide must not cancel a pending deep link.
  if (hasNavigated && currentMedia.value) emit('close', currentIndex.value)
  else emit('close')
}

function prev() {
  if (!hasMultiple.value) return
  hasNavigated = true
  transitionName.value = 'lightbox-slide-right'
  currentIndex.value = (currentIndex.value - 1 + props.mediaList.length) % props.mediaList.length
}

function next() {
  if (!hasMultiple.value) return
  hasNavigated = true
  transitionName.value = 'lightbox-slide-left'
  currentIndex.value = (currentIndex.value + 1) % props.mediaList.length
}

function isCurrentImageEvent(event: Event) {
  return (
    event.currentTarget instanceof HTMLImageElement &&
    event.currentTarget.dataset['mediaKey'] === currentMediaKey.value
  )
}

function onMediaLoad(event: Event) {
  if (!isCurrentImageEvent(event)) return
  isLoaded.value = true
  hasError.value = false
}

function onMediaError(event: Event) {
  if (!isCurrentImageEvent(event)) return
  hasError.value = true
}

function retryLoad(event: MouseEvent) {
  if (props.isOpen && event.currentTarget === document.activeElement && isTopMost()) {
    containerRef.value?.focus({ preventScroll: true })
  }
  hasError.value = false
  isLoaded.value = false
  imageReloadToken.value += 1
}

function zoomIn() {
  if (!isImageMedia.value) return
  setScale(scale.value + ZOOM_STEP)
}

function zoomOut() {
  if (!isImageMedia.value) return
  setScale(scale.value - ZOOM_STEP)
}

function resetZoom() {
  setScale(1)
}

function setScale(value: number, anchor?: { x: number; y: number }) {
  const nextScale = Math.max(MIN_SCALE, Math.min(value, MAX_SCALE))
  if (nextScale === scale.value) return
  if (isDragging.value || swipeStart.value) resetGesture()

  if (nextScale <= 1) {
    translateX.value = 0
    translateY.value = 0
  } else if (anchor && contentRef.value) {
    const rect = contentRef.value.getBoundingClientRect()
    const offsetX = anchor.x - (rect.left + rect.width / 2)
    const offsetY = anchor.y - (rect.top + rect.height / 2)
    const ratio = nextScale / scale.value
    translateX.value = (translateX.value - offsetX) * ratio + offsetX
    translateY.value = (translateY.value - offsetY) * ratio + offsetY
  }

  scale.value = nextScale
}

function onZoomInput(event: Event) {
  if (!isImageMedia.value) return
  const value = Number((event.target as HTMLInputElement).value)
  if (!Number.isNaN(value)) {
    setScale(value)
  }
}

function handleWheel(e: WheelEvent) {
  if (!isImageMedia.value || e.ctrlKey || e.metaKey || e.defaultPrevented) return
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
  e.preventDefault()
  const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP
  setScale(scale.value + delta, { x: e.clientX, y: e.clientY })
}

function toggleZoom(event: MouseEvent) {
  if (!isImageMedia.value) return
  if (scale.value > 1) {
    resetZoom()
    return
  }
  setScale(2, { x: event.clientX, y: event.clientY })
}

function startDrag(e: MouseEvent | TouchEvent) {
  if (!isImageMedia.value) return
  if (scale.value <= 1) return
  const point = 'touches' in e ? e.touches[0] : e
  if (!point) return

  isDragging.value = true
  dragStart.value = {
    x: point.clientX,
    y: point.clientY,
    translateX: translateX.value,
    translateY: translateY.value,
  }

  document.addEventListener('mousemove', onDrag)
  document.addEventListener('mouseup', stopDrag)
  document.addEventListener('touchmove', onDrag, { passive: false })
  document.addEventListener('touchend', stopDrag)
  document.addEventListener('touchcancel', stopDrag)
}

function handleStageTouchStart(e: TouchEvent) {
  if (!props.isOpen || !isImageMedia.value) return
  if (e.touches.length !== 1) return resetGesture()

  // When zoomed, drag to pan.
  if (scale.value > 1) {
    startDrag(e)
    return
  }

  const point = e.touches[0]
  if (!point) return

  swipeStart.value = { x: point.clientX, y: point.clientY }
  swipeOffsetX.value = 0
  swipeOffsetY.value = 0
  isSwiping.value = false
}

function handleStageTouchMove(e: TouchEvent) {
  if (!props.isOpen || !isImageMedia.value) return
  if (e.touches.length !== 1) return resetGesture()
  if (!swipeStart.value) return
  if (scale.value > 1) return

  const point = e.touches[0]
  if (!point) return

  const dx = point.clientX - swipeStart.value.x
  const dy = point.clientY - swipeStart.value.y

  // Lock direction by intent.
  if (Math.abs(dx) > Math.abs(dy) && hasMultiple.value) {
    isSwiping.value = true
    swipeOffsetX.value = dx
    swipeOffsetY.value = 0
    e.preventDefault()
    return
  }

  // Swipe down to close (when not zoomed)
  if (Math.abs(dy) > Math.abs(dx)) {
    isSwiping.value = true
    swipeOffsetY.value = dy
    swipeOffsetX.value = 0
    e.preventDefault()
  }
}

function handleStageTouchEnd(e: TouchEvent) {
  if (!props.isOpen || !isImageMedia.value) return
  if (e.touches.length) return resetGesture()
  if (scale.value > 1) return

  const dx = swipeOffsetX.value
  const dy = swipeOffsetY.value

  resetGesture()

  // Horizontal swipe => prev/next
  if (hasMultiple.value && Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy)) {
    if (dx < 0) {
      next()
    } else {
      prev()
    }
  }

  // Vertical swipe down => close
  if (dy > 120 && Math.abs(dy) > Math.abs(dx)) {
    close()
  }
}

function resetGesture() {
  swipeStart.value = null
  swipeOffsetX.value = 0
  swipeOffsetY.value = 0
  isSwiping.value = false
  stopDrag()
}

function onDrag(e: MouseEvent | TouchEvent) {
  if (!isDragging.value) return
  if ('buttons' in e && !(e.buttons & 1)) return stopDrag()
  if ('touches' in e && e.touches.length !== 1) return stopDrag()
  const point = 'touches' in e ? e.touches[0] : e
  if (!point) return
  e.preventDefault()
  const deltaX = point.clientX - dragStart.value.x
  const deltaY = point.clientY - dragStart.value.y
  translateX.value = dragStart.value.translateX + deltaX
  translateY.value = dragStart.value.translateY + deltaY
}

function stopDrag() {
  isDragging.value = false
  document.removeEventListener('mousemove', onDrag)
  document.removeEventListener('mouseup', stopDrag)
  document.removeEventListener('touchmove', onDrag)
  document.removeEventListener('touchend', stopDrag)
  document.removeEventListener('touchcancel', stopDrag)
}

function handleKeydown(e: KeyboardEvent) {
  if (shouldIgnoreMediaShortcut(e)) return
  if (!props.isOpen || !isTopMost()) return
  if (
    (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
    e.target instanceof Element &&
    e.target.closest('.vp')
  ) {
    return
  }

  switch (e.key) {
    case 'Escape':
      handleEscape()
      break
    case 'ArrowLeft':
      prev()
      break
    case 'ArrowRight':
      next()
      break
    case '+':
    case '=':
      zoomIn()
      break
    case '-':
      zoomOut()
      break
    case '0':
      resetZoom()
      break
  }
}

function showControlsTemporarily() {
  if (!props.isOpen) return
  controlsVisible.value = true
  clearControlsTimer()
  controlsTimer = setTimeout(() => {
    controlsVisible.value = false
  }, CONTROLS_HIDE_DELAY)
}

function clearControlsTimer() {
  if (controlsTimer) {
    clearTimeout(controlsTimer)
    controlsTimer = null
  }
}

function bindGlobalEvents() {
  document.addEventListener('keydown', handleKeydown)
  window.addEventListener('blur', resetGesture)
}

function unbindGlobalEvents() {
  document.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('blur', resetGesture)

  stopDrag()
}

function downloadCurrent() {
  if (!currentMedia.value) return
  const link = document.createElement('a')
  link.href = fullSizeUrl.value
  link.download = `media-${currentMedia.value.id}`
  link.rel = 'noopener'
  link.click()
}

function prefetchImage(url: string) {
  void warmDecodedImage(url)
}

function prefetchAround(index: number) {
  if (!hasMultiple.value) return
  const nextIndex = (index + 1) % props.mediaList.length
  const prevIndex = (index - 1 + props.mediaList.length) % props.mediaList.length
  const nextItem = props.mediaList[nextIndex]
  const prevItem = prevIndex === nextIndex ? null : props.mediaList[prevIndex]
  const nextSource = nextItem ? resolveMediaSources({ media_id: nextItem.id, ...nextItem }) : null
  const prevSource = prevItem ? resolveMediaSources({ media_id: prevItem.id, ...prevItem }) : null
  if (nextSource?.kind === 'image' && nextSource.streamUrl) {
    prefetchImage(nextSource.streamUrl)
  }
  if (prevSource?.kind === 'image' && prevSource.streamUrl) {
    prefetchImage(prevSource.streamUrl)
  }
}

onUnmounted(() => {
  unbindGlobalEvents()
  releaseBodyScrollLock()
  clearControlsTimer()
})
</script>

<style scoped src="../../styles/components/media-lightbox-view.css"></style>
