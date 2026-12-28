import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'

const RETRY_TIMEOUT_MS = 30_000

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
  const isPlaying = ref(false)
  const isBuffering = ref(false)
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

  function onMediaError() {
    playAttempt += 1
    isPlaying.value = false
    isBuffering.value = false
    resetView()
    recovery.value = 'failed'
  }

  async function startPlayback(element: HTMLVideoElement, reload = false) {
    const attempt = ++playAttempt
    try {
      if (reload) element.load()
      await element.play()
    } catch (error) {
      if (attempt !== playAttempt) return
      if (error instanceof DOMException && error.name === 'AbortError' && !reload) {
        isBuffering.value = false
        return
      }
      onMediaError()
    }
  }

  function togglePlay() {
    const element = video.value
    if (!element || recovery.value) return
    if (isPlaying.value) element.pause()
    else void startPlayback(element)
  }

  function retryPlayback() {
    if (!video.value || recovery.value !== 'failed') return
    recovery.value = 'retrying'
    resetProgress()
    void startPlayback(video.value, true)
  }

  function onPlaying() {
    isBuffering.value = false
    if (recovery.value === 'retrying') recovery.value = null
  }

  function onPlay() {
    isPlaying.value = true
    playbackEvents.play()
  }

  function onPause() {
    isPlaying.value = false
    playbackEvents.pause()
  }

  function onEnded() {
    isPlaying.value = false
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
    isBuffering.value = true
  }

  function onCanPlay() {
    isBuffering.value = false
    playbackEvents.canplay()
  }

  watch(source, () => {
    playAttempt += 1
    lastPlaybackTime = 0
    isPlaying.value = false
    isBuffering.value = false
    recovery.value = null
    resetProgress()
    resetView()
  })

  // A stalled stream may never settle play() or emit a media error.
  watch(
    recovery,
    (state, _, onCleanup) => {
      if (state !== 'retrying') return
      const timer = setTimeout(() => {
        onMediaError()
        video.value?.pause()
      }, RETRY_TIMEOUT_MS)
      onCleanup(() => clearTimeout(timer))
    },
    { flush: 'sync' }
  )

  watch(recovery, async (state, previous) => {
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
      if (document.activeElement === active || document.activeElement === document.body) {
        retryButton.value?.focus({ preventScroll: true })
      }
    }
  })

  onBeforeUnmount(() => {
    playAttempt += 1
  })

  return {
    isPlaying,
    isBuffering,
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
    },
  }
}
