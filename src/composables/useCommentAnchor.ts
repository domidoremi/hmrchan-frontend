import { inject, onMounted, useTemplateRef } from 'vue'
import { routeLocationKey } from 'vue-router'
import { matchesPublicId } from '@/types/publicId'

export function resolveCommentAnchor(hash: string): string | undefined {
  return /^#comment-\S+$/.test(hash) ? hash : undefined
}

export function useCommentAnchor(name: 'post-detail' | 'discussion-detail', resourceId: string) {
  const route = inject(routeLocationKey, null)
  const card = useTemplateRef<HTMLElement>('commentAnchor')

  onMounted(() => {
    if (route?.name !== name || !route.meta.onAnchorMounted) return
    if (!matchesPublicId(route.params['id'], resourceId) || !card.value?.isConnected) return
    route.meta.onAnchorMounted(card.value)
  })
}
