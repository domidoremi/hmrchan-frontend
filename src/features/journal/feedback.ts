import { defaultDocument, useEventListener } from '@vueuse/core'
import type { useToastStore } from '@/stores/toast'
import type { JournalFeedbackAdapter } from './runtime'
import { useJournalOperationScope } from './useJournalOperationScope'

// Only ordinary request feedback is delegated to the Journal owner.
// Authentication, challenge, integrity, trust and rate handling stay in client.
export const journalFavoriteFeedback = { skipErrorToast: true } as const

export function notifyFavoriteChange(id: string, saved: boolean) {
  document.dispatchEvent(new CustomEvent('journalfavoritechange', { detail: { id, saved } }))
}

export interface SessionJournalFeedbackAdapter extends JournalFeedbackAdapter {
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

  // Both card and detail synchronously follow a confirmed change with a success
  // action. Status reads and undo also notify, but do not issue another action.
  let change: { id: string } | undefined
  const stop = useEventListener(defaultDocument, 'journalfavoritechange', (event) => {
    const detail = (event as CustomEvent<{ id: string }>).detail
    change = detail
    queueMicrotask(() => {
      if (change === detail) change = undefined
    })
  })

  function prune() {
    const current = new Set(store.toasts.map((toast) => toast.id))
    for (const id of source.toasts.keys()) if (!current.has(id)) source.toasts.delete(id)
  }
  function invalidate() {
    change = undefined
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
    show(message, action, options) {
      if (disposed) return
      prune()
      const owner = source
      const favoritePostId = action && options?.type === 'success' ? change?.id : undefined
      change = undefined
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
      if (favoritePostId) {
        for (const [previous, postId] of owner.toasts) {
          if (postId !== favoritePostId) continue
          store.removeToast(previous)
          owner.toasts.delete(previous)
        }
      }
      owner.toasts.set(id, favoritePostId)
    },
    reset() {
      if (disposed) return
      invalidate()
      source = createSource()
    },
    dispose() {
      if (disposed) return
      disposed = true
      stop()
      invalidate()
    },
  }
}
