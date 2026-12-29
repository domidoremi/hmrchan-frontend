import { computed, onBeforeUnmount, shallowReactive, watch, type Ref } from 'vue'
import { apiClient } from '@/api/client'
import {
  needsFetchFallback,
  normalizeSubtitleFallbackText,
  type NormalizedSubtitleTrack,
} from './videoPlayerModel'

const SUBTITLE_TIMEOUT_MS = 30_000

function isLocalApiTrackSource(src: string): boolean {
  try {
    const resolved = new URL(src, window.location.origin)
    return resolved.origin === window.location.origin && resolved.pathname.startsWith('/api/')
  } catch {
    return false
  }
}

export function useSubtitleFallback(subtitleTracks: Readonly<Ref<NormalizedSubtitleTrack[]>>) {
  const subtitleOverrides = shallowReactive(new Map<string, string>())
  const subtitleFallbackRequests = shallowReactive(new Map<string, AbortController>())
  const failedSources = shallowReactive(new Set<string>())
  const normalizedSubtitles = computed<NormalizedSubtitleTrack[]>(() =>
    subtitleTracks.value.map((track) => {
      const override = subtitleOverrides.get(track.src)
      return {
        ...track,
        src: override ?? track.src,
        ...(override ? { format: 'vtt' } : {}),
      }
    })
  )

  function subtitleStatus(source: string) {
    if (subtitleFallbackRequests.has(source)) return 'loading'
    if (failedSources.has(source)) return 'failed'
    return 'ready'
  }

  async function ensureVttFallback(track: NormalizedSubtitleTrack) {
    const source = track.src
    if (
      !needsFetchFallback(track) ||
      subtitleOverrides.has(source) ||
      subtitleStatus(source) !== 'ready'
    )
      return
    const controller = new AbortController()
    subtitleFallbackRequests.set(source, controller)
    const timer = setTimeout(() => {
      controller.abort()
      subtitleFallbackRequests.delete(source)
      failedSources.add(source)
    }, SUBTITLE_TIMEOUT_MS)
    controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
    try {
      const rawText = isLocalApiTrackSource(track.src)
        ? await apiClient.text(new URL(track.src, window.location.origin).toString(), {
            signal: controller.signal,
            skipErrorToast: true,
          })
        : await (async () => {
            const response = await fetch(track.src, { signal: controller.signal })
            if (!response.ok) return ''
            return response.text()
          })()
      if (controller.signal.aborted) return
      if (!rawText.trim()) {
        failedSources.add(source)
        return
      }
      const vttText = normalizeSubtitleFallbackText(rawText)
      const blobUrl = URL.createObjectURL(new Blob([vttText], { type: 'text/vtt' }))
      if (controller.signal.aborted) {
        URL.revokeObjectURL(blobUrl)
        return
      }
      subtitleOverrides.set(source, blobUrl)
    } catch {
      if (!controller.signal.aborted) failedSources.add(source)
    } finally {
      clearTimeout(timer)
      if (subtitleFallbackRequests.get(source) === controller)
        subtitleFallbackRequests.delete(source)
    }
  }

  function retrySubtitle(track: NormalizedSubtitleTrack) {
    if (failedSources.delete(track.src)) void ensureVttFallback(track)
  }

  watch(
    subtitleTracks,
    (tracks) => {
      const activeSources = new Set(tracks.map((track) => track.src))
      for (const [source, url] of subtitleOverrides) {
        if (activeSources.has(source)) continue
        URL.revokeObjectURL(url)
        subtitleOverrides.delete(source)
      }
      for (const source of failedSources) {
        if (!activeSources.has(source)) failedSources.delete(source)
      }
      for (const [source, controller] of subtitleFallbackRequests) {
        if (!activeSources.has(source)) {
          controller.abort()
          subtitleFallbackRequests.delete(source)
        }
      }
      tracks.forEach((track) => void ensureVttFallback(track))
    },
    { flush: 'sync', immediate: true }
  )

  onBeforeUnmount(() => {
    subtitleOverrides.forEach((url) => URL.revokeObjectURL(url))
    subtitleFallbackRequests.forEach((controller) => controller.abort())
    subtitleFallbackRequests.clear()
  })

  return { normalizedSubtitles, subtitleStatus, retrySubtitle }
}
