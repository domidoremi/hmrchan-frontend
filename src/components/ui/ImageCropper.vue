<template>
  <div
    class="image-cropper-overlay"
    data-lenis-prevent
    @pointerdown="onBackdropPointerDown"
    @pointerup="onBackdropPointerUp"
    @pointercancel="resetBackdropPointerGesture"
    @click="handleBackdropClick"
  >
    <div
      ref="dialogRef"
      class="image-cropper empty-surface"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
    >
      <header class="cropper-header">
        <h3 :id="titleId">{{ $t('profile.cropAvatar') }}</h3>
        <ControlButton
          class="close-btn"
          size="square"
          icon-only
          :aria-label="$t('common.close')"
          @click="cancel"
        >
          <template #start>
            <AnimatedIcon name="sparkle" :fallback-icon="X" size="md" />
          </template>
        </ControlButton>
      </header>

      <div class="cropper-body">
        <div class="crop-container" ref="containerRef">
          <img
            :key="imageSrc"
            ref="imageRef"
            :src="imageSrc"
            :alt="$t('common.cropPreview')"
            class="crop-image"
            :style="{ '--image-transform': imageTransform }"
            @load="onImageLoad"
            @error="onImageError"
          />
          <p v-if="imageLoadFailed" role="alert">{{ $t('error.mediaLoadFailed') }}</p>
          <p v-else-if="!imageReady" role="status">{{ $t('common.loading') }}</p>
          <div
            v-if="imageReady"
            class="crop-overlay"
            :class="{ circular: shape === 'circle' }"
            :style="cropBoxStyle"
            @mousedown="startGesture"
            @touchstart.prevent="startGesture"
          >
            <div class="crop-border" />
            <div
              v-for="handle in resizeHandles"
              :key="handle"
              :class="['resize-handle', handle]"
              @mousedown.stop="startGesture($event, handle)"
              @touchstart.prevent.stop="startGesture($event, handle)"
            />
          </div>
          <div v-if="imageReady" class="crop-grid" aria-hidden="true">
            <span v-for="line in 2" :key="`v-${line}`" class="grid-line vertical" />
            <span v-for="line in 2" :key="`h-${line}`" class="grid-line horizontal" />
          </div>
        </div>

        <div class="cropper-controls">
          <label class="control-label">
            {{ $t('profile.cropHorizontalPosition') }}
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              :aria-label="$t('profile.cropHorizontalPosition')"
              :disabled="!imageReady || imageSize.width <= cropBox.size"
              :value="cropPosition.x"
              @input="updateCropPosition($event, 'x')"
            />
          </label>
          <label class="control-label">
            {{ $t('profile.cropVerticalPosition') }}
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              :aria-label="$t('profile.cropVerticalPosition')"
              :disabled="!imageReady || imageSize.height <= cropBox.size"
              :value="cropPosition.y"
              @input="updateCropPosition($event, 'y')"
            />
          </label>
          <label class="control-label">
            {{ $t('profile.cropSize') }}
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              :aria-label="$t('profile.cropSize')"
              :aria-valuetext="cropSizeText"
              :disabled="!imageReady || maxCropSize === minCropSize"
              :value="cropSizePercent"
              @input="updateCropSize"
            />
          </label>
          <label class="control-label">
            {{ $t('profile.zoom') }}
            <input
              type="range"
              min="1"
              max="3"
              step="0.05"
              :aria-label="$t('profile.zoom')"
              :value="zoom"
              @input="updateZoom"
            />
          </label>
          <label class="control-label">
            {{ $t('profile.rotate') }}
            <input
              type="range"
              min="-180"
              max="180"
              step="1"
              :aria-label="$t('profile.rotate')"
              :value="rotation"
              @input="updateRotation"
            />
          </label>
          <div class="control-actions">
            <ControlButton class="ghost-btn" size="compact" @click="resetAdjustments">
              {{ $t('common.reset') }}
            </ControlButton>
          </div>
        </div>

        <div class="shape-selector">
          <ControlButton
            class="shape-btn"
            size="compact"
            :pressed="shape === 'circle'"
            @click="shape = 'circle'"
          >
            <template #start>
              <AnimatedIcon name="explore" :fallback-icon="Circle" size="md" />
            </template>
            {{ $t('profile.circleShape') }}
          </ControlButton>
          <ControlButton
            class="shape-btn"
            size="compact"
            :pressed="shape === 'square'"
            @click="shape = 'square'"
          >
            <template #start>
              <AnimatedIcon name="explore" :fallback-icon="Square" size="md" />
            </template>
            {{ $t('profile.squareShape') }}
          </ControlButton>
        </div>
      </div>

      <p v-if="cropFailed" class="field-error" role="alert">{{ $t('profile.cropFailed') }}</p>
      <footer class="cropper-footer">
        <Button variant="secondary" @click="cancel">
          {{ $t('common.cancel') }}
        </Button>
        <Button :disabled="!imageReady" :loading="isCropping" @click="crop">
          {{ $t('common.confirm') }}
        </Button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { X, Circle, Square } from '@lucide/vue'
import ControlButton from '@/components/appearance/ControlButton.vue'
import Button from './Button.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import { useFocusTrap } from '@/composables/useFocusTrap'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'
import { createResizeObserver } from '@/utils/modernAPIs'

interface Props {
  imageSrc: string
  outputSize?: number
}

const props = withDefaults(defineProps<Props>(), {
  outputSize: 256,
})

const emit = defineEmits<{
  crop: [blob: Blob]
  cancel: []
}>()

const containerRef = useTemplateRef<HTMLDivElement>('containerRef')
const imageRef = useTemplateRef<HTMLImageElement>('imageRef')
const dialogRef = useTemplateRef<HTMLElement>('dialogRef')
const { n } = useI18n()
const titleId = `${useId()}-title`
const shape = ref<'circle' | 'square'>('circle')
const imageReady = ref(false)
const imageLoadFailed = ref(false)
const cropFailed = ref(false)
const isCropping = ref(false)
let cropGeneration = 0
let loadedImage: HTMLImageElement | null = null
let resizeObserver: ResizeObserver | null = null

const imageSize = ref({ width: 0, height: 0 })
const imageOffset = ref({ x: 0, y: 0 })
const cropBox = ref({ x: 0, y: 0, size: 150 })
const zoom = ref(1)
const rotation = ref(0)
const maxCropSize = computed(() => Math.min(imageSize.value.width, imageSize.value.height))
const minCropSize = ref(0)
const cropPosition = computed(() => {
  const { x, y, size } = cropBox.value
  const { width, height } = imageSize.value
  return {
    x: width > size ? (x / (width - size)) * 100 : 0,
    y: height > size ? (y / (height - size)) * 100 : 0,
  }
})
const cropSizePercent = computed(() => {
  const range = maxCropSize.value - minCropSize.value
  return range > 0 ? ((cropBox.value.size - minCropSize.value) / range) * 100 : 100
})
const cropSizeText = computed(() =>
  imageReady.value
    ? n(cropBox.value.size / maxCropSize.value, { style: 'percent', maximumFractionDigits: 0 })
    : undefined
)

let gesture: {
  touchId: number | null
  handle: string
  x: number
  y: number
  box: typeof cropBox.value
} | null = null

const resizeHandles = ['nw', 'ne', 'sw', 'se']

const cropBoxStyle = computed(() => ({
  left: `${imageOffset.value.x + cropBox.value.x}px`,
  top: `${imageOffset.value.y + cropBox.value.y}px`,
  width: `${cropBox.value.size}px`,
  height: `${cropBox.value.size}px`,
}))

const imageTransform = computed(
  () => `translate(-50%, -50%) scale(${zoom.value}) rotate(${rotation.value}deg)`
)

function getCurrentImage(event: Event) {
  const img = imageRef.value
  return img && event.currentTarget === img && img.getAttribute('src') === props.imageSrc
    ? img
    : null
}

function onImageLoad(event: Event) {
  const img = getCurrentImage(event)
  if (!img) return
  if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    onImageError(event)
    return
  }
  loadedImage = img
  imageLoadFailed.value = false
  updateLayout()
}

function updateLayout() {
  const img = loadedImage
  const container = containerRef.value
  if (!img || !container) return

  const containerRect = container.getBoundingClientRect()
  if (containerRect.width <= 0 || containerRect.height <= 0) {
    imageReady.value = false
    invalidateCrop()
    onMouseUp()
    return
  }
  const scale = Math.min(
    containerRect.width / img.naturalWidth,
    containerRect.height / img.naturalHeight,
    1
  )

  const displayWidth = img.naturalWidth * scale
  const displayHeight = img.naturalHeight * scale

  const offset = {
    x: (containerRect.width - displayWidth) / 2,
    y: (containerRect.height - displayHeight) / 2,
  }
  const previousWidth = imageSize.value.width
  if (
    imageReady.value &&
    previousWidth === displayWidth &&
    imageOffset.value.x === offset.x &&
    imageOffset.value.y === offset.y
  )
    return

  onMouseUp()
  if (previousWidth > 0) {
    const ratio = displayWidth / previousWidth
    const { x, y, size } = cropBox.value
    minCropSize.value *= ratio
    cropBox.value = { x: x * ratio, y: y * ratio, size: size * ratio }
  } else {
    const maxSize = Math.min(displayWidth, displayHeight)
    minCropSize.value = Math.min(50, maxSize)
    const size = Math.max(minCropSize.value, Math.min(maxSize * 0.8, 200))
    cropBox.value = { x: (displayWidth - size) / 2, y: (displayHeight - size) / 2, size }
  }
  imageSize.value = { width: displayWidth, height: displayHeight }
  imageOffset.value = offset
  imageReady.value = true
}

function invalidateCrop() {
  cropGeneration += 1
  isCropping.value = false
}

function clearImage() {
  loadedImage = null
  imageSize.value = { width: 0, height: 0 }
  minCropSize.value = 0
  imageReady.value = false
  cropFailed.value = false
  invalidateCrop()
  onMouseUp()
}

function onImageError(event: Event) {
  if (!getCurrentImage(event)) return
  clearImage()
  imageLoadFailed.value = true
}

function startGesture(e: MouseEvent | TouchEvent, handle = '') {
  if (gesture || ('button' in e && e.button !== 0)) return
  const point = 'touches' in e ? e.touches[0] : e
  if (!point || ('touches' in e && e.touches.length !== 1)) return
  gesture = {
    touchId: 'identifier' in point ? point.identifier : null,
    handle,
    x: point.clientX,
    y: point.clientY,
    box: { ...cropBox.value },
  }
}

function onMouseMove(e: MouseEvent | TouchEvent) {
  if (!gesture) return
  if ('buttons' in e && !(e.buttons & 1)) {
    onMouseUp(e)
    return
  }
  const { touchId, handle, box } = gesture
  const point =
    'touches' in e
      ? Array.from(e.touches).find((touch) => touch.identifier === touchId)
      : touchId === null
        ? e
        : null
  if (!point) return
  const deltaX = point.clientX - gesture.x
  const deltaY = point.clientY - gesture.y

  if (!handle) {
    let newX = box.x + deltaX
    let newY = box.y + deltaY

    newX = Math.max(0, Math.min(newX, imageSize.value.width - cropBox.value.size))
    newY = Math.max(0, Math.min(newY, imageSize.value.height - cropBox.value.size))

    cropBox.value.x = newX
    cropBox.value.y = newY
  } else {
    let newX = box.x
    let newY = box.y

    const horizontal = handle.includes('e') ? deltaX : -deltaX
    const vertical = handle.includes('s') ? deltaY : -deltaY
    const delta =
      Math.abs(horizontal) === Math.abs(vertical)
        ? Math.max(horizontal, vertical)
        : Math.abs(horizontal) > Math.abs(vertical)
          ? horizontal
          : vertical

    let newSize = box.size + delta

    newSize = Math.max(minCropSize.value, Math.min(newSize, maxCropSize.value))

    if (handle.includes('w')) {
      newX = box.x + box.size - newSize
    }
    if (handle.includes('n')) {
      newY = box.y + box.size - newSize
    }

    newX = Math.max(0, Math.min(newX, imageSize.value.width - newSize))
    newY = Math.max(0, Math.min(newY, imageSize.value.height - newSize))

    cropBox.value = { x: newX, y: newY, size: newSize }
  }
}

function onMouseUp(event?: MouseEvent | TouchEvent | FocusEvent) {
  if (!gesture) return
  const { touchId } = gesture
  if (event instanceof MouseEvent && touchId !== null) return
  if (event && 'touches' in event) {
    if (touchId === null || Array.from(event.touches).some((touch) => touch.identifier === touchId))
      return
  }
  gesture = null
}

function encodeCrop(img: HTMLImageElement, done: BlobCallback) {
  const canvas = document.createElement('canvas')
  canvas.width = props.outputSize
  canvas.height = props.outputSize
  const ctx = canvas.getContext('2d')
  if (!ctx) return done(null)

  const cropLeft = imageOffset.value.x + cropBox.value.x
  const cropTop = imageOffset.value.y + cropBox.value.y
  const scaleToOutput = props.outputSize / cropBox.value.size

  if (shape.value === 'circle') {
    ctx.beginPath()
    ctx.arc(props.outputSize / 2, props.outputSize / 2, props.outputSize / 2, 0, Math.PI * 2)
    ctx.closePath()
    ctx.clip()
  }

  ctx.save()
  ctx.scale(scaleToOutput, scaleToOutput)
  ctx.translate(-cropLeft, -cropTop)
  const centerX = imageOffset.value.x + imageSize.value.width / 2
  const centerY = imageOffset.value.y + imageSize.value.height / 2
  ctx.translate(centerX, centerY)
  ctx.rotate((rotation.value * Math.PI) / 180)
  ctx.scale(zoom.value, zoom.value)
  ctx.drawImage(
    img,
    -imageSize.value.width / 2,
    -imageSize.value.height / 2,
    imageSize.value.width,
    imageSize.value.height
  )
  ctx.restore()
  canvas.toBlob(done, 'image/png', 0.95)
}

function crop() {
  if (!imageReady.value || isCropping.value || !imageRef.value) return

  const generation = ++cropGeneration
  cropFailed.value = false
  isCropping.value = true
  const finish = (blob: Blob | null) => {
    if (generation !== cropGeneration) return
    isCropping.value = false
    cropFailed.value = !blob
    if (blob) emit('crop', blob)
  }
  try {
    encodeCrop(imageRef.value, finish)
  } catch {
    finish(null)
  }
}

function cancel() {
  invalidateCrop()
  emit('cancel')
}

let backdropPointerGesture: {
  pointerId: number
  startedOnBackdrop: boolean
  endedOnBackdrop: boolean
} | null = null

function onBackdropPointerDown(event: PointerEvent) {
  backdropPointerGesture = {
    pointerId: event.pointerId,
    startedOnBackdrop: event.target === event.currentTarget,
    endedOnBackdrop: false,
  }
}

function onBackdropPointerUp(event: PointerEvent) {
  if (backdropPointerGesture?.pointerId === event.pointerId) {
    backdropPointerGesture.endedOnBackdrop = event.target === event.currentTarget
  }
}

function resetBackdropPointerGesture() {
  backdropPointerGesture = null
}

function handleBackdropClick(event: MouseEvent) {
  const gesture = backdropPointerGesture
  resetBackdropPointerGesture()
  if (event.target !== event.currentTarget) return
  // Cross-boundary pointer clicks can target the backdrop as their common ancestor.
  if (event.detail > 0 && gesture && (!gesture.startedOnBackdrop || !gesture.endedOnBackdrop))
    return
  cancel()
}

useFocusTrap(dialogRef, () => true, {
  autoFocus: true,
  restoreFocus: true,
  initialFocus: '.close-btn',
  escapeDeactivates: true,
  onEscape: cancel,
})

function updateZoom(event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  if (!Number.isNaN(value)) {
    zoom.value = value
  }
}

function updateCropPosition(event: Event, axis: 'x' | 'y') {
  if (!imageReady.value) return
  onMouseUp()
  const ratio = (event.target as HTMLInputElement).valueAsNumber / 100
  const dimension = imageSize.value[axis === 'x' ? 'width' : 'height']
  cropBox.value[axis] = (dimension - cropBox.value.size) * ratio
}

function updateCropSize(event: Event) {
  if (!imageReady.value) return
  onMouseUp()
  const ratio = (event.target as HTMLInputElement).valueAsNumber / 100
  const size = minCropSize.value + (maxCropSize.value - minCropSize.value) * ratio
  cropBox.value = {
    x: Math.min(cropBox.value.x, imageSize.value.width - size),
    y: Math.min(cropBox.value.y, imageSize.value.height - size),
    size,
  }
}

function updateRotation(event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  if (!Number.isNaN(value)) {
    rotation.value = value
  }
}

function resetAdjustments() {
  zoom.value = 1
  rotation.value = 0
}

watch(
  [
    shape,
    zoom,
    rotation,
    () => cropBox.value.x,
    () => cropBox.value.y,
    () => cropBox.value.size,
    () => props.outputSize,
  ],
  invalidateCrop,
  { flush: 'sync' }
)

watch(
  () => props.imageSrc,
  () => {
    clearImage()
    imageLoadFailed.value = false
    resetAdjustments()
  },
  { flush: 'sync' }
)

onMounted(() => {
  lockBodyScroll()
  resizeObserver = createResizeObserver(updateLayout)
  if (containerRef.value) resizeObserver?.observe(containerRef.value)
  document.addEventListener('mousemove', onMouseMove)
  document.addEventListener('mouseup', onMouseUp)
  document.addEventListener('touchmove', onMouseMove)
  document.addEventListener('touchend', onMouseUp)
  document.addEventListener('touchcancel', onMouseUp)
  window.addEventListener('blur', onMouseUp)
})

onUnmounted(() => {
  resizeObserver?.disconnect()
  invalidateCrop()
  unlockBodyScroll()
  document.removeEventListener('mousemove', onMouseMove)
  document.removeEventListener('mouseup', onMouseUp)
  document.removeEventListener('touchmove', onMouseMove)
  document.removeEventListener('touchend', onMouseUp)
  document.removeEventListener('touchcancel', onMouseUp)
  window.removeEventListener('blur', onMouseUp)
})
</script>

<style scoped>
.image-cropper-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.7);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: var(--z-modal);
  padding: var(--spacing-4);
}

.image-cropper {
  width: 100%;
  max-width: 500px;
  max-height: 90dvh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.image-cropper.empty-surface {
  animation: none;
}

.cropper-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--spacing-4);
  border-bottom: 1px solid var(--glass-border);
}

.cropper-header h3 {
  margin: 0;
  font-size: var(--text-lg);
}

.close-btn.page-control {
  min-inline-size: var(--ui-action-size);
  block-size: var(--ui-action-size);
  padding: 0;
  box-shadow: none;
}

.cropper-body {
  flex: 1;
  min-height: 0;
  padding: var(--spacing-4);
  overflow: hidden auto;
  overscroll-behavior: contain;
}

.crop-container {
  position: relative;
  width: 100%;
  height: 18.75rem;
  background: var(--color-surface);
  border-radius: var(--radius-md);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.crop-image {
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  user-select: none;
  -webkit-user-drag: none;
  position: absolute;
  left: 50%;
  top: 50%;
  transform: var(--image-transform, translate(-50%, -50%));
  transition: transform 0.2s ease;
  will-change: transform;
}

.crop-overlay {
  position: absolute;
  cursor: move;
  box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.5);
}

.crop-overlay.circular {
  border-radius: 50%;
}

.crop-border {
  position: absolute;
  inset: 0;
  border: 2px dashed var(--color-white);
  border-radius: inherit;
  pointer-events: none;
}

.resize-handle {
  position: absolute;
  width: 1rem;
  height: 1rem;
  background: var(--color-white);
  border: 2px solid var(--color-primary);
  border-radius: 50%;
}

.resize-handle.nw {
  top: -0.5rem;
  left: -0.5rem;
  cursor: nw-resize;
}

.resize-handle.ne {
  top: -0.5rem;
  right: -0.5rem;
  cursor: ne-resize;
}

.resize-handle.sw {
  bottom: -0.5rem;
  left: -0.5rem;
  cursor: sw-resize;
}

.resize-handle.se {
  bottom: -0.5rem;
  right: -0.5rem;
  cursor: se-resize;
}

.crop-grid {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.grid-line {
  position: absolute;
  background: rgba(255, 255, 255, 0.25);
}

.grid-line.vertical {
  top: 0;
  bottom: 0;
  width: 0.0625rem;
}

.grid-line.horizontal {
  left: 0;
  right: 0;
  height: 0.0625rem;
}

.grid-line.vertical:nth-child(1) {
  left: 33.333%;
}

.grid-line.vertical:nth-child(2) {
  left: 66.666%;
}

.grid-line.horizontal:nth-child(1) {
  top: 33.333%;
}

.grid-line.horizontal:nth-child(2) {
  top: 66.666%;
}

.cropper-controls {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  margin-top: var(--spacing-4);
  padding: var(--spacing-3);
  border-radius: var(--radius-lg);
  background: var(--glass-bg-light);
  border: 1px solid var(--glass-border);
}

.control-label {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.control-label input[type='range'] {
  accent-color: var(--color-primary);
}

.control-actions {
  display: flex;
  justify-content: flex-end;
}

.ghost-btn.page-control {
  border: 1px solid var(--color-border);
  background: transparent;
  border-radius: var(--radius-full);
  color: var(--color-text-secondary);
  box-shadow: none;
  transition:
    background var(--transition-fast),
    border-color var(--transition-fast),
    color var(--transition-fast);
}

.ghost-btn.page-control:hover,
.ghost-btn.page-control:focus-visible {
  background: var(--color-muted);
  color: var(--color-text-primary);
}

.shape-selector {
  display: flex;
  gap: var(--spacing-2);
  margin-top: var(--spacing-4);
  justify-content: center;
}

.shape-btn.page-control {
  min-inline-size: var(--ui-control-compact-min-inline-size);
  border-radius: var(--radius-md);
  color: var(--color-text-secondary);
  box-shadow: none;
}

.shape-btn.page-control:hover,
.shape-btn.page-control:focus-visible {
  background: var(--glass-bg-light);
  color: var(--color-text);
}

.shape-btn.page-control.page-control--active,
.shape-btn.page-control[aria-pressed='true'] {
  background: var(--color-primary);
  color: var(--color-on-primary);
  border-color: transparent;
}

.cropper-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-3);
  padding: var(--spacing-4);
  border-top: 1px solid var(--glass-border);
}
</style>
