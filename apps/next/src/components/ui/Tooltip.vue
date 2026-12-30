<template>
  <div
    class="ui-tooltip-trigger"
    @mouseenter="showTooltip"
    @mouseleave="hideTooltip"
    @focusin="showTooltip"
    @focusout="hideTooltip"
  >
    <slot />
    <Teleport to="body">
      <Transition name="tooltip">
        <div
          v-if="isVisible"
          :id="tooltipId"
          class="ui-tooltip"
          :class="`ui-tooltip--${side}`"
          :style="tooltipStyle"
          role="tooltip"
        >
          <slot name="content">{{ content }}</slot>
          <span class="ui-tooltip__arrow" />
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onDeactivated, onUnmounted, useId, watchPostEffect } from 'vue'

defineOptions({ name: 'UiTooltip' })

interface Props {
  content?: string
  side?: 'top' | 'right' | 'bottom' | 'left'
  delay?: number
}

const props = withDefaults(defineProps<Props>(), {
  side: 'top',
  delay: 200,
})
defineSlots<{
  default?: () => unknown
  content?: () => unknown
}>()

const tooltipId = `${useId()}-tooltip`
const isVisible = ref(false)
const isHovered = ref(false)
const focusedElement = ref<Element | null>(null)
const triggerRect = ref<DOMRect | null>(null)
let showTimeout: ReturnType<typeof setTimeout> | null = null
let isDismissed = false

watchPostEffect((onCleanup) => {
  const element = focusedElement.value
  if (!element || !isVisible.value) return

  const descriptions = () =>
    (element.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean)
  const ids = descriptions()
  if (ids.includes(tooltipId)) return
  element.setAttribute('aria-describedby', [...ids, tooltipId].join(' '))

  onCleanup(() => {
    const remaining = descriptions().filter((id) => id !== tooltipId)
    if (remaining.length) element.setAttribute('aria-describedby', remaining.join(' '))
    else element.removeAttribute('aria-describedby')
  })
})

const tooltipStyle = computed(() => {
  if (!triggerRect.value) return {}

  const rect = triggerRect.value
  const offset = 8

  switch (props.side) {
    case 'top':
      return {
        left: `${rect.left + rect.width / 2}px`,
        top: `${rect.top - offset}px`,
        transform: 'translateX(-50%) translateY(-100%)',
      }
    case 'bottom':
      return {
        left: `${rect.left + rect.width / 2}px`,
        top: `${rect.bottom + offset}px`,
        transform: 'translateX(-50%)',
      }
    case 'left':
      return {
        left: `${rect.left - offset}px`,
        top: `${rect.top + rect.height / 2}px`,
        transform: 'translateX(-100%) translateY(-50%)',
      }
    case 'right':
      return {
        left: `${rect.right + offset}px`,
        top: `${rect.top + rect.height / 2}px`,
        transform: 'translateY(-50%)',
      }
    default:
      return {}
  }
})

function showTooltip(event: Event) {
  const target = event.currentTarget as HTMLElement
  if (event.type === 'mouseenter') isHovered.value = true
  else if (event.target instanceof Element) focusedElement.value = event.target
  if (isDismissed) return
  triggerRect.value = target.getBoundingClientRect()

  clearShowTimeout()
  document.addEventListener('keydown', handleKeydown)
  window.addEventListener('scroll', hideTooltipOnMovement, true)
  window.addEventListener('resize', hideTooltipOnMovement)
  showTimeout = setTimeout(() => {
    showTimeout = null
    isVisible.value = isHovered.value || focusedElement.value !== null
  }, props.delay)
}

function hideTooltip(event: Event) {
  if (event.type === 'mouseleave') {
    isHovered.value = false
  } else {
    const target = event.currentTarget
    const nextTarget = (event as FocusEvent).relatedTarget
    if (
      target instanceof HTMLElement &&
      nextTarget instanceof Node &&
      target.contains(nextTarget)
    ) {
      return
    }
    focusedElement.value = null
  }

  if (isHovered.value || focusedElement.value) return
  isDismissed = false
  clearShowTimeout()
  removeInteractionListeners()
  isVisible.value = false
}

function removeInteractionListeners() {
  document.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('scroll', hideTooltipOnMovement, true)
  window.removeEventListener('resize', hideTooltipOnMovement)
}

function clearShowTimeout() {
  if (showTimeout) {
    clearTimeout(showTimeout)
    showTimeout = null
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
  isDismissed = true
  clearShowTimeout()
  isVisible.value = false
  removeInteractionListeners()
}

function hideTooltipOnMovement() {
  clearShowTimeout()
  removeInteractionListeners()
  isVisible.value = false
  isHovered.value = false
  isDismissed = false
}

function resetTooltip() {
  hideTooltipOnMovement()
  focusedElement.value = null
}

onDeactivated(resetTooltip)
onUnmounted(resetTooltip)
</script>

<style scoped>
.ui-tooltip-trigger {
  display: inline-flex;
}

.ui-tooltip {
  position: fixed;
  z-index: var(--z-tooltip);
  max-width: 20rem;
  padding: 0.375rem 0.75rem;
  font-size: var(--text-xs);
  font-weight: var(--font-medium);
  color: var(--color-white);
  background: var(--color-gray-900);
  border-radius: var(--radius);
  box-shadow: var(--shadow-md);
  pointer-events: none;
}

[data-color-mode='dark'] .ui-tooltip {
  background: var(--color-gray-100);
  color: var(--color-gray-900);
}

.ui-tooltip__arrow {
  position: absolute;
  width: 0.5rem;
  height: 0.5rem;
  background: inherit;
  transform: rotate(45deg);
}

.ui-tooltip--top .ui-tooltip__arrow {
  bottom: -0.25rem;
  left: 50%;
  margin-left: -0.25rem;
}

.ui-tooltip--bottom .ui-tooltip__arrow {
  top: -0.25rem;
  left: 50%;
  margin-left: -0.25rem;
}

.ui-tooltip--left .ui-tooltip__arrow {
  right: -0.25rem;
  top: 50%;
  margin-top: -0.25rem;
}

.ui-tooltip--right .ui-tooltip__arrow {
  left: -0.25rem;
  top: 50%;
  margin-top: -0.25rem;
}

/* Transition */
.tooltip-enter-active,
.tooltip-leave-active {
  transition:
    opacity 150ms var(--ease-out),
    transform 150ms var(--ease-out);
}

.tooltip-enter-from,
.tooltip-leave-to {
  opacity: 0;
}

.ui-tooltip--top.tooltip-enter-from,
.ui-tooltip--top.tooltip-leave-to {
  transform: translateX(-50%) translateY(calc(-100% + 4px));
}

.ui-tooltip--bottom.tooltip-enter-from,
.ui-tooltip--bottom.tooltip-leave-to {
  transform: translateX(-50%) translateY(-4px);
}

.ui-tooltip--left.tooltip-enter-from,
.ui-tooltip--left.tooltip-leave-to {
  transform: translateX(calc(-100% + 4px)) translateY(-50%);
}

.ui-tooltip--right.tooltip-enter-from,
.ui-tooltip--right.tooltip-leave-to {
  transform: translateX(-4px) translateY(-50%);
}
</style>
