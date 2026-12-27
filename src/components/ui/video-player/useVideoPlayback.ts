import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'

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
    seeking: () => void
    seeked: () => void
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
  let retrySeekPending = false
  let playbackSuspended = false

  function forCurrentSource(handler: (element: HTMLVideoElement) => void) {
    return () => {
      const element = video.value
      if (!element || (element.currentSrc && element.currentSrc !== element.src)) return
      handler(element)
    }
  }

  function updateBufferedPercent(element: HTMLVideoElement) {
    const ranges = element.buffered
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

  const onMediaError = forCurrentSource(() => {
    playAttempt += 1
    retrySeekPending = false
    isPlaying.value = false
    isBuffering.value = false
    resetView()
    recovery.value = 'failed'
  })

  async function startPlayback(element: HTMLVideoElement, reload = false) {
    playbackSuspended = false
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
    // KeepAlive may dismiss the retry UI before the same video's metadata arrives.
    retrySeekPending = lastPlaybackTime > 0
    recovery.value = 'retrying'
    resetProgress()
    void startPlayback(video.value, true)
  }

  function onPlaying() {
    isBuffering.value = false
    if (recovery.value === 'retrying') recovery.value = null
  }

  function onPlay() {
    if (playbackSuspended) return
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
    retrySeekPending = false
    lastPlaybackTime = 0
    playbackEvents.ended()
  }

  function updateDuration(element: HTMLVideoElement) {
    const raw = element.duration
    duration.value = Number.isFinite(raw) && raw > 0 ? raw : 0
    updateBufferedPercent(element)
  }

  function onLoadedMetadata(element: HTMLVideoElement) {
    updateDuration(element)
    if (retrySeekPending && lastPlaybackTime < duration.value) {
      element.currentTime = lastPlaybackTime
      currentTime.value = element.currentTime
    }
    retrySeekPending = false
    playbackEvents.ready()
  }

  function onTimeUpdate(element: HTMLVideoElement) {
    currentTime.value = element.currentTime
    if (
      !recovery.value &&
      !retrySeekPending &&
      !element.seeking &&
      Number.isFinite(currentTime.value)
    ) {
      lastPlaybackTime = currentTime.value
    }
    playbackEvents.timeupdate(currentTime.value)
    updateBufferedPercent(element)
  }

  function onWaiting() {
    if (playbackSuspended) return
    isBuffering.value = true
  }

  function onCanPlay() {
    isBuffering.value = false
    playbackEvents.canplay()
  }

  watch(source, () => {
    playAttempt += 1
    retrySeekPending = false
    lastPlaybackTime = 0
    isPlaying.value = false
    isBuffering.value = false
    recovery.value = null
    resetProgress()
    resetView()
  })

  function pausePlayback() {
    playbackSuspended = true
    playAttempt += 1
    video.value?.pause()
    isPlaying.value = false
    isBuffering.value = false
    if (recovery.value === 'retrying') recovery.value = null
  }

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
    pausePlayback,
    mediaEvents: {
      progress: forCurrentSource(updateBufferedPercent),
      error: onMediaError,
      playing: forCurrentSource(onPlaying),
      play: forCurrentSource(onPlay),
      pause: forCurrentSource(onPause),
      ended: forCurrentSource(onEnded),
      durationchange: forCurrentSource(updateDuration),
      loadedmetadata: forCurrentSource(onLoadedMetadata),
      timeupdate: forCurrentSource(onTimeUpdate),
      seeking: forCurrentSource(playbackEvents.seeking),
      seeked: forCurrentSource(playbackEvents.seeked),
      waiting: forCurrentSource(onWaiting),
      canplay: forCurrentSource(onCanPlay),
    },
  }
}
