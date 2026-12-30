import { reactive, shallowRef, watch } from 'vue'
import { captureAuthSessionSnapshot, subscribeAuthSessionScope } from '@/services/authSessionScope'

interface CommentDraft {
  content: string
  isSubmitting: boolean
}

const maxSavedDrafts = 20
const savedDrafts = shallowRef(new Map<string, CommentDraft>())
const unsubscribe = subscribeAuthSessionScope(() => {
  savedDrafts.value = new Map()
})
if (import.meta.hot) import.meta.hot.dispose(unsubscribe)

function emptyDraft(): CommentDraft {
  return reactive({ content: '', isSubmitting: false })
}

export function useCommentDraft(
  props: { postId: string; replyTo: string | undefined },
  sessionBoundary?: () => readonly [string | undefined, boolean, number]
) {
  const draft = shallowRef(emptyDraft())
  if (sessionBoundary) {
    watch(
      [() => sessionBoundary()[0], () => sessionBoundary()[1], () => sessionBoundary()[2]],
      () => {
        savedDrafts.value = new Map()
      },
      { flush: 'sync' }
    )
  }
  watch(
    [savedDrafts, () => props.postId, () => props.replyTo],
    ([saved, postId, replyTo], _, onCleanup) => {
      if (replyTo || !postId || !captureAuthSessionSnapshot().principalId) {
        draft.value = emptyDraft()
        return
      }

      // Keep the same object so an outstanding receipt also settles a reopened editor.
      const current = saved.get(postId) ?? emptyDraft()
      saved.delete(postId)
      draft.value = current
      onCleanup(() => {
        if (!current.content && !current.isSubmitting) return
        saved.set(postId, current)
        if (saved.size > maxSavedDrafts) {
          const oldest = saved.keys().next().value
          if (oldest !== undefined) saved.delete(oldest)
        }
      })
    },
    { immediate: true, flush: 'sync' }
  )
  return draft
}
