<template>
  <button
    ref="buttonRef"
    :class="buttonClass"
    :disabled="disabled || loading"
    :type="type"
    :aria-busy="loading ? 'true' : undefined"
    @click="handleClick"
    @pointerdown="pressSource = $event.button === 0 ? 'pointer' : null"
    @keydown.space="pressSource = 'keyboard'"
  >
    <span
      class="btn-ripple-container"
      aria-hidden="true"
      @animationend="activeRipple = null"
      @animationcancel="activeRipple = null"
    >
      <span
        v-if="activeRipple"
        :key="activeRipple.id"
        class="btn-ripple"
        :style="activeRipple.style"
      />
    </span>

    <span v-if="loading" class="btn-loader" aria-hidden="true">
      <span class="btn-loader-dot" />
      <span class="btn-loader-dot" />
      <span class="btn-loader-dot" />
    </span>

    <span class="btn-visual" :class="{ 'btn-visual--hidden': loading }">
      <component v-if="showLeftIcon" :is="icon" :size="iconSize" class="btn-icon-el" />
      <span v-if="hasDefaultSlot" class="btn-content">
        <slot />
      </span>
      <component v-if="showRightIcon" :is="icon" :size="iconSize" class="btn-icon-el" />
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, useSlots, useTemplateRef } from 'vue'
import type { Component, CSSProperties } from 'vue'
import { prefersReducedMotion } from '@/utils/performance'

interface Props {
  variant?:
    | 'primary'
    | 'secondary'
    | 'ghost'
    | 'danger'
    | 'success'
    | 'default'
    | 'destructive'
    | 'outline'
    | 'link'
  size?: 'sm' | 'md' | 'lg' | 'default' | 'icon'
  disabled?: boolean
  loading?: boolean
  icon?: Component | undefined
  iconPosition?: 'left' | 'right'
  fullWidth?: boolean
  type?: 'button' | 'submit' | 'reset'

  ripple?: boolean

  springAnimation?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'default',
  size: 'default',
  disabled: false,
  loading: false,
  iconPosition: 'left',
  fullWidth: false,
  type: 'button',
  ripple: true,
  springAnimation: true,
})
defineSlots<{
  default?: () => unknown
}>()

const emit = defineEmits<{
  click: [event: MouseEvent]
}>()

const slots = useSlots()

const buttonRef = useTemplateRef<HTMLButtonElement>('buttonRef')
const activeRipple = shallowRef<{ id: number; style: CSSProperties } | null>(null)
let rippleId = 0
const pressSource = ref<'pointer' | 'keyboard' | null>('pointer')

const VARIANT_MAP: Record<string, string> = {
  primary: 'default',
  default: 'default',
  destructive: 'destructive',
  danger: 'destructive',
  secondary: 'secondary',
  ghost: 'ghost',
  outline: 'outline',
  link: 'link',
  success: 'success',
}

const SIZE_MAP: Record<string, string> = {
  sm: 'sm',
  md: 'md',
  default: 'md',
  lg: 'lg',
  icon: 'icon',
}

const normalizedVariant = computed(() => VARIANT_MAP[props.variant] ?? 'default')
const normalizedSize = computed(() => SIZE_MAP[props.size] ?? 'md')
const hasDefaultSlot = computed(() => !!slots['default'])
const isIconOnly = computed(() => !!props.icon && !hasDefaultSlot.value)
const shouldUseRipple = computed(
  () => props.ripple && !(normalizedVariant.value === 'ghost' && normalizedSize.value === 'sm')
)

const buttonClass = computed(() => [
  'btn',
  `btn-${normalizedVariant.value}`,
  `btn-${normalizedSize.value}`,
  {
    'btn-loading': props.loading,
    'btn-full-width': props.fullWidth,
    'btn-icon-only': isIconOnly.value,
    'btn-with-spring': props.springAnimation && pressSource.value !== null,
    'btn-keyboard': pressSource.value === 'keyboard',
    'btn-with-ripple': shouldUseRipple.value,
  },
])

const iconSize = computed(() => {
  const sizes: Record<string, number> = { sm: 16, md: 18, lg: 20, icon: 18 }
  return sizes[normalizedSize.value] ?? 18
})

const showLeftIcon = computed(() => !!props.icon && props.iconPosition === 'left')
const showRightIcon = computed(() => !!props.icon && props.iconPosition === 'right')

function createRipple(event: MouseEvent) {
  if (!shouldUseRipple.value || !buttonRef.value) return
  const mode = document.documentElement.getAttribute('data-motion')
  const bodyMode = document.body.dataset['motion']
  if (
    mode === 'none' ||
    mode === 'reduced' ||
    bodyMode === 'none' ||
    bodyMode === 'reduced' ||
    prefersReducedMotion()
  )
    return

  const rect = buttonRef.value.getBoundingClientRect()
  activeRipple.value = {
    id: ++rippleId,
    style: {
      left: event.detail ? `${event.clientX - rect.left}px` : '50%',
      top: event.detail ? `${event.clientY - rect.top}px` : '50%',
      '--ripple-size': `${Math.max(rect.width, rect.height) * 2.5}px`,
    },
  }
}

function handleClick(event: MouseEvent) {
  if (!props.disabled && !props.loading) {
    createRipple(event)
    emit('click', event)
  }
}
</script>

<style scoped>
.btn {
  position: relative;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-inline-size: var(--ui-control-min-inline-size);
  gap: var(--spacing-2);
  font-weight: var(--font-medium);
  border-radius: var(--ui-radius-button, var(--component-control-radius));
  cursor: pointer;
  transition-property: color, background-color, border-color, box-shadow;
  transition-duration: 150ms;
  transition-timing-function: var(--ease-out);
  border: 0.0625rem solid transparent;
  outline: none;
  white-space: nowrap;
  user-select: none;
  overflow: hidden;
  transform-origin: center;
  will-change: transform;
  box-shadow: var(--button-inner-highlight, inset 0 0.0625rem 0 rgba(255, 255, 255, 0.22));
  line-height: var(--appearance-ui-line-height);
}

.btn-ripple-container {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: inherit;
  pointer-events: none;
}

.btn-ripple-container .btn-ripple {
  position: absolute;
  border-radius: 50%;
  background: currentColor;
  opacity: 0;
  transform: translate(-50%, -50%);
  pointer-events: none;
  width: var(--ripple-size, 0);
  height: var(--ripple-size, 0);
  animation: btn-ripple-expand 0.6s ease-out forwards;
}

@keyframes btn-ripple-expand {
  0% {
    transform: translate(-50%, -50%) scale(0);
    opacity: 0.35;
  }
  100% {
    transform: translate(-50%, -50%) scale(1);
    opacity: 0;
  }
}

@media (prefers-reduced-motion: no-preference) {
  :root:not([data-motion='none'], [data-motion='reduced'])
    .btn-with-spring:enabled:active:is(:hover, .btn-keyboard) {
    transform: scale(0.96);
  }
}

.btn:not(:disabled) {
  transition-property: color, background-color, border-color, box-shadow, transform;
}

/* Loader Animation */
.btn-loader {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: 50%;
  display: flex;
  align-items: center;
  gap: 0.25rem;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.btn-loader-dot {
  width: 0.375rem;
  height: 0.375rem;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.6;
  animation: btn-loader-bounce 1.4s ease-in-out infinite both;
}

.btn-loader-dot:nth-child(1) {
  animation-delay: -0.32s;
}

.btn-loader-dot:nth-child(2) {
  animation-delay: -0.16s;
}

@keyframes btn-loader-bounce {
  0%,
  80%,
  100% {
    transform: scale(0.6);
  }
  40% {
    transform: scale(1);
  }
}

/* Icon element */
.btn-icon-el {
  flex-shrink: 0;
  transition: transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
  transform: translate3d(0, var(--appearance-inline-icon-offset), 0);
}

.btn:hover:not(:disabled) .btn-icon-el {
  transform: translate3d(0, var(--appearance-inline-icon-offset), 0) scale(1.1);
}

/* Sizes */
.btn-sm {
  min-block-size: var(--ui-control-height-sm);
  padding-block: var(--ui-control-padding-y-sm);
  padding-inline: var(--ui-control-padding-x-sm);
  font-size: var(--text-xs);
}

.btn-md {
  min-block-size: var(--ui-control-height-md);
  padding-block: var(--ui-control-padding-y-md);
  padding-inline: var(--ui-control-padding-x-md);
  font-size: var(--text-sm);
}

.btn-lg {
  min-block-size: var(--ui-control-height-lg);
  padding-block: var(--ui-control-padding-y-lg);
  padding-inline: var(--ui-control-padding-x-lg);
  font-size: var(--text-base);
}

.btn-icon {
  min-inline-size: var(--ui-action-size);
  block-size: var(--ui-control-height-md);
  inline-size: var(--ui-action-size);
  padding: 0;
}

.btn-icon-only.btn-sm {
  min-inline-size: var(--ui-control-height-sm);
  block-size: var(--ui-control-height-sm);
  inline-size: var(--ui-control-height-sm);
}

.btn-icon-only.btn-lg {
  min-inline-size: var(--ui-control-height-lg);
  block-size: var(--ui-control-height-lg);
  inline-size: var(--ui-control-height-lg);
}

/* Variants */
.btn-default {
  background: linear-gradient(145deg, var(--color-primary), var(--color-primary-light));
  color: var(--color-on-primary);
  box-shadow: var(--shadow-sm);
}

.btn-default:hover:not(:disabled) {
  background: linear-gradient(145deg, var(--color-primary-dark), var(--color-primary));
  box-shadow:
    var(--shadow-md),
    0 0 20px rgba(var(--color-primary-rgb), 0.3);
}

.btn-secondary {
  background: var(--ui-compat-surface-elevated, var(--semantic-surface-base));
  backdrop-filter: var(--ui-backdrop-blur);
  -webkit-backdrop-filter: var(--ui-backdrop-blur);
  border-color: var(--ui-surface-border, var(--semantic-border));
  color: var(--color-text-primary);
}

.btn-secondary:hover:not(:disabled) {
  background: var(--ui-compat-surface-interactive-strong, var(--semantic-surface-muted));
  border-color: var(--color-primary);
  box-shadow:
    var(--appearance-shadow-soft),
    0 0 0 0.0625rem rgba(var(--color-primary-rgb), 0.16);
}

.btn-outline {
  background: transparent;
  border-color: var(--ui-surface-border, var(--semantic-border));
  color: var(--color-text-primary);
}

.btn-outline:hover:not(:disabled) {
  background: var(--ui-compat-surface-interactive, var(--semantic-surface-muted));
  border-color: var(--color-primary);
}

.btn-ghost {
  background: transparent;
  color: var(--color-text-primary);
}

.btn-ghost:hover:not(:disabled) {
  background: var(--ui-compat-surface-interactive, var(--semantic-surface-muted));
}

.btn-link {
  min-inline-size: 0;
  padding-inline: 0;
  background: transparent;
  color: var(--color-primary);
  text-decoration: underline;
  text-underline-offset: 0.25rem;
  box-shadow: none;
}

.btn-link:hover:not(:disabled) {
  text-decoration: none;
}

.btn-destructive {
  background: linear-gradient(145deg, var(--color-destructive), var(--color-error-hover));
  color: var(--color-destructive-foreground);
  box-shadow: var(--shadow-sm);
}

.btn-destructive:hover:not(:disabled) {
  background: var(--color-error-hover);
  box-shadow:
    var(--shadow-md),
    0 0 20px rgba(var(--color-error-rgb), 0.3);
}

.btn-success {
  background: linear-gradient(145deg, var(--color-success), var(--color-success-hover));
  color: var(--color-white);
  box-shadow: var(--shadow-sm);
}

.btn-success:hover:not(:disabled) {
  background: var(--color-success-hover);
  box-shadow:
    var(--shadow-md),
    0 0 20px rgba(var(--color-success-rgb), 0.3);
}

/* States */
.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  transform: none;
}

.btn-loading {
  cursor: wait;
}

.btn-full-width {
  width: 100%;
}

/* Focus */
.btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring-token);
}

.btn-content {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transform: translateY(var(--appearance-baseline-shift));
}

.btn-visual {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: inherit;
}

.btn-visual--hidden {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .btn {
    transition: none;
  }

  .btn-icon-el {
    transition: none;
  }

  .btn-loader-dot {
    animation: none;
  }
}
</style>
