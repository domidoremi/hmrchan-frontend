import { onActivated, onDeactivated, onUnmounted } from 'vue'
import { resolveOriginalImageStream } from './postCardMediaQuality'

export function usePostCardImageProbe(canResume: () => boolean) {
  let controller: AbortController | null = null
  let active = true
  let resume: (() => void) | null = null

  function cancel() {
    controller?.abort()
    controller = null
    resume = null
  }

  async function probe(thumbnailUrl: string, apply: (src: string | null) => void) {
    resume = () => {
      void probe(thumbnailUrl, apply)
    }
    if (!active) return
    const attempt = new AbortController()
    controller = attempt
    const stream = await resolveOriginalImageStream(thumbnailUrl, attempt.signal)
    if (attempt.signal.aborted) return
    controller = null
    resume = null
    apply(stream)
  }

  onActivated(() => {
    active = true
    if (!controller && canResume()) resume?.()
  })

  onDeactivated(() => {
    active = false
    controller?.abort()
    controller = null
  })

  onUnmounted(() => {
    active = false
    cancel()
  })

  return { probe, cancel, isPending: () => controller !== null }
}
