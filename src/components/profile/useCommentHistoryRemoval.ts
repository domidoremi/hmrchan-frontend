import { computed, onScopeDispose, ref, watch } from 'vue'
import { useAuthStore } from '@/stores'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
  type AuthSessionSnapshot,
} from '@/services/authSessionScope'

type CommentList = 'comments' | 'likes' | 'comment-favorites'
interface PendingRemoval {
  session: AuthSessionSnapshot
  ownerId: string
  origin: symbol
  request: Promise<void>
}
const pending = new Map<CommentList, Set<PendingRemoval>>()

export function useCommentHistoryRemoval(list: CommentList) {
  const authStore = useAuthStore()
  const ownerId = computed(() => authStore.user?.id ?? '')
  const epoch = ref(captureAuthSessionSnapshot().epoch)
  const version = ref(0)
  const origin = Symbol(list)
  let disposed = false
  const unsubscribe = subscribeAuthSessionScope((session) => {
    epoch.value = session.epoch
  })
  watch([ownerId, epoch], () => {
    version.value += 1
  })
  onScopeDispose(() => {
    disposed = true
    unsubscribe()
  })

  function capture() {
    const owner = ownerId.value
    const generation = version.value
    const session = captureAuthSessionSnapshot()
    return () =>
      !disposed &&
      Boolean(owner) &&
      ownerId.value === owner &&
      version.value === generation &&
      isAuthSessionSnapshotCurrent(session)
  }

  async function track(request: Promise<void>) {
    const removal = {
      session: captureAuthSessionSnapshot(),
      ownerId: ownerId.value,
      origin,
      request,
    }
    const requests = pending.get(list) ?? new Set<PendingRemoval>()
    requests.add(removal)
    pending.set(list, requests)
    try {
      await request
    } finally {
      requests.delete(removal)
      if (requests.size === 0 && pending.get(list) === requests) pending.delete(list)
    }
  }

  return {
    version,
    capture,
    track,
    isCurrent: () => capture()(),
    // A returning view waits for durable writes from an earlier view. The view
    // that dispatched them remains free to paginate while the writes settle.
    get ready() {
      const requests = [...(pending.get(list) ?? [])].filter(
        (entry) =>
          entry.origin !== origin &&
          entry.ownerId === ownerId.value &&
          isAuthSessionSnapshotCurrent(entry.session)
      )
      return requests.length
        ? Promise.allSettled(requests.map((entry) => entry.request)).then(() => undefined)
        : undefined
    },
  }
}
