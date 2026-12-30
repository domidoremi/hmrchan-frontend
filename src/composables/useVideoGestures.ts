import {
  ref,
  toValue,
  onMounted,
  watch,
  getCurrentScope,
  onScopeDispose,
  type MaybeRefOrGetter,
} from 'vue'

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
  contact: number | 'mouse' | 'touch' | null
  gestureAxis: 'horizontal' | 'vertical' | null
}

interface CompletedTap {
  time: number
  timer: ReturnType<typeof setTimeout>
}

const SWIPE_THRESHOLD = 10
const DOUBLE_TAP_DELAY = 300
const COMPAT_MOUSE_DELAY = 800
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
  let ignoreMouseUntil = 0

  const touchState = ref<TouchState>({
    startX: 0,
    startY: 0,
    startTime: 0,
    lastX: 0,
    lastY: 0,
    isLeft: false,
    isDragging: false,
    contact: null,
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
    const target = event.target
    if (!(target instanceof Element)) return false
    return Boolean(
      target.closest(
        'input, select, textarea, button, [role="button"], .vp__panel, .vp__bar, .vp__center-play'
      )
    )
  }

  function contactId(event: TouchEvent | MouseEvent | PointerEvent) {
    if ('pointerId' in event) return event.pointerId
    return 'touches' in event ? 'touch' : 'mouse'
  }

  function handleStart(event: TouchEvent | MouseEvent | PointerEvent) {
    if ('touches' in event) {
      ignoreMouseUntil = Date.now() + COMPAT_MOUSE_DELAY
    } else if (!('pointerId' in event) && Date.now() < ignoreMouseUntil) {
      return
    }
    const container = getContainerElement()
    if (!container) return
    if (
      ('pointerType' in event && event.pointerType === 'touch' && !event.isPrimary) ||
      ('touches' in event && event.touches.length !== 1)
    ) {
      handleCancel()
      return
    }
    if (isInteractiveTarget(event)) return
    if (touchState.value.contact !== null && touchState.value.contact !== contactId(event)) return

    if ('button' in event && event.button !== 0) return
    if ('buttons' in event && event.buttons === 0) return

    const videoElement = getVideoElement()
    if (videoElement) {
      currentVolume.value = videoElement.volume
    }

    const clientX = 'touches' in event ? event.touches[0]?.clientX : event.clientX
    const clientY = 'touches' in event ? event.touches[0]?.clientY : event.clientY

    if (clientX === undefined || clientY === undefined) return

    const rect = container.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top

    touchState.value = {
      startX: x,
      startY: y,
      startTime: Date.now(),
      lastX: x,
      lastY: y,
      isLeft: x < rect.width / 2,
      isDragging: false,
      contact: contactId(event),
      gestureAxis: null,
    }

    const now = Date.now()
    doubleTapCandidate =
      lastCompletedTap && now - lastCompletedTap.time < DOUBLE_TAP_DELAY ? lastCompletedTap : null
  }

  function resetContact() {
    touchState.value.isDragging = false
    touchState.value.contact = null
    touchState.value.gestureAxis = null
    doubleTapCandidate = null
  }

  function handleCancel() {
    resetContact()
    // Keep completed taps on schedule; a canceled contact cannot form a later double tap.
    lastCompletedTap = null
  }

  function cancelActiveContact(event: TouchEvent | MouseEvent | PointerEvent) {
    if ('touches' in event) ignoreMouseUntil = Date.now() + COMPAT_MOUSE_DELAY
    if (touchState.value.contact === contactId(event)) handleCancel()
  }

  function handleEnd(event: TouchEvent | MouseEvent | PointerEvent) {
    if ('touches' in event) ignoreMouseUntil = Date.now() + COMPAT_MOUSE_DELAY
    if (touchState.value.contact !== contactId(event)) return
    if ('button' in event && event.button !== 0) return
    const wasDragging = touchState.value.isDragging
    const candidate = doubleTapCandidate
    resetContact()

    if (wasDragging) return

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
    if (touchState.value.contact !== contactId(event)) return
    if ('buttons' in event && !(event.buttons & 1)) {
      handleCancel()
      return
    }
    if (isInteractiveTarget(event)) return

    const clientX = 'touches' in event ? event.touches[0]?.clientX : event.clientX
    const clientY = 'touches' in event ? event.touches[0]?.clientY : event.clientY

    if (clientX === undefined || clientY === undefined) return

    const rect = container.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top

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
        const newVolume = Math.max(0, Math.min(1, currentVolume.value + volumeChange))
        currentVolume.value = newVolume
        videoElement.volume = newVolume
        onVolumeChange?.(newVolume)
        showIndicator('volume', Math.round(newVolume * 100))
      }
    } else if (touchState.value.gestureAxis === 'horizontal') {
      const seekChange = deltaX * SEEK_STEP
      const currentTime = videoElement.currentTime
      const duration = videoElement.duration

      // Media duration remains NaN until metadata is available. Avoid forwarding
      // an invalid time to the player while still tracking this pointer movement.
      if (!Number.isNaN(duration) && Number.isFinite(currentTime) && Number.isFinite(seekChange)) {
        const newTime = Math.max(0, Math.min(duration, currentTime + seekChange))
        if (Number.isFinite(newTime)) {
          seekDirection.value = seekChange > 0 ? 'forward' : 'backward'
          onSeek?.(newTime)
          const indicatorValue = Math.max(1, Math.round(Math.abs(seekChange)))
          showIndicator('seek', indicatorValue)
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
      container.addEventListener('pointermove', handleMove as EventListener, { passive: false })
      container.addEventListener('pointerup', handleEnd)
      container.addEventListener('pointercancel', cancelActiveContact)
      container.addEventListener('pointerleave', cancelActiveContact)
      return
    }

    container.addEventListener('touchstart', handleStart as EventListener, { passive: false })
    container.addEventListener('touchmove', handleMove as EventListener, { passive: false })
    container.addEventListener('touchend', handleEnd)
    container.addEventListener('touchcancel', cancelActiveContact)

    container.addEventListener('mousedown', handleStart as EventListener)
    container.addEventListener('mousemove', handleMove as EventListener)
    container.addEventListener('mouseup', handleEnd)
    container.addEventListener('mouseleave', cancelActiveContact)
  }

  function clearTransientState() {
    if (indicatorTimeout) {
      clearTimeout(indicatorTimeout)
      indicatorTimeout = null
    }
    showVolumeIndicator.value = false
    showBrightnessIndicator.value = false
    showSeekIndicator.value = false
    for (const timer of singleTapTimers) clearTimeout(timer)
    singleTapTimers.clear()
    lastCompletedTap = null
    resetContact()
  }

  function handleVisibilityChange() {
    if (document.hidden) clearTransientState()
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
    container.removeEventListener('touchmove', handleMove as EventListener)
    container.removeEventListener('touchend', handleEnd)
    container.removeEventListener('touchcancel', cancelActiveContact)

    container.removeEventListener('mousedown', handleStart as EventListener)
    container.removeEventListener('mousemove', handleMove as EventListener)
    container.removeEventListener('mouseup', handleEnd)
    container.removeEventListener('mouseleave', cancelActiveContact)

    container.removeEventListener('pointerdown', handleStart as EventListener)
    container.removeEventListener('pointermove', handleMove as EventListener)
    container.removeEventListener('pointerup', handleEnd)
    container.removeEventListener('pointercancel', cancelActiveContact)
    container.removeEventListener('pointerleave', cancelActiveContact)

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
