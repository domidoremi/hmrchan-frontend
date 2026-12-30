<template>
  <Teleport :to="portalTarget">
    <aside
      v-if="current"
      ref="region"
      class="toast-viewport"
      data-toast-focus-branch
      :class="{ 'toast-viewport--bottom': dock === 'bottom' }"
      :style="{ '--toast-shift': placementShift + 'px' }"
      :data-edition="designEdition"
      :data-preset="settings.appearancePreset"
      :data-color-mode="resolvedTheme"
      :data-motion="motionMode"
      :aria-label="t('toast.region')"
      data-scene-role="utility"
      @pointerenter="onPointerEnter"
      @pointerleave="toastStore.resumeTimer(current.id, 'pointer')"
      @focusin="toastStore.pauseTimer(current.id, 'focus')"
      @focusout="onFocusOut"
      @keydown.esc.stop.prevent="dismiss"
    >
      <section
        :key="current.id"
        class="toast-card"
        :class="['toast-card--' + current.type, { 'is-collapsed': collapsed }]"
      >
        <div class="toast-card__heading">
          <component :is="icon" :size="18" aria-hidden="true" />
          <div v-show="!collapsed" id="toast-message" class="toast-card__body">
            <p v-if="current.title" class="toast-card__title">{{ current.title }}</p>
            <p class="toast-card__message">{{ current.message }}</p>
            <p v-if="actionError" class="toast-card__message">{{ actionError }}</p>
            <div v-if="current.action" class="toast-card__footer">
              <button
                type="button"
                class="toast-card__action"
                :disabled="acting"
                @click="handleAction"
              >
                {{ acting ? t('common.loading') : current.action.label }}
              </button>
            </div>
          </div>
          <span v-if="collapsed" class="toast-card__summary">{{
            current.title || current.message
          }}</span>
          <span v-if="queued" class="toast-card__queue">{{
            t('toast.queued', { count: queued })
          }}</span>
          <button
            class="toast-card__collapse"
            type="button"
            :aria-label="t(collapsed ? 'toast.expand' : 'toast.collapse')"
            :aria-expanded="!collapsed"
            aria-controls="toast-message"
            @click="toggleCollapsed"
          >
            <ChevronDown v-if="collapsed" :size="16" /><Minus v-else :size="16" />
          </button>
          <button
            class="toast-card__close"
            type="button"
            :disabled="acting"
            :aria-label="t('toast.close')"
            @click="dismiss"
          >
            <X :size="18" />
          </button>
        </div>
        <span
          v-if="current.duration > 0 && !collapsed"
          :key="current.id + ':' + timing?.revision"
          class="toast-card__progress"
          :class="{ 'is-paused': timing?.paused }"
          :style="{
            '--toast-fraction': String((timing?.remaining ?? current.duration) / current.duration),
            animationDuration: (timing?.remaining ?? current.duration) + 'ms',
          }"
          aria-hidden="true"
        />
      </section>
    </aside>
    <div class="toast-announcement" role="status" aria-live="polite" aria-atomic="true">
      {{ announcement }}
    </div>
    <div class="toast-announcement" role="alert" aria-atomic="true">{{ urgentAnnouncement }}</div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { Check, Info, TriangleAlert, CircleAlert, X, Minus, ChevronDown } from '@lucide/vue'
import { designEdition } from '@/config/designEdition'
import { useToastStore, useThemeStore, useSettingsStore } from '@/stores'
import { createResizeObserver } from '@/utils/modernAPIs'
import { getTopFocusTrap } from '@/composables/useFocusTrap'
import { useToastPortal } from './useToastPortal'
import { findToastShift } from './toastPlacement'
import './toast.css'

defineOptions({ name: 'UiToastContainer', inheritAttrs: false })
const { t } = useI18n()
const { portalTarget, syncPortal } = useToastPortal()
const toastStore = useToastStore()
const { settings, motionMode } = storeToRefs(useSettingsStore())
const { resolvedTheme } = storeToRefs(useThemeStore())
const current = computed(() => toastStore.toasts[0])
const queued = computed(() => Math.max(0, toastStore.toasts.length - 1))
const timing = computed(() =>
  current.value ? toastStore.timings.get(current.value.id) : undefined
)
const icon = computed(
  () =>
    ({ success: Check, error: CircleAlert, warning: TriangleAlert, info: Info })[
      current.value?.type ?? 'info'
    ]
)
const region = ref<HTMLElement | null>(null)
const placementShift = ref(0)
const collapsed = ref(false),
  acting = ref(false),
  dock = ref<'top' | 'bottom'>('top')
const announcement = ref(''),
  urgentMessage = ref(''),
  actionFailed = ref(false),
  urgentActionFailed = ref(false)
const actionError = computed(() => (actionFailed.value ? t('toast.actionFailed') : ''))
const urgentAnnouncement = computed(() =>
  urgentActionFailed.value ? t('toast.actionFailed') : urgentMessage.value
)
let returnTarget: HTMLElement | null = null
let focusGeneration = 0
let mounted = false
let placementFrame = 0
let resizeObserver: ResizeObserver | null = null
const originTargets = new Map<string, HTMLElement | null>()

function availableShift(gapScale = 1) {
  const element = region.value
  if (!element) return null
  const rect = element.getBoundingClientRect()
  if (!rect.height) return null
  const notice = {
    left: rect.left,
    right: rect.right,
    top: rect.top - placementShift.value,
    bottom: rect.bottom - placementShift.value,
    height: rect.height,
  }
  const scope =
    portalTarget.value instanceof HTMLDialogElement && portalTarget.value.open
      ? portalTarget.value
      : document
  const controls = [
    ...scope.querySelectorAll<HTMLElement>(
      'button,a[href],input,textarea,select,[role="button"],[contenteditable="true"],[tabindex]:not([tabindex="-1"])'
    ),
  ]
    .filter((control) => !element.contains(control) && !control.matches(':disabled'))
    .map((control) => control.getBoundingClientRect())
    .filter(
      (control) =>
        control.width && control.height && control.bottom > 0 && control.top < innerHeight
    )
  const gap =
    (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) / 2) * gapScale
  return findToastShift(notice, controls, dock.value, innerHeight, gap)
}
function placeToast() {
  if (!mounted || !current.value || !region.value) return
  // Removing an open dialog can resize its contents to zero without firing close.
  if (!region.value.isConnected) {
    syncPortal()
    return
  }
  const shift = availableShift() ?? availableShift(0.5)
  if (shift !== null) {
    placementShift.value = shift
    return
  }
  const id = current.value.id
  dock.value = dock.value === 'top' ? 'bottom' : 'top'
  placementShift.value = 0
  void nextTick(() => {
    if (!mounted || current.value?.id !== id) return
    placementShift.value = availableShift() ?? availableShift(0.5) ?? 0
  })
}
function schedulePlacement(event?: Event) {
  if (
    !mounted ||
    !current.value ||
    placementFrame ||
    (event?.type === 'scroll' &&
      event.target instanceof Node &&
      region.value?.contains(event.target))
  )
    return
  placementFrame = requestAnimationFrame(() => {
    placementFrame = 0
    placeToast()
  })
}
function onPointerEnter(event: PointerEvent) {
  if (current.value && event.pointerType !== 'touch')
    toastStore.pauseTimer(current.value.id, 'pointer')
}
function onFocusOut(event: FocusEvent) {
  if (current.value && !region.value?.contains(event.relatedTarget as Node | null))
    toastStore.resumeTimer(current.value.id, 'focus')
}
function toggleCollapsed() {
  const toast = current.value
  if (!toast) return
  collapsed.value = !collapsed.value
  if (collapsed.value) toastStore.pauseTimer(toast.id, 'collapsed')
  else toastStore.resumeTimer(toast.id, 'collapsed')
}
function restoreFocus(preferred: HTMLElement | null = returnTarget) {
  const nativeModal =
    portalTarget.value instanceof HTMLDialogElement && portalTarget.value.open
      ? portalTarget.value
      : null
  const currentTrap = getTopFocusTrap()
  const trap = currentTrap?.container.closest('dialog[open]') === nativeModal ? currentTrap : null
  const modal = trap?.container ?? nativeModal
  if (
    preferred?.isConnected &&
    preferred.getClientRects().length &&
    !preferred.matches(':disabled') &&
    (!modal || modal.contains(preferred))
  ) {
    preferred.focus({ preventScroll: true })
  } else if (trap) {
    trap.focusFirst()
  } else {
    ;(nativeModal ?? document.querySelector<HTMLElement>('#main-content'))?.focus({
      preventScroll: true,
    })
  }
}
function dismiss() {
  if (!current.value || acting.value) return
  if (region.value?.contains(document.activeElement)) restoreFocus()
  toastStore.removeToast(current.value.id)
}
async function handleAction() {
  const toast = current.value
  if (!toast?.action || acting.value) return
  const actionHadFocus = region.value?.contains(document.activeElement) ?? false
  const actionReturnTarget = originTargets.get(toast.id) ?? null
  const actionFocusGeneration = focusGeneration
  const actionPortalTarget = portalTarget.value
  const canRestoreActionFocus = () =>
    !document.hidden &&
    document.hasFocus() &&
    focusGeneration === actionFocusGeneration &&
    portalTarget.value === actionPortalTarget &&
    (region.value?.contains(document.activeElement) ||
      (actionHadFocus && (!document.activeElement || document.activeElement === document.body)))
  let failed = false
  acting.value = true
  actionFailed.value = false
  toastStore.pauseTimer(toast.id, 'action')
  try {
    await toast.action.onClick()
    if (mounted && current.value?.id === toast.id) {
      // Disabling the action can move native Chrome focus to body. Restore
      // only when focus still belongs to this action or was lost that way.
      // A control the user focused while waiting keeps its own focus.
      if (canRestoreActionFocus()) restoreFocus(actionReturnTarget)
      toastStore.removeToast(toast.id)
    }
  } catch {
    failed = true
    if (mounted && current.value?.id === toast.id) {
      actionFailed.value = true
      urgentActionFailed.value = true
    }
  } finally {
    if (mounted && current.value?.id === toast.id) {
      acting.value = false
      if (failed) {
        await nextTick()
        if (mounted && current.value?.id === toast.id && canRestoreActionFocus())
          region.value
            ?.querySelector<HTMLButtonElement>('.toast-card__action:not([disabled])')
            ?.focus({ preventScroll: true })
      }
    }
    toastStore.resumeTimer(toast.id, 'action')
  }
}
function onWindowBlur() {
  toastStore.setWindowFocused(false)
}
function onWindowFocus() {
  toastStore.setWindowFocused(true)
}
function syncVisibility() {
  toastStore.setPageHidden(document.hidden)
}
function protectFocusedControl(event?: FocusEvent) {
  const target = event?.target ?? document.activeElement
  if (
    !(target instanceof HTMLElement) ||
    target === document.body ||
    region.value?.contains(target)
  )
    return
  if (event) focusGeneration++
  returnTarget = target
  const notice = region.value?.getBoundingClientRect(),
    control = target.getBoundingClientRect()
  if (
    notice &&
    control.width &&
    control.height &&
    control.left < notice.right &&
    control.right > notice.left &&
    control.top < notice.bottom &&
    control.bottom > notice.top
  ) {
    dock.value = control.top < innerHeight / 2 ? 'bottom' : 'top'
    placementShift.value = 0
    schedulePlacement()
  }
}
async function activateCurrent(id: string | undefined) {
  collapsed.value = false
  acting.value = false
  actionFailed.value = false
  dock.value = 'top'
  placementShift.value = 0
  announcement.value = ''
  urgentMessage.value = ''
  urgentActionFailed.value = false
  syncPortal()
  await nextTick()
  if (id !== current.value?.id || !mounted) return
  toastStore.setVisibleToasts(id ? [id] : [])
  if (!current.value) return
  const message = [current.value.title, current.value.message].filter(Boolean).join('。')
  if (current.value.type === 'error') urgentMessage.value = message
  else announcement.value = message
  protectFocusedControl()
  await nextTick()
  if (id !== current.value?.id || !mounted) return
  placeToast()
  if (region.value?.matches(':hover')) toastStore.pauseTimer(id!, 'pointer')
  if (region.value?.contains(document.activeElement)) toastStore.pauseTimer(id!, 'focus')
}
watch(
  () => toastStore.toasts.map((toast) => toast.id),
  (ids) => {
    const currentIds = new Set(ids)
    for (const id of originTargets.keys()) if (!currentIds.has(id)) originTargets.delete(id)
    // This is the context where the notice enters the queue. An async request
    // may have started from another control; later Tab traversal must not
    // overwrite the context already owned by an existing notice.
    const active = document.activeElement
    const origin =
      active instanceof HTMLElement && active !== document.body && !region.value?.contains(active)
        ? active
        : returnTarget
    for (const id of ids) if (!originTargets.has(id)) originTargets.set(id, origin)
  },
  { flush: 'sync', immediate: true }
)
watch(() => current.value?.id, activateCurrent, { flush: 'post' })
watch(
  portalTarget,
  () => {
    const toast = current.value
    if (!toast || !region.value) return
    // A detached dialog may never deliver pointerleave or focusout to the old region.
    if (!region.value.matches(':hover')) toastStore.resumeTimer(toast.id, 'pointer')
    if (!region.value.contains(document.activeElement)) toastStore.resumeTimer(toast.id, 'focus')
  },
  { flush: 'post' }
)
watch([portalTarget, collapsed, actionError, queued], () => schedulePlacement(), { flush: 'post' })
watch(region, (element, previous) => {
  if (previous) resizeObserver?.unobserve(previous)
  if (element) resizeObserver?.observe(element)
})
onMounted(() => {
  mounted = true
  resizeObserver = createResizeObserver(() => schedulePlacement())
  if (region.value) resizeObserver?.observe(region.value)
  syncVisibility()
  toastStore.setWindowFocused(document.hasFocus())
  window.addEventListener('blur', onWindowBlur)
  window.addEventListener('focus', onWindowFocus)
  window.addEventListener('resize', schedulePlacement)
  window.addEventListener('scroll', schedulePlacement, { capture: true, passive: true })
  void activateCurrent(current.value?.id)
  document.addEventListener('visibilitychange', syncVisibility)
  document.addEventListener('focusin', protectFocusedControl)
})
onBeforeUnmount(() => {
  mounted = false
  if (placementFrame) cancelAnimationFrame(placementFrame)
  resizeObserver?.disconnect()
  originTargets.clear()
  window.removeEventListener('blur', onWindowBlur)
  window.removeEventListener('focus', onWindowFocus)
  window.removeEventListener('resize', schedulePlacement)
  window.removeEventListener('scroll', schedulePlacement, true)
  toastStore.setVisibleToasts([])
  document.removeEventListener('visibilitychange', syncVisibility)
  document.removeEventListener('focusin', protectFocusedControl)
})
</script>
