import { useEventBus } from '@vueuse/core'

// Explicit link activations also apply when a cached detail already has the same URL.
export const postMediaLinkOpened = useEventBus<string>(Symbol('postMediaLinkOpened'))

/** Keep the link independent of the page, filters or comments it was shared from. */
export function postMediaPath(postId: string, mediaId?: string | null): string {
  const path = '/post/' + encodeURIComponent(postId)
  const id = mediaId?.trim()
  return id ? path + '?' + new URLSearchParams({ mediaId: id }).toString() : path
}
