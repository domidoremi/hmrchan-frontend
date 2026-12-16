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
  lastTapTime: number
  isPointerDown: boolean
  gestureAxis: 'horizontal' | 'vertical' | null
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

  let singleTapTimer: ReturnType<typeof setTimeout> | null = null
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
    lastTapTime: 0,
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
    const target = event.target as HTMLElement | null
    if (!target) return false
    const tag = target.tagName
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return true
    if (target.closest?.('.vp__panel, .vp__bar, .vp__center-play')) return true
    return false
  }

  function handleStart(event: TouchEvent | MouseEvent | PointerEvent) {
    const container = getContainerElement()
    if (!container) return
    if (touchState.value.isPointerDown) return
    if (isInteractiveTarget(event)) return

    if ('buttons' in event && event.buttons === 0) return

    const point = 'changedTouches' in event ? event.changedTouches[0] : event
    if (!point) return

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
      lastTapTime: touchState.value.lastTapTime,
      isPointerDown: true,
      gestureAxis: null,
    }
  }

  function activePoint(event: TouchEvent | MouseEvent | PointerEvent) {
    if ('changedTouches' in event) return findChangedTouch(event, activePointerId)
    const id = 'pointerId' in event ? event.pointerId : null
    return id === activePointerId ? event : undefined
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

    activePointerId = null
    const wasDragging = touchState.value.isDragging
    touchState.value.isDragging = false
    touchState.value.isPointerDown = false
    touchState.value.gestureAxis = null

    if (
      wasDragging ||
      endedOutsideContainer ||
      event.type === 'pointercancel' ||
      event.type === 'touchcancel'
    ) {
      return
    }

    const now = Date.now()
    if (singleTapTimer && now - touchState.value.lastTapTime < DOUBLE_TAP_DELAY) {
      clearTimeout(singleTapTimer)
      singleTapTimer = null
      touchState.value.lastTapTime = 0
      onDoubleTap?.()
      return
    }

    touchState.value.lastTapTime = now
    if (singleTapTimer) clearTimeout(singleTapTimer)
    singleTapTimer = setTimeout(() => {
      singleTapTimer = null
      touchState.value.lastTapTime = 0
      onTogglePlay?.()
    }, DOUBLE_TAP_DELAY)
  }

  function handleMove(event: TouchEvent | MouseEvent | PointerEvent) {
    const container = getContainerElement()
    const videoElement = getVideoElement()
    if (!container || !videoElement) return
    if (!touchState.value.isPointerDown) return
    if (isInteractiveTarget(event)) return
    if ('buttons' in event && event.buttons === 0) return

    const point = activePoint(event)
    if (!point) return

    const rect = container.getBoundingClientRect()
    const x = point.clientX - rect.left
    const y = point.clientY - rect.top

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
      if (Number.isFinite(duration) && duration > 0) {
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

    if ('PointerEvent' in window) {
      container.addEventListener('pointerdown', handleStart as EventListener)
      document.addEventListener('pointermove', handleMove as EventListener, { passive: false })
      document.addEventListener('pointerup', handleEnd)
      document.addEventListener('pointercancel', handleEnd)
      return
    }

    container.addEventListener('touchstart', handleStart as EventListener, { passive: false })
    container.addEventListener('touchmove', handleMove as EventListener, { passive: false })
    container.addEventListener('touchend', handleEnd)
    container.addEventListener('touchcancel', handleEnd)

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
    touchState.value.lastTapTime = 0
    showVolumeIndicator.value = false
    showBrightnessIndicator.value = false
    showSeekIndicator.value = false
    if (indicatorTimeout) {
      clearTimeout(indicatorTimeout)
      indicatorTimeout = null
    }
    if (singleTapTimer) {
      clearTimeout(singleTapTimer)
      singleTapTimer = null
    }
  }

  function cleanupListeners() {
    // Use the saved container reference to ensure cleanup works even if
    // the ref has already been nulled during component unmount.
    const container = boundContainer ?? getContainerElement()
    if (!container) {
      clearTransientState()
      return
    }

    container.removeEventListener('touchstart', handleStart as EventListener)
    container.removeEventListener('touchmove', handleMove as EventListener)
    container.removeEventListener('touchend', handleEnd)
    container.removeEventListener('touchcancel', handleEnd)

    container.removeEventListener('mousedown', handleStart as EventListener)
    container.removeEventListener('mousemove', handleMove as EventListener)
    document.removeEventListener('mouseup', handleEnd)

    if ('PointerEvent' in window) {
      container.removeEventListener('pointerdown', handleStart as EventListener)
      document.removeEventListener('pointermove', handleMove as EventListener)
      document.removeEventListener('pointerup', handleEnd)
      document.removeEventListener('pointercancel', handleEnd)
    }

    boundContainer = null

    clearTransientState()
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
