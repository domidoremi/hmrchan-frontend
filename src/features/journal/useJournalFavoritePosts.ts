import { onScopeDispose, ref, watch, type Ref } from 'vue'
import type { FavoriteResponse } from '@/api/favoriteService'
import { postService, type PostDetailResponse } from '@/api/postService'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { publicIdKey } from '@/types/publicId'
import {
  shouldDiscardPostDetail,
  subscribePostEntityInvalidation,
} from '@/utils/cache/postEntityRefresh'
import { favoriteModel, type JournalPost } from './models'

const INACTIVE_DETAIL_LIMIT = 300

interface DetailWorker {
  id?: string
  summaryKey: string | undefined
  controller: AbortController
}

function getSummaryKey(post: NonNullable<FavoriteResponse['post']>): string {
  return JSON.stringify([
    publicIdKey(post.id),
    post.title,
    post.platform,
    post.post_url,
    post.author_name,
    post.media_id,
    post.media_type,
    post.stream_url,
    post.thumbnail_url,
  ])
}

function savedPost(item: FavoriteResponse, detail?: PostDetailResponse): JournalPost {
  return favoriteModel(
    item,
    detail && detail.id !== item.post_id ? { ...detail, id: item.post_id } : detail
  )
}

export type FavoriteDetails = Map<
  string,
  // A missing or inaccessible detail keeps its saved row, but is not a reading target.
  { summaryKey: string | undefined; detail: PostDetailResponse | null }
>

export function useJournalFavoritePosts(
  enabled: Ref<boolean>,
  details: FavoriteDetails = new Map()
) {
  const auth = useAuthStore(),
    favorites = useFavoritesStore()
  const posts = ref<JournalPost[]>([])
  let owner = auth.user?.id
  const positions = new Map<
    string,
    {
      id: FavoriteResponse['post_id']
      summaryKey: string | undefined
      entries: { index: number; item: FavoriteResponse }[]
    }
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
  onScopeDispose(
    subscribePostEntityInvalidation((id) => {
      // A preview can invalidate a detail before we leave for the full post.
      for (const worker of workers) {
        if (worker.id === id) {
          cancel(worker)
          void loadDetails(worker)
        }
      }
      const position = positions.get(id)
      if (!position) {
        details.delete(id)
        return
      }
      details.set(id, { summaryKey: position.summaryKey, detail: null })
      for (const { index, item } of position.entries) rows[index] = savedPost(item)
      posts.value = rows.slice()
    })
  )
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
      let detail: PostDetailResponse | null | undefined
      try {
        detail = await postService.getPost(position.id, { signal, skipErrorToast: true })
      } catch (error) {
        if (shouldDiscardPostDetail(error)) detail = null
      }
      if (signal.aborted) return
      delete worker.id
      worker.summaryKey = undefined
      if (!enabled.value || !auth.isAuthenticated || auth.user?.id !== owner) return
      if (detail === undefined) continue
      details.set(id, { summaryKey, detail })
      if (!detail) continue
      for (const { index, item } of positions.get(id)?.entries ?? [])
        rows[index] = savedPost(item, detail)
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
      .filter((id) => !details.get(id)?.detail && !workers.some((worker) => worker.id === id))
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
        const id = publicIdKey(item.post_id)
        const position = positions.get(id)
        const summaryKey = item.post && getSummaryKey(item.post)
        if (position) {
          position.entries.push({ index, item })
          position.summaryKey ??= summaryKey
        } else {
          positions.set(id, { id: item.post_id, summaryKey, entries: [{ index, item }] })
        }
      }
      // Mutation responses can omit the embedded summary without changing the post.
      for (const [id, { summaryKey }] of positions) {
        if (summaryKey !== undefined && details.get(id)?.summaryKey !== summaryKey)
          details.delete(id)
      }
      rows = items.map((item) => {
        const id = publicIdKey(item.post_id)
        const cached = details.get(id)
        if (cached) {
          details.delete(id)
          details.set(id, cached)
        }
        return savedPost(item, cached?.detail ?? undefined)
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
