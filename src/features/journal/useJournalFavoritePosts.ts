import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { postService, type PostDetailResponse } from '@/api/postService'
import type { FavoriteResponse } from '@/api/favoriteService'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { publicIdKey } from '@/types/publicId'
import { favoriteModel, type JournalPost } from './models'

function postSummaryKey(post: FavoriteResponse['post']) {
  return JSON.stringify(
    post
      ? [
          publicIdKey(post.id),
          post.title,
          post.platform,
          post.post_url,
          post.media_id,
          post.media_type,
          post.stream_url,
          post.thumbnail_url,
          post.author_name,
        ]
      : null
  )
}

type ActivePost = {
  id: FavoriteResponse['post_id']
  summary: string
  rows: { item: FavoriteResponse; index: number }[]
}

function indexFavoritePosts(items: FavoriteResponse[]) {
  const posts = new Map<string, ActivePost>()
  for (const [index, item] of items.entries()) {
    const key = publicIdKey(item.post_id)
    const post = posts.get(key)
    if (post) post.rows.push({ item, index })
    else {
      posts.set(key, {
        id: item.post_id,
        summary: postSummaryKey(item.post),
        rows: [{ item, index }],
      })
    }
  }
  return posts
}

function savedPost(item: FavoriteResponse, detail?: PostDetailResponse) {
  // A cached detail keeps its original request ID; each favorite uses its current spelling.
  return favoriteModel(
    item,
    detail && detail.id !== item.post_id ? { ...detail, id: item.post_id } : detail
  )
}

export function useJournalFavoritePosts(enabled: Ref<boolean>) {
  const auth = useAuthStore(),
    favorites = useFavoritesStore()
  const posts = ref<JournalPost[]>([])
  const details = new Map<string, { detail: PostDetailResponse; summary: string }>()
  const pending = new Map<string, { controller: AbortController; summary: string }>()
  let activePosts = new Map<string, ActivePost>()
  let queue: [string, ActivePost][] = []
  let owner: string | undefined

  function cancelPending() {
    queue = []
    activePosts.clear()
    for (const { controller } of pending.values()) controller.abort()
    pending.clear()
  }
  function resetSession() {
    cancelPending()
    details.clear()
    posts.value = []
  }
  onScopeDispose(registerPrivateSessionReset(resetSession))
  onScopeDispose(cancelPending)

  function trimDetails() {
    const limit = Math.max(300, activePosts.size)
    if (details.size <= limit) return
    for (const id of details.keys()) {
      if (details.size <= limit) break
      if (!activePosts.has(id)) details.delete(id)
    }
  }

  const current = () => enabled.value && auth.isAuthenticated && auth.user?.id === owner
  async function loadDetail(key: string, { id, summary }: ActivePost, signal: AbortSignal) {
    let detail: PostDetailResponse
    try {
      detail = await postService.getPost(id, { signal, skipErrorToast: true })
    } catch {
      // Keep the saved summary when its public detail cannot be loaded.
      return
    }
    const active = activePosts.get(key)
    if (!active || signal.aborted || !current()) return
    details.set(key, { detail, summary })
    trimDetails()
    const updated = posts.value.slice()
    for (const { item, index } of active.rows) updated[index] = savedPost(item, detail)
    posts.value = updated
  }

  function scheduleDetails() {
    while (current() && pending.size < 2) {
      const next = queue.pop()
      if (!next) return
      const [key, post] = next
      const controller = new AbortController()
      pending.set(key, { controller, summary: post.summary })
      void loadDetail(key, post, controller.signal).finally(() => {
        if (controller.signal.aborted) return
        pending.delete(key)
        scheduleDetails()
      })
    }
  }

  watch(
    [enabled, () => auth.user?.id, () => auth.isAuthenticated, () => favorites.items],
    ([active, userId, authenticated]) => {
      if (owner !== userId || !authenticated) {
        resetSession()
        owner = userId
      }
      if (!authenticated) return
      activePosts = indexFavoritePosts(favorites.items)
      for (const [key, { summary }] of activePosts) {
        const cached = details.get(key)
        if (cached && cached.summary !== summary) details.delete(key)
      }
      trimDetails()
      if (!active) {
        cancelPending()
        posts.value = []
        return
      }
      for (const [key, request] of pending) {
        if (activePosts.get(key)?.summary !== request.summary) {
          request.controller.abort()
          pending.delete(key)
        }
      }
      posts.value = favorites.items.map((item) =>
        savedPost(item, details.get(publicIdKey(item.post_id))?.detail)
      )
      queue = [...activePosts].filter(([key]) => !details.has(key) && !pending.has(key)).reverse()
      scheduleDetails()
    },
    { immediate: true, deep: true }
  )
  return posts
}
