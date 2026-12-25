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

      const requestedSources = new Set<string>()
      for (const track of activeTracks) {
        if (!needsFetchFallback(track) || requestedSources.has(track.src)) continue
        requestedSources.add(track.src)
        void loadFallback(track.src, request.signal, overrides)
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
  src: string,
  signal: AbortSignal,
  overrides: Ref<Record<string, string>>
) {
  if (signal.aborted || overrides.value[src]) return
  try {
    const rawText = isLocalApiTrackSource(src)
      ? await apiClient.text(new URL(src, window.location.origin).toString(), { signal })
      : await (async () => {
          const response = await fetch(src, { signal })
          if (!response.ok) return ''
          return response.text()
        })()
    if (signal.aborted || !rawText || overrides.value[src]) return
    const blobUrl = URL.createObjectURL(
      new Blob([normalizeSubtitleFallbackText(rawText)], { type: 'text/vtt' })
    )
    overrides.value = { ...overrides.value, [src]: blobUrl }
  } catch {
    // silently fail
  }
}
