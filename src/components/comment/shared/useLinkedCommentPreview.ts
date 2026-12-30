import { computed, inject, ref, shallowRef, watch } from 'vue'
import { routeLocationKey } from 'vue-router'
import type { DiscussionComment } from '@/api/discussionService'
import { getLinkedCommentId } from '@/router/commentAnchor'
import type { Comment } from '@/types'
import { getContractResourceId } from '@/utils/contractResourceId'

interface PreviewOptions<T extends Comment | DiscussionComment> {
  routeName: 'post-detail' | 'discussion-detail'
  resourceId: () => string
  viewerId: () => string | undefined
  ready: () => boolean
  comments: () => readonly T[]
  load: (
    resourceId: string,
    commentId: string,
    signal: AbortSignal
  ) => Promise<{
    thread: T[]
    root_comment?: T
  } | null>
}

function matchesResource(
  item: Comment | DiscussionComment,
  routeName: PreviewOptions<Comment>['routeName'],
  resourceId: string
) {
  if (routeName === 'discussion-detail') {
    return 'discussion_id' in item && item.discussion_id === resourceId
  }
  return !('discussion_id' in item) && (item.post_id === undefined || item.post_id === resourceId)
}

export function useLinkedCommentPreview<T extends Comment | DiscussionComment>(
  options: PreviewOptions<T>
) {
  const route = inject(routeLocationKey, null)
  const preview = shallowRef<T | null>(null)
  const unavailableId = ref<string | null>(null)
  const loadingPreview = ref(false)
  const linkedId = computed(() => {
    if (route?.name !== options.routeName || route.params['id'] !== options.resourceId())
      return null
    const id = getLinkedCommentId(route.hash)
    return id && getContractResourceId(id) === id ? id : null
  })
  const inList = computed(() => {
    const id = linkedId.value
    return (
      !!id &&
      options
        .comments()
        .some((item) => item.id === id || item.replies?.some((reply) => reply.id === id))
    )
  })

  watch(
    [linkedId, options.resourceId, options.viewerId],
    ([id, resourceId], _, onCleanup) => {
      preview.value = null
      unavailableId.value = null
      if (!id) return

      const controller = new AbortController()
      let requested = false
      const stop = watch(
        [options.ready, inList],
        async ([ready, found]) => {
          if (!ready) return
          if (found) {
            // A normal page owns this ID from now on, even if the comment is later deleted.
            controller.abort()
            preview.value = null
            unavailableId.value = null
            loadingPreview.value = false
            return
          }
          if (requested || controller.signal.aborted) return
          requested = true
          loadingPreview.value = true
          try {
            const response = await options.load(resourceId, id, controller.signal)
            if (controller.signal.aborted) return
            const item =
              response?.root_comment?.id === id
                ? response.root_comment
                : response?.thread.find((comment) => comment.id === id)
            if (
              item &&
              typeof item.content === 'string' &&
              typeof item.user?.username === 'string' &&
              typeof item.created_at === 'string' &&
              matchesResource(item, options.routeName, resourceId)
            ) {
              preview.value = item
            } else {
              unavailableId.value = id
            }
          } catch {
            if (!controller.signal.aborted) unavailableId.value = id
          } finally {
            if (!controller.signal.aborted) loadingPreview.value = false
          }
        },
        { immediate: true }
      )

      onCleanup(() => {
        controller.abort()
        loadingPreview.value = false
        stop()
      })
    },
    { immediate: true }
  )

  return { linkedId, inList, preview, unavailableId, loadingPreview }
}
