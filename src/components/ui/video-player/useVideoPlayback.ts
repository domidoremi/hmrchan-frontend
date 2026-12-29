import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  ref,
  watch,
  type Ref,
} from 'vue'

const PLAYBACK_TIMEOUT_MS = 30_000

interface VideoPlaybackOptions {
  source: () => string
  video: Readonly<Ref<HTMLVideoElement | null>>
  player: Readonly<Ref<HTMLElement | null>>
  retryButton: Readonly<Ref<HTMLButtonElement | null>>
  resetView: () => void
  playbackEvents: {
    play: () => void
    pause: () => void
    ended: () => void
    ready: () => void
    timeupdate: (time: number) => void
    canplay: () => void
  }
}

export function useVideoPlayback({
  source,
  video,
  player,
  retryButton,
  resetView,
  playbackEvents,
}: VideoPlaybackOptions) {
  const isPageActive = ref(true)
  const isPlaying = ref(false)
  const starting = ref(false)
  const waitingForData = ref(false)
  const recovery = ref<'failed' | 'retrying' | null>(null)
  const currentTime = ref(0)
  const duration = ref(0)
  const bufferedPercent = ref(0)
  let playAttempt = 0
  let lastPlaybackTime = 0

  function updateBufferedPercent() {
    const ranges = video.value?.buffered
    const length = ranges?.length ?? 0
    bufferedPercent.value =
      ranges && length > 0 && duration.value > 0
        ? Math.min(100, Math.max(0, (ranges.end(length - 1) / duration.value) * 100))
        : 0
  }

  function resetProgress() {
    currentTime.value = 0
    duration.value = 0
    bufferedPercent.value = 0
  }

  function clearPlaybackWait() {
    playAttempt += 1
    starting.value = false
    waitingForData.value = false
  }

  function isSuspended() {
    return !isPageActive.value && document.pictureInPictureElement !== video.value
  }

  function onMediaError() {
    if (isSuspended()) return
    clearPlaybackWait()
    isPlaying.value = false
    resetView()
    recovery.value = 'failed'
  }

  async function startPlayback(element: HTMLVideoElement, reload = false) {
    const attempt = ++playAttempt
    starting.value = !reload
    try {
      if (reload) element.load()
      await element.play()
      if (attempt === playAttempt) starting.value = false
    } catch (error) {
      if (attempt !== playAttempt) return
      if (error instanceof DOMException && error.name === 'AbortError' && !reload) {
        clearPlaybackWait()
        return
      }
      onMediaError()
    }
  }

  function togglePlay() {
    const element = video.value
    if (!element || !isPageActive.value || recovery.value) return
    if (isPlaying.value) element.pause()
    else if (!starting.value) void startPlayback(element)
  }

  function retryPlayback() {
    if (!video.value || !isPageActive.value || recovery.value !== 'failed') return
    recovery.value = 'retrying'
    resetProgress()
    void startPlayback(video.value, true)
  }

  function onPlaying() {
    if (isSuspended()) return
    clearPlaybackWait()
    if (recovery.value === 'retrying') recovery.value = null
  }

  function onPlay() {
    if (isSuspended()) {
      video.value?.pause()
      return
    }
    isPlaying.value = true
    playbackEvents.play()
  }

  function onPause() {
    isPlaying.value = false
    // Reloading the element can pause the old stream before the retry starts.
    if (recovery.value !== 'retrying') clearPlaybackWait()
    playbackEvents.pause()
  }

  function onEnded() {
    isPlaying.value = false
    clearPlaybackWait()
    lastPlaybackTime = 0
    playbackEvents.ended()
  }

  function onLoadedMetadata() {
    const element = video.value
    if (!element) return
    const raw = element.duration
    duration.value = Number.isFinite(raw) && raw > 0 ? raw : 0
    if (
      recovery.value === 'retrying' &&
      lastPlaybackTime > 0 &&
      lastPlaybackTime < duration.value
    ) {
      element.currentTime = lastPlaybackTime
      currentTime.value = element.currentTime
    }
    updateBufferedPercent()
    playbackEvents.ready()
  }

  function onTimeUpdate() {
    const element = video.value
    if (!element) return
    currentTime.value = element.currentTime
    if (!recovery.value && !element.seeking && Number.isFinite(currentTime.value)) {
      lastPlaybackTime = currentTime.value
    }
    playbackEvents.timeupdate(currentTime.value)
    updateBufferedPercent()
  }

  function onWaiting() {
    if (!isSuspended()) waitingForData.value = true
  }

  function onCanPlay() {
    waitingForData.value = false
    playbackEvents.canplay()
  }

  watch(source, () => {
    clearPlaybackWait()
    lastPlaybackTime = 0
    isPlaying.value = false
    recovery.value = null
    resetProgress()
    resetView()
  })

  // Keep one deadline across play() and repeated waiting events, excluding idle preloading.
  watch(
    () =>
      recovery.value === 'retrying' || starting.value || (isPlaying.value && waitingForData.value),
    (stalled, _, onCleanup) => {
      if (!stalled) return
      const timer = setTimeout(() => {
        onMediaError()
        video.value?.pause()
      }, PLAYBACK_TIMEOUT_MS)
      onCleanup(() => clearTimeout(timer))
    },
    { flush: 'sync' }
  )

  watch(recovery, async (state, previous) => {
    if (!isPageActive.value) return
    const active = document.activeElement
    if (!state && retryButton.value && active === retryButton.value) {
      player.value?.focus({ preventScroll: true })
    } else if (
      state === 'failed' &&
      !previous &&
      active !== player.value &&
      player.value?.contains(active)
    ) {
      await nextTick()
      if (
        isPageActive.value &&
        (document.activeElement === active || document.activeElement === document.body)
      ) {
        retryButton.value?.focus({ preventScroll: true })
      }
    }
  })

  function suspendPlayback() {
    const element = video.value
    const pendingRetry = recovery.value === 'retrying'
    const shouldPause =
      starting.value || isPlaying.value || pendingRetry || element?.paused === false
    clearPlaybackWait()
    isPlaying.value = false
    if (pendingRetry) recovery.value = 'failed'
    if (shouldPause) element?.pause()
  }

  function leavePage() {
    if (!isPageActive.value) return
    isPageActive.value = false
    // Picture-in-picture is an explicit request to keep watching outside the page.
    if (isSuspended()) suspendPlayback()
  }

  onActivated(() => {
    isPageActive.value = true
  })
  onDeactivated(leavePage)
  onBeforeUnmount(() => {
    playAttempt += 1
    leavePage()
  })

  return {
    isPageActive,
    isPlaying,
    isBuffering: computed(() => starting.value || waitingForData.value),
    recovery,
    currentTime,
    duration,
    bufferedPercent,
    togglePlay,
    retryPlayback,
    mediaEvents: {
      progress: updateBufferedPercent,
      error: onMediaError,
      playing: onPlaying,
      play: onPlay,
      pause: onPause,
      ended: onEnded,
      loadedmetadata: onLoadedMetadata,
      timeupdate: onTimeUpdate,
      waiting: onWaiting,
      canplay: onCanPlay,
      leavepictureinpicture: () => {
        if (!isPageActive.value) suspendPlayback()
      },
    },
  }
}
