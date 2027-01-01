import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'

const RETRY_TIMEOUT_MS = 30_000

export interface VideoPosition {
  take(src: string): number | undefined
  save(src: string, time: number): void
}

export interface VideoPlaybackBinding {
  key: symbol
  position: VideoPosition
}

interface VideoPlaybackOptions {
  source: Readonly<{ src: string; position?: VideoPosition | undefined }>
  suspended: () => boolean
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
    seeking: () => void
    seeked: () => void
  }
}

export function useVideoPlayback({
  source,
  suspended,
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
  let lastPlaybackTime: number | undefined
  let metadataReady = false

  function isCurrent(element: HTMLVideoElement) {
    return !element.currentSrc || element.currentSrc === element.src
  }

  function forCurrentSource(handler: () => void) {
    return (event: Event) => {
      const element = video.value
      if (!element || event.currentTarget !== element || !isCurrent(element)) return
      handler()
    }
  }

  function updateBufferedPercent() {
    const ranges = video.value?.buffered
    const length = ranges?.length ?? 0
    bufferedPercent.value =
      ranges && length > 0 && duration.value > 0
        ? Math.min(100, Math.max(0, (ranges.end(length - 1) / duration.value) * 100))
        : 0
  }

  function resetProgress() {
    metadataReady = false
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
    if (!element || recovery.value || suspended()) return
    if (isPlaying.value) element.pause()
    else void startPlayback(element)
  }

  function retryPlayback() {
    if (!video.value || recovery.value !== 'failed' || suspended()) return
    recovery.value = 'retrying'
    resetProgress()
    void startPlayback(video.value, true)
  }

  function onPlaying() {
    isBuffering.value = false
    if (recovery.value === 'retrying') recovery.value = null
  }

  function onPlay() {
    if (suspended()) {
      video.value?.pause()
      return
    }
    isPlaying.value = true
    playbackEvents.play()
  }

  function onPause() {
    isPlaying.value = false
    isBuffering.value = false
    playbackEvents.pause()
  }

  function onEnded() {
    isPlaying.value = false
    lastPlaybackTime = 0
    playbackEvents.ended()
  }

  function updateDuration() {
    const raw = video.value?.duration ?? 0
    duration.value = Number.isFinite(raw) && raw > 0 ? raw : 0
    updateBufferedPercent()
  }

  function savePosition() {
    const element = video.value
    if (!source.position || !element || !isCurrent(element)) return
    // durationchange can arrive before this view is ready to take the old position.
    if (!recovery.value && (!metadataReady || !duration.value)) return
    // A final seek may not have emitted timeupdate yet. A failed seek, on the
    // other hand, must not replace the last known playable position.
    const time = recovery.value ? lastPlaybackTime : element.currentTime
    if (time === undefined || !Number.isFinite(time) || time < 0) return
    const finished = element.ended || (duration.value > 0 && time >= duration.value)
    source.position.save(source.src, finished ? 0 : time)
  }

  function restorePosition(lateDuration = false) {
    const element = video.value
    if (!metadataReady || !duration.value || !element || suspended() || !isCurrent(element)) return
    const time =
      source.position?.take(source.src) ??
      (recovery.value === 'retrying' ? lastPlaybackTime : undefined)
    if (time === undefined || time < 0 || time >= duration.value) return
    if (lateDuration && element.currentTime > 0) return
    lastPlaybackTime = time
    if (recovery.value === 'failed') return
    if (element.currentTime !== time) element.currentTime = time
    currentTime.value = element.currentTime
  }

  function onLoadedMetadata() {
    metadataReady = true
    updateDuration()
    restorePosition()
    playbackEvents.ready()
  }

  function onDurationChange() {
    const unknown = !duration.value
    updateDuration()
    if (unknown && duration.value) restorePosition(true)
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
    if (!suspended()) isBuffering.value = true
  }

  function onCanPlay() {
    isBuffering.value = false
    playbackEvents.canplay()
  }

  watch(
    () => source.src,
    () => {
      playAttempt += 1
      lastPlaybackTime = undefined
      isPlaying.value = false
      isBuffering.value = false
      recovery.value = null
      resetProgress()
      resetView()
    }
  )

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
  watch(suspended, (inactive) => {
    if (!inactive) return
    savePosition()
    playAttempt += 1
    const element = video.value
    if (element && (isPlaying.value || !element.paused || recovery.value === 'retrying')) {
      element.pause()
    }
    isPlaying.value = false
    isBuffering.value = false
    if (recovery.value === 'retrying') recovery.value = 'failed'
    resetView()
  })

  // Let the closing lightbox save its final position before resuming the inline player.
  watch(
    suspended,
    (inactive) => {
      if (!inactive) restorePosition()
    },
    { flush: 'post' }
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
    if (!suspended()) savePosition()
    // A leave transition may keep the outgoing video in the DOM for another frame.
    const element = video.value
    if (
      source.position &&
      element &&
      !element.paused &&
      element !== document.pictureInPictureElement
    )
      element.pause()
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
      progress: forCurrentSource(updateBufferedPercent),
      error: forCurrentSource(onMediaError),
      playing: forCurrentSource(onPlaying),
      play: forCurrentSource(onPlay),
      pause: forCurrentSource(onPause),
      ended: forCurrentSource(onEnded),
      loadedmetadata: forCurrentSource(onLoadedMetadata),
      durationchange: forCurrentSource(onDurationChange),
      timeupdate: forCurrentSource(onTimeUpdate),
      waiting: forCurrentSource(onWaiting),
      canplay: forCurrentSource(onCanPlay),
      seeking: forCurrentSource(playbackEvents.seeking),
      seeked: forCurrentSource(playbackEvents.seeked),
    },
  }
}
