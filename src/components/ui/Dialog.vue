<template>
  <Teleport to="body">
    <Transition name="dialog">
      <div
        v-if="isOpen"
        class="ui-dialog-overlay"
        data-lenis-prevent
        :style="overlayStyle"
        @pointerdown.capture="onOverlayPointerDown"
        @pointerup.capture="onOverlayPointerUp"
        @pointercancel.capture="resetOverlayPointerGesture"
        @click="handleOverlayClick"
      >
        <div
          ref="dialogRef"
          :class="dialogClass"
          :style="dialogDragStyle"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="labelledBy"
          :aria-describedby="describedBy"
          tabindex="-1"
          @touchstart.passive="onTouchStart"
          @touchmove.passive="onTouchMove"
          @touchend="onTouchEnd"
          @touchcancel="resetDragState"
        >
          <div v-if="showHeader" class="ui-dialog__header">
            <div class="ui-dialog__header-content">
              <h2 v-if="title || $slots['title']" :id="titleId" class="ui-dialog__title">
                <slot name="title">{{ title }}</slot>
              </h2>
              <p
                v-if="description || $slots['description']"
                :id="descriptionId"
                class="ui-dialog__description"
              >
                <slot name="description">{{ description }}</slot>
              </p>
            </div>
            <button
              v-if="showClose"
              type="button"
              class="ui-dialog__close"
              :aria-label="closeLabel"
              @click="close"
            >
              <AnimatedIcon
                name="sparkle"
                :fallback-icon="X"
                size="sm"
                class="ui-dialog__close-icon"
              />
            </button>
          </div>

          <div class="ui-dialog__content">
            <slot />
          </div>

          <div v-if="$slots['footer']" class="ui-dialog__footer">
            <slot name="footer" />
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import {
  computed,
  watch,
  onDeactivated,
  onUnmounted,
  ref,
  useId,
  useSlots,
  useTemplateRef,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import { useFocusTrap } from '@/composables/useFocusTrap'
import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'

defineOptions({ name: 'UiDialog' })

interface Props {
  isOpen?: boolean
  title?: string
  description?: string
  size?: 'sm' | 'default' | 'lg' | 'xl' | 'full'
  allowOverflow?: boolean
  showClose?: boolean
  closeOnOverlay?: boolean
  closeOnEscape?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  isOpen: false,
  size: 'default',
  allowOverflow: false,
  showClose: true,
  closeOnOverlay: true,
  closeOnEscape: true,
})
defineSlots<{
  title?: () => unknown
  description?: () => unknown
  default?: () => unknown
  footer?: () => unknown
}>()

const emit = defineEmits<{
  close: []
  'update:isOpen': [value: boolean]
}>()

const { t } = useI18n()
const slots = useSlots()
const dialogRef = useTemplateRef<HTMLElement>('dialogRef')
const baseId = useId()
const titleId = `${baseId}-title`
const descriptionId = `${baseId}-description`

const closeLabel = computed(() => t('common.close'))
const hasTitle = computed(() => Boolean(props.title || slots['title']))
const hasDescription = computed(() => Boolean(props.description || slots['description']))
const labelledBy = computed(() => (hasTitle.value ? titleId : undefined))
const describedBy = computed(() => (hasDescription.value ? descriptionId : undefined))
const isDialogOpen = computed(() => props.isOpen)

const showHeader = computed(() => {
  return hasTitle.value || hasDescription.value || props.showClose
})

const dialogClass = computed(() => [
  'ui-dialog',
  `ui-dialog--${props.size}`,
  { 'ui-dialog--allow-overflow': props.allowOverflow },
])

useFocusTrap(dialogRef, isDialogOpen, {
  autoFocus: true,
  restoreFocus: true,
  ...(props.showClose ? { initialFocus: '.ui-dialog__close' } : {}),
  escapeDeactivates: true,
  onEscape: () => {
    if (props.closeOnEscape) close()
  },
})

/* ── touch drag-to-dismiss ── */
const dragY = ref(0)
const isDragging = ref(false)
let isTouchActive = false
let touchStartY = 0
let touchStartX = 0
let directionLocked = false
let isVertical = false
const DISMISS_THRESHOLD = 120

function resetDragState() {
  isTouchActive = false
  dragY.value = 0
  isDragging.value = false
  directionLocked = false
  isVertical = false
}

function onTouchStart(e: TouchEvent) {
  resetDragState()
  if (e.touches.length !== 1) return
  const touch = e.touches[0]
  if (!touch) return
  isTouchActive = true
  touchStartY = touch.clientY
  touchStartX = touch.clientX
}

function onTouchMove(e: TouchEvent) {
  if (!isTouchActive) return
  if (e.touches.length !== 1) {
    resetDragState()
    return
  }
  const touch = e.touches[0]
  if (!touch) return
  const dy = touch.clientY - touchStartY
  const dx = touch.clientX - touchStartX

  if (!directionLocked) {
    if (Math.abs(dy) > 8 || Math.abs(dx) > 8) {
      directionLocked = true
      isVertical = Math.abs(dy) > Math.abs(dx)
    }
    return
  }

  if (!isVertical) return

  // Only allow dragging downward
  isDragging.value = true
  dragY.value = Math.max(0, dy)
}

function onTouchEnd(e: TouchEvent) {
  const shouldDismiss =
    e.touches.length === 0 && isTouchActive && isDragging.value && dragY.value > DISMISS_THRESHOLD
  resetDragState()
  if (shouldDismiss) {
    close()
  }
}

const dialogDragStyle = computed(() => {
  if (!isDragging.value || dragY.value === 0) return undefined
  return {
    transform: `translateY(${dragY.value}px)`,
    transition: 'none',
  }
})

const overlayStyle = computed(() => {
  if (!isDragging.value || dragY.value === 0) return undefined
  const progress = Math.min(dragY.value / DISMISS_THRESHOLD, 1)
  const opacity = 1 - progress * 0.6
  return {
    backgroundColor: `rgba(0, 0, 0, ${0.5 * opacity})`,
    transition: 'none',
  }
})

function close() {
  emit('close')
  emit('update:isOpen', false)
}

let overlayPointerGesture: {
  pointerId: number
  startedOnOverlay: boolean
  endedOnOverlay: boolean
} | null = null

function onOverlayPointerDown(event: PointerEvent) {
  overlayPointerGesture = {
    pointerId: event.pointerId,
    startedOnOverlay: event.target === event.currentTarget,
    endedOnOverlay: false,
  }
}

function onOverlayPointerUp(event: PointerEvent) {
  if (overlayPointerGesture?.pointerId === event.pointerId) {
    overlayPointerGesture.endedOnOverlay = event.target === event.currentTarget
  }
}

function resetOverlayPointerGesture() {
  overlayPointerGesture = null
}

function handleOverlayClick(event: MouseEvent) {
  const gesture = overlayPointerGesture
  resetOverlayPointerGesture()
  if (event.target !== event.currentTarget) return
  // A cross-boundary pointer click can target the backdrop as its common ancestor.
  if (event.detail > 0 && gesture && (!gesture.startedOnOverlay || !gesture.endedOnOverlay)) return
  if (props.closeOnOverlay) {
    close()
  }
}

watch(
  () => props.isOpen,
  (isOpen, wasOpen) => {
    resetOverlayPointerGesture()
    if (isOpen && !wasOpen) lockBodyScroll()
    if (!isOpen && wasOpen) unlockBodyScroll()
  },
  { immediate: true }
)
watch(() => props.isOpen, resetDragState)

onDeactivated(() => {
  if (props.isOpen) close()
})

onUnmounted(() => {
  if (props.isOpen) unlockBodyScroll()
})
</script>

<style scoped>
.ui-dialog-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal-backdrop);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-4);
  background: var(--ui-backdrop-dim);
  backdrop-filter: var(--ui-backdrop-blur);
  -webkit-backdrop-filter: var(--ui-backdrop-blur);
  overflow-y: auto;
}

.ui-dialog {
  position: relative;
  z-index: var(--z-modal);
  width: 100%;
  max-height: calc(100svh - var(--spacing-8));
  max-height: calc(100dvh - var(--spacing-8));
  display: flex;
  flex-direction: column;
  border-radius: var(--ui-radius-dialog, var(--component-panel-radius));
  background: var(--ui-surface-bg, var(--semantic-surface-base));
  backdrop-filter: var(--ui-backdrop-blur);
  -webkit-backdrop-filter: var(--ui-backdrop-blur);
  border: 0.0625rem solid var(--ui-surface-border, var(--semantic-border));
  box-shadow: var(--appearance-shadow-strong);
  overflow: hidden;
  color: var(--color-text-primary);
}

.ui-dialog--allow-overflow {
  overflow: visible;
}

.ui-dialog::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 0.0625rem;
  background: linear-gradient(
    90deg,
    transparent 0%,
    rgba(255, 255, 255, 0.35) 50%,
    transparent 100%
  );
  opacity: 0.5;
  pointer-events: none;
}

/* Sizes */
.ui-dialog--sm {
  max-width: 24rem;
}

.ui-dialog--default {
  max-width: 32rem;
}

.ui-dialog--lg {
  max-width: 48rem;
}

.ui-dialog--xl {
  max-width: 64rem;
}

.ui-dialog--full {
  max-width: calc(100vw - var(--spacing-8));
  max-height: calc(100svh - var(--spacing-8));
  max-height: calc(100dvh - var(--spacing-8));
}

/* Header */
.ui-dialog__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--spacing-4);
  padding: var(--spacing-5);
  flex-shrink: 0;
}

.ui-dialog__header-content {
  flex: 1;
  min-width: 0;
}

.ui-dialog__title {
  font-size: var(--text-lg);
  font-weight: var(--font-semibold);
  color: var(--color-foreground);
  margin: 0;
}

.ui-dialog__description {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  margin: var(--spacing-1) 0 0;
  line-height: var(--leading-relaxed);
}

.ui-dialog__close {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--ui-dialog-close-size);
  height: var(--ui-dialog-close-size);
  border-radius: var(--ui-radius-button, var(--component-control-radius));
  color: var(--color-text-secondary);
  transition:
    background-color 150ms var(--ease-out),
    color 150ms var(--ease-out);
}

.ui-dialog__close:hover {
  background: var(--ui-compat-surface-interactive-strong, var(--semantic-surface-muted));
  color: var(--color-text-primary);
}

.ui-dialog__close:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring-token);
}

.ui-dialog__close-icon {
  width: 1rem;
  height: 1rem;
}

/* Content */
.ui-dialog__content {
  flex: 1;
  overflow-y: auto;
  padding: 0 var(--spacing-5) var(--spacing-5);
}

.ui-dialog--allow-overflow .ui-dialog__content {
  overflow: visible;
}

/* Footer */
.ui-dialog__footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-2);
  padding: var(--spacing-4) var(--spacing-5);
  border-top: 0.0625rem solid var(--semantic-border);
  flex-shrink: 0;
}

/* Transition */
.dialog-enter-active,
.dialog-leave-active {
  transition: opacity 200ms var(--ease-out);
}

.dialog-enter-active .ui-dialog,
.dialog-leave-active .ui-dialog {
  transition:
    transform 200ms var(--ease-out),
    opacity 200ms var(--ease-out);
}

.dialog-enter-from,
.dialog-leave-to {
  opacity: 0;
}

.dialog-enter-from .ui-dialog,
.dialog-leave-to .ui-dialog {
  opacity: 0;
  transform: translateY(2rem);
}

@media (max-width: 640px) {
  .ui-dialog {
    max-width: calc(100vw - var(--spacing-8));
  }
}
</style>
