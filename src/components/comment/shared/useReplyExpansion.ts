import { inject, ref, watchEffect } from 'vue'
import { routeLocationKey } from 'vue-router'
import { getLinkedCommentId } from '@/router/commentAnchor'

export function useReplyExpansion(
  routeName: 'post-detail' | 'discussion-detail',
  resourceId: () => string,
  replies: () => readonly { id: string }[] | undefined
) {
  const route = inject(routeLocationKey, null)
  const showReplies = ref(false)

  if (route) {
    watchEffect(() => {
      if (showReplies.value || route.name !== routeName || route.params['id'] !== resourceId())
        return
      const target = getLinkedCommentId(route.hash)
      if (target && replies()?.some((reply) => reply.id === target)) showReplies.value = true
    })
  }

  return showReplies
}
