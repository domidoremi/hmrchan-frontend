import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { postService, type PostDetailResponse } from '@/api/postService'
import type { FavoriteResponse } from '@/api/favoriteService'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { favoriteModel, type JournalPost } from './models'

function postSummaryKey(post: FavoriteResponse['post']) {
  return JSON.stringify(
    post
      ? [
          post.id,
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

export function useJournalFavoritePosts(enabled: Ref<boolean>) {
  const auth = useAuthStore(),
    favorites = useFavoritesStore()
  const posts = ref<JournalPost[]>([])
  type PostId = FavoriteResponse['post_id']
  const details = new Map<PostId, { detail: PostDetailResponse; summary: string }>()
  const pending = new Map<PostId, { controller: AbortController; summary: string }>()
  let activePosts = new Map<PostId, string>()
  let queue: [PostId, string][] = []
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
  async function loadDetail(id: PostId, summary: string, signal: AbortSignal) {
    let detail: PostDetailResponse
    try {
      detail = await postService.getPost(id, { signal, skipErrorToast: true })
    } catch {
      // Keep the saved summary when its public detail cannot be loaded.
      return
    }
    if (signal.aborted || !current()) return
    details.set(id, { detail, summary })
    trimDetails()
    const item = favorites.items.find((favorite) => favorite.post_id === id)
    if (item) {
      posts.value = posts.value.map((post) => (post.id === id ? favoriteModel(item, detail) : post))
    }
  }

  function scheduleDetails() {
    while (current() && pending.size < 2) {
      const next = queue.pop()
      if (!next) return
      const [id, summary] = next
      const controller = new AbortController()
      pending.set(id, { controller, summary })
      void loadDetail(id, summary, controller.signal).finally(() => {
        if (controller.signal.aborted) return
        pending.delete(id)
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
      activePosts = new Map(
        favorites.items.map((item) => [item.post_id, postSummaryKey(item.post)])
      )
      for (const [id, summary] of activePosts) {
        const cached = details.get(id)
        if (cached && cached.summary !== summary) details.delete(id)
      }
      trimDetails()
      if (!active) {
        cancelPending()
        posts.value = []
        return
      }
      for (const [id, request] of pending) {
        if (activePosts.get(id) !== request.summary) {
          request.controller.abort()
          pending.delete(id)
        }
      }
      posts.value = favorites.items.map((item) =>
        favoriteModel(item, details.get(item.post_id)?.detail)
      )
      queue = [...activePosts].filter(([id]) => !details.has(id) && !pending.has(id)).reverse()
      scheduleDetails()
    },
    { immediate: true, deep: true }
  )
  return posts
}
