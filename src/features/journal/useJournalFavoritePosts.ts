import { onScopeDispose, ref, watch, type Ref } from 'vue'
import type { FavoriteResponse } from '@/api/favoriteService'
import { postService, type PostDetailResponse } from '@/api/postService'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { favoriteModel, type JournalPost } from './models'

const INACTIVE_DETAIL_LIMIT = 300

interface DetailWorker {
  id?: string
  controller: AbortController
}

export function useJournalFavoritePosts(enabled: Ref<boolean>) {
  const auth = useAuthStore(),
    favorites = useFavoritesStore()
  const posts = ref<JournalPost[]>([])
  const details = new Map<string, PostDetailResponse>()
  let owner: string | undefined
  const positions = new Map<string, { index: number; item: FavoriteResponse }[]>()
  let rows: JournalPost[] = []
  let queue: string[] = []
  const workers: DetailWorker[] = Array.from({ length: 2 }, () => ({
    controller: new AbortController(),
  }))

  function cancel(worker: DetailWorker) {
    worker.controller.abort()
    worker.controller = new AbortController()
    delete worker.id
  }
  function reset() {
    workers.forEach(cancel)
    details.clear()
    positions.clear()
    queue = []
    rows = []
    posts.value = []
  }
  const unregister = registerPrivateSessionReset(reset)
  onScopeDispose(() => {
    unregister()
    for (const worker of workers) worker.controller.abort()
  })

  async function loadDetails(worker: DetailWorker) {
    const { signal } = worker.controller
    while (!signal.aborted) {
      const id = queue.pop()
      if (id === undefined) return
      worker.id = id
      let detail: PostDetailResponse | undefined
      try {
        detail = await postService.getPost(id, { signal, skipErrorToast: true })
      } catch {
        // Keep a saved entry available when its public detail cannot be loaded.
      }
      if (signal.aborted) return
      delete worker.id
      if (!enabled.value || !auth.isAuthenticated || auth.user?.id !== owner) return
      if (!detail) continue
      details.set(id, detail)
      for (const { index, item } of positions.get(id) ?? [])
        rows[index] = favoriteModel(item, detail)
      posts.value = rows.slice()
    }
  }

  function schedule() {
    // Rebuild only the waiting list. Running requests now populate the latest rows and notes.
    for (const worker of workers) {
      if (worker.id !== undefined && !positions.has(worker.id)) cancel(worker)
    }
    queue = [...positions.keys()]
      .filter((id) => !details.has(id) && !workers.some((worker) => worker.id === id))
      .reverse()
    for (const worker of workers) {
      if (worker.id === undefined) void loadDetails(worker)
    }
  }

  watch(
    [enabled, () => auth.user?.id, () => auth.isAuthenticated, () => favorites.items],
    ([active, userId, authenticated]) => {
      if (owner !== userId || !authenticated) {
        reset()
        owner = userId
      }
      const items = active && authenticated ? favorites.items : []
      positions.clear()
      rows = items.map((item, index) => {
        const id = item.post_id
        const entries = positions.get(id)
        if (entries) entries.push({ index, item })
        else positions.set(id, [{ index, item }])
        return favoriteModel(item, details.get(id))
      })
      if (details.size > INACTIVE_DETAIL_LIMIT) {
        const unused = [...details.keys()].filter((id) => !positions.has(id))
        for (const id of unused.slice(0, -INACTIVE_DETAIL_LIMIT)) details.delete(id)
      }
      posts.value = rows.slice()
      schedule()
    },
    { immediate: true, deep: true }
  )
  return posts
}
