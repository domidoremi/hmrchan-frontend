import { onScopeDispose } from 'vue'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  type AuthSessionSnapshot,
} from '@/services/authSessionScope'

type CommentList = 'comments' | 'likes' | 'comment-favorites'
const pending = new Map<CommentList, { session: AuthSessionSnapshot; request: Promise<void> }>()

export function useCommentHistoryRemoval(list: CommentList) {
  const session = captureAuthSessionSnapshot()
  let disposed = false
  onScopeDispose(() => {
    disposed = true
  })
  const isCurrent = () => !disposed && isAuthSessionSnapshotCurrent(session)

  // Only a returning view waits. The original view still supports pagination during removal.
  const previous = pending.get(list)
  const ready =
    previous && isAuthSessionSnapshotCurrent(previous.session)
      ? Promise.allSettled([previous.request]).then(() => undefined)
      : undefined

  async function track(request: Promise<void>) {
    const removal = { session, request }
    pending.set(list, removal)
    try {
      await request
    } finally {
      if (pending.get(list) === removal) pending.delete(list)
    }
  }

  return { ready, track, isCurrent }
}
