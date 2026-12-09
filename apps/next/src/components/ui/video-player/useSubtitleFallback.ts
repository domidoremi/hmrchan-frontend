import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { apiClient } from '@/api/client'
import {
  needsFetchFallback,
  normalizeSubtitleFallbackText,
  type NormalizedSubtitleTrack,
} from './videoPlayerModel'

function isLocalApiTrackSource(src: string): boolean {
  try {
    const resolved = new URL(src, window.location.origin)
    return resolved.origin === window.location.origin && resolved.pathname.startsWith('/api/')
  } catch {
    return false
  }
}

export function useSubtitleFallback(subtitleTracks: Readonly<Ref<NormalizedSubtitleTrack[]>>) {
  const subtitleOverrides = ref<Record<string, string>>({})
  const subtitleFallbackRequests = new Map<string, AbortController>()
  const normalizedSubtitles = computed<NormalizedSubtitleTrack[]>(() =>
    subtitleTracks.value.map((track) => {
      const override = subtitleOverrides.value[track.src]
      return {
        ...track,
        src: override ?? track.src,
        ...(override ? { format: 'vtt' } : {}),
      }
    })
  )

  async function ensureVttFallback(track: NormalizedSubtitleTrack) {
    if (!needsFetchFallback(track)) return
    if (subtitleOverrides.value[track.src] || subtitleFallbackRequests.has(track.src)) return
    const source = track.src
    const controller = new AbortController()
    subtitleFallbackRequests.set(source, controller)
    try {
      const rawText = isLocalApiTrackSource(track.src)
        ? await apiClient.text(new URL(track.src, window.location.origin).toString(), {
            signal: controller.signal,
          })
        : await (async () => {
            const response = await fetch(track.src, { signal: controller.signal })
            if (!response.ok) return ''
            return response.text()
          })()
      if (controller.signal.aborted || !rawText) return
      const vttText = normalizeSubtitleFallbackText(rawText)
      const blobUrl = URL.createObjectURL(new Blob([vttText], { type: 'text/vtt' }))
      if (controller.signal.aborted) {
        URL.revokeObjectURL(blobUrl)
        return
      }
      subtitleOverrides.value = { ...subtitleOverrides.value, [source]: blobUrl }
    } catch {
      // silently fail
    } finally {
      if (subtitleFallbackRequests.get(source) === controller)
        subtitleFallbackRequests.delete(source)
    }
  }

  watch(
    subtitleTracks,
    (tracks) => {
      const activeSources = new Set(tracks.map((track) => track.src))
      let nextOverrides: Record<string, string> | undefined
      for (const [source, url] of Object.entries(subtitleOverrides.value)) {
        if (activeSources.has(source)) continue
        nextOverrides ??= { ...subtitleOverrides.value }
        URL.revokeObjectURL(url)
        delete nextOverrides[source]
      }
      if (nextOverrides) subtitleOverrides.value = nextOverrides
      for (const [source, controller] of subtitleFallbackRequests) {
        if (!activeSources.has(source)) {
          controller.abort()
          subtitleFallbackRequests.delete(source)
        }
      }
    },
    { flush: 'sync' }
  )

  onBeforeUnmount(() => {
    Object.values(subtitleOverrides.value).forEach((url) => URL.revokeObjectURL(url))
    subtitleFallbackRequests.forEach((controller) => controller.abort())
    subtitleFallbackRequests.clear()
  })

  return { normalizedSubtitles, ensureVttFallback }
}
