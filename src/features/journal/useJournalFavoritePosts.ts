import { onScopeDispose, ref, watch, type Ref } from 'vue'
import type { FavoriteResponse } from '@/api/favoriteService'
import { postService, type PostDetailResponse } from '@/api/postService'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { favoriteModel, type JournalPost } from './models'

const INACTIVE_DETAIL_LIMIT = 300

interface DetailWorker {
  id?: string
  summaryKey: string | undefined
  controller: AbortController
}

function getSummaryKey(post: NonNullable<FavoriteResponse['post']>): string {
  return JSON.stringify([
    post.title,
    post.platform,
    post.author_name,
    post.media_id,
    post.media_type,
    post.stream_url,
    post.thumbnail_url,
  ])
}

export function useJournalFavoritePosts(enabled: Ref<boolean>) {
  const auth = useAuthStore(),
    favorites = useFavoritesStore()
  const posts = ref<JournalPost[]>([])
  const details = new Map<string, { summaryKey: string | undefined; detail: PostDetailResponse }>()
  let owner: string | undefined
  const positions = new Map<
    string,
    { summaryKey: string | undefined; entries: { index: number; item: FavoriteResponse }[] }
  >()
  let rows: JournalPost[] = []
  let queue: string[] = []
  const workers: DetailWorker[] = Array.from({ length: 2 }, () => ({
    summaryKey: undefined,
    controller: new AbortController(),
  }))

  function cancel(worker: DetailWorker) {
    worker.controller.abort()
    worker.controller = new AbortController()
    delete worker.id
    worker.summaryKey = undefined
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
      const position = positions.get(id)
      if (!position) continue
      const { summaryKey } = position
      worker.id = id
      worker.summaryKey = summaryKey
      let detail: PostDetailResponse | undefined
      try {
        detail = await postService.getPost(id, { signal, skipErrorToast: true })
      } catch {
        // Keep a saved entry available when its public detail cannot be loaded.
      }
      if (signal.aborted) return
      delete worker.id
      worker.summaryKey = undefined
      if (!enabled.value || !auth.isAuthenticated || auth.user?.id !== owner) return
      if (!detail) continue
      details.set(id, { summaryKey, detail })
      for (const { index, item } of positions.get(id)?.entries ?? [])
        rows[index] = favoriteModel(item, detail)
      posts.value = rows.slice()
    }
  }

  function schedule() {
    // Keep requests for unchanged summaries; the latest rows can have new positions and notes.
    for (const worker of workers) {
      if (worker.id === undefined) continue
      const position = positions.get(worker.id)
      if (
        !position ||
        (position.summaryKey !== undefined && position.summaryKey !== worker.summaryKey)
      ) {
        cancel(worker)
      }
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
      for (const [index, item] of items.entries()) {
        const id = item.post_id
        const position = positions.get(id)
        const summaryKey = item.post && getSummaryKey(item.post)
        if (position) {
          position.entries.push({ index, item })
          position.summaryKey ??= summaryKey
        } else {
          positions.set(id, { summaryKey, entries: [{ index, item }] })
        }
      }
      // Mutation responses can omit the embedded summary without changing the post.
      for (const [id, { summaryKey }] of positions) {
        if (summaryKey !== undefined && details.get(id)?.summaryKey !== summaryKey)
          details.delete(id)
      }
      rows = items.map((item) => favoriteModel(item, details.get(item.post_id)?.detail))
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
