import { useAuthStore } from '@/stores'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  type AuthSessionSnapshot,
} from '@/services/authSessionScope'

type HistoryList = 'comments' | 'likes' | 'comment-favorites' | 'browsing'
interface PendingRemoval {
  session: AuthSessionSnapshot
  ownerId: string
  origin: symbol
  request: Promise<void>
}
const pending = new Map<HistoryList, Set<PendingRemoval>>()

export function useProfileHistoryRemoval(list: HistoryList) {
  const authStore = useAuthStore()
  const origin = Symbol(list)

  async function track(request: Promise<void>) {
    const removal = {
      session: captureAuthSessionSnapshot(),
      ownerId: authStore.user?.id ?? '',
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
    track,
    // A returning view waits for durable writes from an earlier view. The view
    // that dispatched them remains free to paginate while the writes settle.
    get ready() {
      const requests = [...(pending.get(list) ?? [])].filter(
        (entry) =>
          entry.origin !== origin &&
          entry.ownerId === authStore.user?.id &&
          isAuthSessionSnapshotCurrent(entry.session)
      )
      return requests.length
        ? Promise.allSettled(requests.map((entry) => entry.request)).then(() => undefined)
        : undefined
    },
  }
}
