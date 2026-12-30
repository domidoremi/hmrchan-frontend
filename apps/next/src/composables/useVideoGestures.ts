import {
  ref,
  toValue,
  onMounted,
  watch,
  getCurrentScope,
  onScopeDispose,
  type MaybeRefOrGetter,
} from 'vue'
import { findChangedTouch } from '@/utils/touch'

export interface GestureOptions {
  videoRef: MaybeRefOrGetter<HTMLVideoElement | null>

  containerRef: MaybeRefOrGetter<HTMLElement | null>

  onVolumeChange?: (volume: number) => void

  onBrightnessChange?: (brightness: number) => void

  onSeek?: (time: number) => void

  onTogglePlay?: () => void

  onDoubleTap?: () => void
}

interface TouchState {
  startX: number
  startY: number
  startTime: number
  lastX: number
  lastY: number
  isLeft: boolean
  isDragging: boolean
  isPointerDown: boolean
  gestureAxis: 'horizontal' | 'vertical' | null
}

interface CompletedTap {
  time: number
  timer: ReturnType<typeof setTimeout>
}

const SWIPE_THRESHOLD = 10
const DOUBLE_TAP_DELAY = 300
const COMPAT_MOUSE_DELAY = 500
const BRIGHTNESS_STEP = 0.006
const VOLUME_STEP = 0.006
const SEEK_STEP = 0.12

export function useVideoGestures(options: GestureOptions) {
  const {
    videoRef,
    containerRef,
    onVolumeChange,
    onBrightnessChange,
    onSeek,
    onTogglePlay,
    onDoubleTap,
  } = options
  const getVideoElement = () => toValue(videoRef)
  const getContainerElement = () => toValue(containerRef)

  const singleTapTimers = new Set<ReturnType<typeof setTimeout>>()
  let lastCompletedTap: CompletedTap | null = null
  let doubleTapCandidate: CompletedTap | null = null
  let activePointerId: number | null = null
  let lastTouch: { x: number; y: number; time: number } | null = null

  const touchState = ref<TouchState>({
    startX: 0,
    startY: 0,
    startTime: 0,
    lastX: 0,
    lastY: 0,
    isLeft: false,
    isDragging: false,
    isPointerDown: false,
    gestureAxis: null,
  })

  const currentVolume = ref(1)
  const currentBrightness = ref(1)
  const showVolumeIndicator = ref(false)
  const showBrightnessIndicator = ref(false)
  const showSeekIndicator = ref(false)
  const indicatorValue = ref(0)
  const seekDirection = ref<'forward' | 'backward'>('forward')

  let indicatorTimeout: ReturnType<typeof setTimeout> | null = null
  // Save the container element when listeners are attached so cleanup
  // can reference it even if the ref becomes null during unmount.
  let boundContainer: HTMLElement | null = null

  function showIndicator(type: 'volume' | 'brightness' | 'seek', value: number) {
    if (indicatorTimeout) {
      clearTimeout(indicatorTimeout)
    }

    indicatorValue.value = value

    if (type === 'volume') {
      showVolumeIndicator.value = true
      showBrightnessIndicator.value = false
      showSeekIndicator.value = false
    } else if (type === 'brightness') {
      showBrightnessIndicator.value = true
      showVolumeIndicator.value = false
      showSeekIndicator.value = false
    } else {
      showSeekIndicator.value = true
      showVolumeIndicator.value = false
      showBrightnessIndicator.value = false
    }

    indicatorTimeout = setTimeout(() => {
      showVolumeIndicator.value = false
      showBrightnessIndicator.value = false
      showSeekIndicator.value = false
    }, 1000)
  }

  function isInteractiveTarget(event: Event): boolean {
    const target = event.target as Element | null
    return Boolean(
      target?.closest?.('button, input, select, textarea, .vp__panel, .vp__bar, .vp__center-play')
    )
  }

  function handleStart(event: TouchEvent | MouseEvent | PointerEvent) {
    const container = getContainerElement()
    if (!container) return
    if (touchState.value.isPointerDown) return
    if (isInteractiveTarget(event)) return

    if ('button' in event && (event.button !== 0 || !(event.buttons & 1))) return
    if ('touches' in event && event.touches.length !== 1) return

    const point = 'changedTouches' in event ? event.changedTouches[0] : event
    if (!point || !Number.isFinite(point.clientX) || !Number.isFinite(point.clientY)) return

    // A fallback touch can generate a second, delayed mouse click at the same position.
    if (event.type === 'mousedown' && lastTouch) {
      const { x, y, time } = lastTouch
      lastTouch = null
      if (
        Date.now() - time < COMPAT_MOUSE_DELAY &&
        Math.hypot(point.clientX - x, point.clientY - y) <= SWIPE_THRESHOLD
      ) {
        return
      }
    }

    const rect = container.getBoundingClientRect()
    const x = point.clientX - rect.left
    const y = point.clientY - rect.top
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if ('identifier' in point) activePointerId = point.identifier
    else if ('pointerId' in event) activePointerId = event.pointerId

    touchState.value = {
      startX: x,
      startY: y,
      startTime: Date.now(),
      lastX: x,
      lastY: y,
      isLeft: x < rect.width / 2,
      isDragging: false,
      isPointerDown: true,
      gestureAxis: null,
    }

    const now = Date.now()
    doubleTapCandidate =
      lastCompletedTap && now - lastCompletedTap.time < DOUBLE_TAP_DELAY ? lastCompletedTap : null
  }

  function activePoint(event: TouchEvent | MouseEvent | PointerEvent) {
    if ('changedTouches' in event) return findChangedTouch(event, activePointerId)
    const id = 'pointerId' in event ? event.pointerId : null
    return id === activePointerId ? event : undefined
  }

  function resetContact() {
    activePointerId = null
    touchState.value.isDragging = false
    touchState.value.isPointerDown = false
    touchState.value.gestureAxis = null
    doubleTapCandidate = null
  }

  function handleCancel(event: TouchEvent | MouseEvent | PointerEvent) {
    if (!activePoint(event)) return
    if (event.type === 'touchcancel') lastTouch = null
    resetContact()
    // Keep completed taps on schedule; a canceled contact cannot form a later double tap.
    lastCompletedTap = null
  }

  function handleEnd(event: TouchEvent | MouseEvent | PointerEvent) {
    if (!touchState.value.isPointerDown) return
    const point = activePoint(event)
    if (!point) return
    if (event.type === 'touchend') {
      lastTouch = { x: point.clientX, y: point.clientY, time: Date.now() }
    }
    const container = getContainerElement()
    const endedOutsideContainer =
      (event.type === 'pointerup' || event.type === 'mouseup') &&
      !(container && event.target instanceof Node && container.contains(event.target))
    const wasDragging = touchState.value.isDragging
    const candidate = doubleTapCandidate
    resetContact()

    if (wasDragging || endedOutsideContainer) {
      lastCompletedTap = null
      return
    }

    if (candidate && singleTapTimers.has(candidate.timer)) {
      clearTimeout(candidate.timer)
      singleTapTimers.delete(candidate.timer)
      lastCompletedTap = null
      onDoubleTap?.()
      return
    }

    const timer = setTimeout(() => {
      singleTapTimers.delete(timer)
      if (lastCompletedTap?.timer === timer) lastCompletedTap = null
      onTogglePlay?.()
    }, DOUBLE_TAP_DELAY)
    singleTapTimers.add(timer)
    lastCompletedTap = { time: Date.now(), timer }
  }

  function handleMove(event: TouchEvent | MouseEvent | PointerEvent) {
    const container = getContainerElement()
    const videoElement = getVideoElement()
    if (!container || !videoElement) return
    if (!touchState.value.isPointerDown) return
    if (isInteractiveTarget(event)) return
    const point = activePoint(event)
    if (!point) return
    if ('buttons' in event && !(event.buttons & 1)) {
      handleCancel(event)
      return
    }

    const rect = container.getBoundingClientRect()
    const x = point.clientX - rect.left
    const y = point.clientY - rect.top
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      handleCancel(event)
      return
    }

    const totalDeltaX = x - touchState.value.startX
    const totalDeltaY = y - touchState.value.startY
    const deltaX = x - touchState.value.lastX
    const deltaY = y - touchState.value.lastY

    if (
      !touchState.value.isDragging &&
      (Math.abs(totalDeltaX) > SWIPE_THRESHOLD || Math.abs(totalDeltaY) > SWIPE_THRESHOLD)
    ) {
      touchState.value.isDragging = true
      touchState.value.gestureAxis =
        Math.abs(totalDeltaX) > Math.abs(totalDeltaY) ? 'horizontal' : 'vertical'
      doubleTapCandidate = null
      lastCompletedTap = null
    }

    if (!touchState.value.isDragging) return

    if ('preventDefault' in event) {
      event.preventDefault()
    }

    if (touchState.value.gestureAxis === 'vertical') {
      if (touchState.value.isLeft) {
        const brightnessChange = -deltaY * BRIGHTNESS_STEP
        const newBrightness = Math.max(0, Math.min(1, currentBrightness.value + brightnessChange))
        currentBrightness.value = newBrightness
        onBrightnessChange?.(newBrightness)
        showIndicator('brightness', Math.round(newBrightness * 100))
      } else {
        const volumeChange = -deltaY * VOLUME_STEP
        const newVolume = Math.max(0, Math.min(1, videoElement.volume + volumeChange))
        currentVolume.value = newVolume
        videoElement.volume = newVolume
        onVolumeChange?.(newVolume)
        showIndicator('volume', Math.round(newVolume * 100))
      }
    } else if (touchState.value.gestureAxis === 'horizontal') {
      const { currentTime, duration } = videoElement
      if (Number.isFinite(duration) && duration > 0 && Number.isFinite(currentTime)) {
        const newTime = Math.max(0, Math.min(duration, currentTime + deltaX * SEEK_STEP))
        const change = newTime - currentTime
        if (change !== 0) {
          seekDirection.value = change > 0 ? 'forward' : 'backward'
          onSeek?.(newTime)
          showIndicator('seek', Math.max(1, Math.round(Math.abs(change))))
        }
      }
    }

    touchState.value.lastX = x
    touchState.value.lastY = y
  }

  function initListeners(container: HTMLElement) {
    boundContainer = container
    window.addEventListener('blur', clearTransientState)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    if ('PointerEvent' in window) {
      container.addEventListener('pointerdown', handleStart as EventListener)
      document.addEventListener('pointermove', handleMove as EventListener, { passive: false })
      document.addEventListener('pointerup', handleEnd)
      document.addEventListener('pointercancel', handleCancel)
      return
    }

    container.addEventListener('touchstart', handleStart as EventListener, { passive: false })
    document.addEventListener('touchmove', handleMove as EventListener, { passive: false })
    document.addEventListener('touchend', handleEnd)
    document.addEventListener('touchcancel', handleCancel)

    container.addEventListener('mousedown', handleStart as EventListener)
    container.addEventListener('mousemove', handleMove as EventListener)
    document.addEventListener('mouseup', handleEnd)
  }

  function clearTransientState() {
    activePointerId = null
    lastTouch = null
    touchState.value.isDragging = false
    touchState.value.isPointerDown = false
    touchState.value.gestureAxis = null
    showVolumeIndicator.value = false
    showBrightnessIndicator.value = false
    showSeekIndicator.value = false
    if (indicatorTimeout) {
      clearTimeout(indicatorTimeout)
      indicatorTimeout = null
    }
    for (const timer of singleTapTimers) clearTimeout(timer)
    singleTapTimers.clear()
    lastCompletedTap = null
    resetContact()
  }

  function cleanupListeners() {
    window.removeEventListener('blur', clearTransientState)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    // Use the saved container reference to ensure cleanup works even if
    // the ref has already been nulled during component unmount.
    const container = boundContainer ?? getContainerElement()
    if (!container) {
      clearTransientState()
      return
    }

    container.removeEventListener('touchstart', handleStart as EventListener)
    document.removeEventListener('touchmove', handleMove as EventListener)
    document.removeEventListener('touchend', handleEnd)
    document.removeEventListener('touchcancel', handleCancel)

    container.removeEventListener('mousedown', handleStart as EventListener)
    container.removeEventListener('mousemove', handleMove as EventListener)
    document.removeEventListener('mouseup', handleEnd)

    container.removeEventListener('pointerdown', handleStart as EventListener)
    document.removeEventListener('pointermove', handleMove as EventListener)
    document.removeEventListener('pointerup', handleEnd)
    document.removeEventListener('pointercancel', handleCancel)

    boundContainer = null

    clearTransientState()
  }

  function handleVisibilityChange() {
    if (document.hidden) clearTransientState()
  }

  function bindCurrentContainer() {
    const container = getContainerElement()
    if (!container) {
      cleanupListeners()
      return
    }

    if (boundContainer === container) return

    cleanupListeners()
    initListeners(container)
  }

  onMounted(() => {
    bindCurrentContainer()
  })

  const stopContainerWatch = watch(getContainerElement, () => {
    bindCurrentContainer()
  })

  const dispose = () => {
    stopContainerWatch()
    cleanupListeners()
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose)
  }

  return {
    showVolumeIndicator,
    showBrightnessIndicator,
    showSeekIndicator,
    indicatorValue,
    seekDirection,
    currentVolume,
    currentBrightness,
    triggerVolumeIndicator: (value: number) => showIndicator('volume', value),
    triggerBrightnessIndicator: (value: number) => showIndicator('brightness', value),
    triggerSeekIndicator: (direction: 'forward' | 'backward', value: number) => {
      seekDirection.value = direction
      showIndicator('seek', value)
    },
    reset: clearTransientState,
    dispose,
  }
}
