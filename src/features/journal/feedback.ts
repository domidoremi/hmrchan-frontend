import type { FavoriteResponse } from '@/api/favoriteService'
import type { useToastStore } from '@/stores/toast'
import { matchesPublicId, publicIdKey } from '@/types/publicId'
import type { JournalFeedbackAdapter } from './runtime'
import { useJournalOperationScope } from './useJournalOperationScope'

// Only ordinary request feedback is delegated to the Journal owner.
// Authentication, challenge, integrity, trust and rate handling stay in client.
export const journalFavoriteFeedback = { skipErrorToast: true } as const

export function favoriteForUndo(receipt: FavoriteResponse, cached: FavoriteResponse | undefined) {
  if (!cached || !matchesPublicId(cached.post_id, receipt.post_id)) return receipt
  // Only the post preview can be reused across different saves of the same post.
  if (matchesPublicId(cached.id, receipt.id)) return { ...cached, ...receipt }
  return cached.post && !receipt.post ? { ...receipt, post: cached.post } : receipt
}

export { announceFavorite, type FavoriteChange } from '@/services/favoriteChanges'

export function notifyFavoriteChange(id: string, saved: boolean) {
  document.dispatchEvent(new CustomEvent('journalfavoritechange', { detail: { id, saved } }))
}

export function notifyFavoriteStatus(id: string, saved: boolean) {
  document.dispatchEvent(
    new CustomEvent('journalfavoritechange', { detail: { id, saved, observed: true } })
  )
}

export interface SessionJournalFeedbackAdapter extends JournalFeedbackAdapter {
  dismissFavorite(postId: string): void
  reset(): void
  dispose(): void
  readonly active: boolean
  readonly ownedIds: readonly string[]
}

export function useJournalFeedbackScope(
  identity: () => string | undefined,
  feedback: SessionJournalFeedbackAdapter
) {
  let principalId = identity()
  return useJournalOperationScope(identity, () => {
    const nextPrincipalId = identity()
    if (principalId !== undefined || nextPrincipalId !== undefined) feedback.reset()
    principalId = nextPrincipalId
  })
}

export function createJournalFeedbackAdapter(
  store: ReturnType<typeof useToastStore>
): SessionJournalFeedbackAdapter {
  const createSource = () => ({ active: true, toasts: new Map<string, string | undefined>() })
  let source = createSource()
  let disposed = false

  function prune(replacedPost?: string) {
    const current = new Set(store.toasts.map((toast) => toast.id))
    for (const [id, post] of source.toasts) {
      if (!current.has(id)) source.toasts.delete(id)
      else if (replacedPost !== undefined && post === replacedPost) {
        source.toasts.delete(id)
        store.removeToast(id)
      }
    }
  }
  function invalidate() {
    source.active = false
    for (const id of source.toasts.keys()) store.removeToast(id)
    source.toasts.clear()
  }

  return {
    get active() {
      return !disposed && source.active
    },
    get ownedIds() {
      prune()
      return [...source.toasts.keys()]
    },
    dismissFavorite(postId) {
      prune(publicIdKey(postId))
    },
    show(message, action, options) {
      if (disposed) return
      const post = action?.favoritePostId ? publicIdKey(action.favoritePostId) : undefined
      prune(post)
      const owner = source
      // Both surfaces can report one failed write. Sticky errors require manual dismissal.
      const last = store.toasts.at(-1)
      if (
        options?.type === 'error' &&
        (options.duration ?? 0) === 0 &&
        !action &&
        last?.type === 'error' &&
        owner.toasts.has(last.id) &&
        last.duration === 0 &&
        !last.action &&
        last.title === options.title &&
        last.message === message
      )
        return
      const id = store.addToast(options?.type ?? 'info', message, options?.duration, {
        ...(options?.title === undefined ? {} : { title: options.title }),
        ...(action === undefined
          ? {}
          : {
              action: {
                label: action.label,
                onClick: () => {
                  if (owner.active && store.toasts.some((toast) => toast.id === id))
                    return action.run()
                },
              },
            }),
      })
      owner.toasts.set(id, post)
    },
    reset() {
      if (disposed) return
      invalidate()
      source = createSource()
    },
    dispose() {
      if (disposed) return
      disposed = true
      invalidate()
    },
  }
}
