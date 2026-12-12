import { onScopeDispose, watch, type Ref } from 'vue'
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

export function useSubtitleFallback(
  tracks: Readonly<Ref<NormalizedSubtitleTrack[]>>,
  overrides: Ref<Record<string, string>>
) {
  let controller: AbortController | null = null

  const stop = watch(
    tracks,
    (activeTracks, _, onCleanup) => {
      const request = new AbortController()
      controller = request
      onCleanup(() => {
        request.abort()
        if (controller === request) controller = null
      })

      const activeSources = new Set(activeTracks.map((track) => track.src))
      const nextOverrides = { ...overrides.value }
      let removedOverride = false
      for (const [source, blobUrl] of Object.entries(nextOverrides)) {
        if (!activeSources.has(source)) {
          URL.revokeObjectURL(blobUrl)
          delete nextOverrides[source]
          removedOverride = true
        }
      }
      if (removedOverride) overrides.value = nextOverrides

      for (const track of activeTracks) {
        void loadFallback(track, request.signal, overrides)
      }
    },
    { immediate: true }
  )

  onScopeDispose(() => {
    stop()
    controller?.abort()
    controller = null
  })
}

async function loadFallback(
  track: NormalizedSubtitleTrack,
  signal: AbortSignal,
  overrides: Ref<Record<string, string>>
) {
  if (signal.aborted || !needsFetchFallback(track) || overrides.value[track.src]) return
  try {
    const rawText = isLocalApiTrackSource(track.src)
      ? await apiClient.text(new URL(track.src, window.location.origin).toString(), { signal })
      : await (async () => {
          const response = await fetch(track.src, { signal })
          if (!response.ok) return ''
          return response.text()
        })()
    if (signal.aborted || !rawText || overrides.value[track.src]) return
    const blobUrl = URL.createObjectURL(
      new Blob([normalizeSubtitleFallbackText(rawText)], { type: 'text/vtt' })
    )
    overrides.value = { ...overrides.value, [track.src]: blobUrl }
  } catch {
    // silently fail
  }
}
