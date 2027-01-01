import { onScopeDispose, shallowRef, watch, type Ref } from 'vue'
import type { VideoPlaybackBinding } from '@/components/ui/video-player/useVideoPlayback'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { publicIdKey } from '@/types/publicId'

export function usePostVideoPositions(postId: Ref<string>) {
  const clips = shallowRef(new Map<string, VideoPlaybackBinding>())
  const clear = () => {
    clips.value = new Map()
  }
  watch(postId, clear, { flush: 'sync' })
  onScopeDispose(subscribeAuthSessionScope(clear))
  onScopeDispose(registerPrivateSessionReset(clear))

  // Replacing the map also replaces mounted players' keys. A player leaving
  // after an account or post change can only write to its old position.
  return (id: string) => {
    const key = publicIdKey(id)
    const existing = clips.value.get(key)
    if (existing) return existing
    let saved: { src: string; time: number } | undefined
    const binding: VideoPlaybackBinding = {
      key: Symbol(),
      position: {
        take(src) {
          const time = saved?.src === src ? saved.time : undefined
          saved = undefined
          return time
        },
        save(src, time) {
          // Until take() succeeds, an interrupted retry still has the older time.
          if (saved?.src === src) return
          saved = { src, time }
        },
      },
    }
    clips.value.set(key, binding)
    return binding
  }
}
