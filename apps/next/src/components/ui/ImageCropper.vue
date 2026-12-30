<template>
  <div
    class="image-cropper-overlay"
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

      <div v-show="cropError !== 'load'" class="cropper-body">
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
          <div
            v-if="isImageReady"
            class="crop-overlay"
            role="group"
            :tabindex="isCropping ? -1 : 0"
            :aria-disabled="isCropping"
            :aria-label="$t('profile.cropArea')"
            :aria-describedby="cropHintId"
            :class="{ circular: shape === 'circle' }"
            :style="cropBoxStyle"
            @keydown="adjustCropByKeyboard"
            @mousedown.left="startDrag"
            @touchstart.prevent="startDrag"
          >
            <span class="sr-only" role="status">{{
              $t('profile.cropPosition', cropPosition)
            }}</span>
            <div class="crop-border" />
            <div
              v-for="handle in resizeHandles"
              :key="handle"
              :class="['resize-handle', handle]"
              @mousedown.left.stop="startDrag($event, handle)"
              @touchstart.prevent.stop="startDrag($event, handle)"
            />
          </div>
          <div class="crop-grid" aria-hidden="true">
            <span v-for="line in 2" :key="`v-${line}`" class="grid-line vertical" />
            <span v-for="line in 2" :key="`h-${line}`" class="grid-line horizontal" />
          </div>
        </div>
        <p v-if="isImageReady" :id="cropHintId" class="crop-keyboard-hint">
          {{ $t('profile.cropKeyboardHint') }}
        </p>

        <div class="cropper-controls">
          <label class="control-label">
            {{ $t('profile.zoom') }}
            <input
              type="range"
              min="1"
              max="3"
              step="0.05"
              :aria-label="$t('profile.zoom')"
              :disabled="isCropping"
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
              :disabled="isCropping"
              :value="rotation"
              @input="updateRotation"
            />
          </label>
          <div class="control-actions">
            <ControlButton
              class="ghost-btn"
              size="compact"
              :disabled="isCropping"
              @click="resetAdjustments"
            >
              {{ $t('common.reset') }}
            </ControlButton>
          </div>
        </div>

        <div class="shape-selector">
          <ControlButton
            class="shape-btn"
            size="compact"
            :pressed="shape === 'circle'"
            :disabled="isCropping"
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
            :disabled="isCropping"
            @click="shape = 'square'"
          >
            <template #start>
              <AnimatedIcon name="explore" :fallback-icon="Square" size="md" />
            </template>
            {{ $t('profile.squareShape') }}
          </ControlButton>
        </div>
      </div>

      <p v-if="cropError" class="cropper-error" role="alert">
        {{ cropError === 'load' ? $t('profile.avatarLoadFailed') : $t('profile.avatarCropFailed') }}
      </p>
      <footer class="cropper-footer">
        <Button variant="secondary" @click="cancel">
          {{ $t('common.cancel') }}
        </Button>
        <Button :disabled="!isImageReady" :loading="isCropping" @click="crop">
          {{ cropError === 'export' ? $t('common.retry') : $t('common.confirm') }}
        </Button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, useId, useTemplateRef } from 'vue'
import { X, Circle, Square } from '@lucide/vue'
import ControlButton from '@/components/appearance/ControlButton.vue'
import Button from './Button.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import { useFocusTrap } from '@/composables/useFocusTrap'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'
import { createResizeObserver } from '@/utils/modernAPIs'
import { findChangedTouch } from '@/utils/touch'
import { createCropBounds } from './cropBounds'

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
const titleId = `${useId()}-title`
const cropHintId = `${useId()}-crop-hint`
const shape = ref<'circle' | 'square'>('circle')

const imageSize = ref({ width: 0, height: 0 })
const imageOffset = ref({ x: 0, y: 0 })
const cropBox = ref({ x: 0, y: 0, size: 150 })
const zoom = ref(1)
const rotation = ref(0)
const isImageReady = ref(false)
const isCropping = ref(false)
const cropError = ref<'load' | 'export' | null>(null)
let imageLoaded = false
let resizeObserver: ResizeObserver | null = null
let cropAttempt = 0

const resizeHandles = ['nw', 'ne', 'sw', 'se'] as const
type ResizeHandle = (typeof resizeHandles)[number]
let drag: {
  x: number
  y: number
  box: typeof cropBox.value
  handle: ResizeHandle | null
  touchId: number | null
} | null = null

const cropBoxStyle = computed(() => ({
  left: `${imageOffset.value.x + cropBox.value.x}px`,
  top: `${imageOffset.value.y + cropBox.value.y}px`,
  width: `${cropBox.value.size}px`,
  height: `${cropBox.value.size}px`,
}))

const cropBounds = computed(() =>
  createCropBounds(imageSize.value, imageOffset.value, zoom.value, rotation.value, shape.value)
)
const cropPosition = computed(() => cropBounds.value.position(cropBox.value))

function refitCrop() {
  stopDrag()
  cropBox.value = cropBounds.value.place(cropBox.value)
}

watch([zoom, rotation, shape], () => {
  if (isImageReady.value) refitCrop()
})

const minCropSize = computed(() =>
  Math.min(50, Math.min(imageSize.value.width, imageSize.value.height) / 2)
)

const imageTransform = computed(
  () => `translate(-50%, -50%) scale(${zoom.value}) rotate(${rotation.value}deg)`
)

function resetCropState() {
  invalidateCrop()
  stopDrag()
  imageLoaded = false
  cropError.value = null
  isImageReady.value = false
}

function invalidateCrop() {
  cropAttempt += 1
  isCropping.value = false
}

watch(
  [
    zoom,
    rotation,
    shape,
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
    resetCropState()
    resetAdjustments()
  },
  { flush: 'sync' }
)

function getCurrentImage(event: Event) {
  const image = imageRef.value
  return image && event.currentTarget === image && image.getAttribute('src') === props.imageSrc
    ? image
    : null
}

function onImageError(event: Event) {
  if (!getCurrentImage(event)) return
  resetCropState()
  cropError.value = 'load'
}

function onImageLoad(event: Event) {
  const image = getCurrentImage(event)
  if (!image) return
  if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
    onImageError(event)
    return
  }
  imageLoaded = true
  updateCropLayout()
}

function updateCropLayout() {
  const img = imageRef.value
  const container = containerRef.value
  if (!imageLoaded || !img || !container) return

  const containerRect = container.getBoundingClientRect()
  if (!containerRect.width || !containerRect.height) {
    isImageReady.value = false
    invalidateCrop()
    stopDrag()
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

  if (isImageReady.value) {
    const ratio = displayWidth / imageSize.value.width
    if (ratio === 1 && offset.x === imageOffset.value.x && offset.y === imageOffset.value.y) return
    const { x, y, size } = cropBox.value
    cropBox.value = { x: x * ratio, y: y * ratio, size: size * ratio }
  } else {
    const size = Math.min(Math.min(displayWidth, displayHeight) * 0.8, 200)
    cropBox.value = {
      x: (displayWidth - size) / 2,
      y: (displayHeight - size) / 2,
      size,
    }
  }
  imageSize.value = { width: displayWidth, height: displayHeight }
  imageOffset.value = offset
  refitCrop()
  isImageReady.value = true
}

function startDrag(event: MouseEvent | TouchEvent, handle: ResizeHandle | null = null) {
  if (drag || !isImageReady.value || isCropping.value) return
  const point = 'changedTouches' in event ? event.changedTouches[0] : event
  if (!point) return
  drag = {
    x: point.clientX,
    y: point.clientY,
    box: { ...cropBox.value },
    handle,
    touchId: 'identifier' in point ? point.identifier : null,
  }
  if (drag.touchId !== null) {
    document.addEventListener('touchmove', moveDrag)
    document.addEventListener('touchend', stopDrag)
    document.addEventListener('touchcancel', stopDrag)
  } else {
    document.addEventListener('mousemove', moveDrag)
    document.addEventListener('mouseup', stopDrag)
  }
  window.addEventListener('blur', stopDrag)
}

function placeCrop(x: number, y: number, size: number) {
  cropBox.value = cropBounds.value.place({ x, y, size })
}

function adjustCropByKeyboard(event: KeyboardEvent) {
  if (
    isCropping.value ||
    drag ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return
  const { x, y, size } = cropBox.value
  const step = event.shiftKey ? 10 : 1
  switch (event.key) {
    case 'ArrowLeft':
      placeCrop(x - step, y, size)
      break
    case 'ArrowRight':
      placeCrop(x + step, y, size)
      break
    case 'ArrowUp':
      placeCrop(x, y - step, size)
      break
    case 'ArrowDown':
      placeCrop(x, y + step, size)
      break
    case '+':
    case '-': {
      const next =
        event.key === '+' ? size + 2 : Math.max(size - 2, Math.min(minCropSize.value, size))
      const offset = (size - next) / 2
      placeCrop(x + offset, y + offset, next)
      break
    }
    default:
      return
  }
  event.preventDefault()
  event.stopPropagation()
}

function moveDrag(event: MouseEvent | TouchEvent) {
  if (!drag) return
  const point = 'changedTouches' in event ? findChangedTouch(event, drag.touchId) : event
  if (!point) return
  const deltaX = point.clientX - drag.x
  const deltaY = point.clientY - drag.y
  const { x: boxX, y: boxY, size: boxSize } = drag.box

  if (!drag.handle) {
    placeCrop(boxX + deltaX, boxY + deltaY, boxSize)
  } else {
    const west = drag.handle.includes('w')
    const north = drag.handle.includes('n')
    const delta = ((west ? -deltaX : deltaX) + (north ? -deltaY : deltaY)) / 2
    const size = Math.max(Math.min(minCropSize.value, boxSize), boxSize + delta)
    cropBox.value = cropBounds.value.resize(drag.box, size, west, north)
  }
}

function stopDrag(event?: MouseEvent | TouchEvent | FocusEvent) {
  if (!drag) return
  if (event && 'button' in event && event.button !== 0) return
  if (event && 'changedTouches' in event && !findChangedTouch(event, drag.touchId)) return
  drag = null
  document.removeEventListener('mousemove', moveDrag)
  document.removeEventListener('mouseup', stopDrag)
  document.removeEventListener('touchmove', moveDrag)
  document.removeEventListener('touchend', stopDrag)
  document.removeEventListener('touchcancel', stopDrag)
  window.removeEventListener('blur', stopDrag)
}

function drawCrop(img: HTMLImageElement) {
  const canvas = document.createElement('canvas')
  canvas.width = props.outputSize
  canvas.height = props.outputSize
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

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
  return canvas
}

function crop() {
  if (!imageRef.value || !isImageReady.value || isCropping.value) return

  stopDrag()
  const attempt = ++cropAttempt
  cropError.value = null
  isCropping.value = true
  function finish(blob: Blob | null) {
    if (attempt !== cropAttempt) return
    isCropping.value = false
    if (blob) emit('crop', blob)
    else cropError.value = 'export'
  }

  try {
    const canvas = drawCrop(imageRef.value)
    if (!canvas) return finish(null)
    canvas.toBlob(finish, 'image/png', 0.95)
  } catch {
    finish(null)
  }
}

function cancel() {
  resetCropState()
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

onMounted(() => {
  lockBodyScroll()
  if (!containerRef.value) return
  resizeObserver = createResizeObserver(updateCropLayout)
  if (resizeObserver) resizeObserver.observe(containerRef.value)
  else window.addEventListener('resize', updateCropLayout)
})

onUnmounted(() => {
  resizeObserver?.disconnect()
  window.removeEventListener('resize', updateCropLayout)
  resetCropState()
  unlockBodyScroll()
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
  z-index: var(--z-modal-backdrop);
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
  padding: var(--spacing-4);
  overflow-y: auto;
}

.cropper-error {
  margin: 0;
  padding: var(--spacing-4);
  color: var(--color-error);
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

.crop-overlay:focus-visible {
  outline-offset: -4px;
  outline: 2px solid var(--color-primary);
}

.crop-keyboard-hint {
  margin-block: var(--spacing-2) 0;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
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
