import { ref, watch, type Ref } from 'vue'
import { postService, type PostDetailResponse } from '@/api/postService'
import type { FavoriteResponse } from '@/api/favoriteService'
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
  const details = new Map<string, { detail: PostDetailResponse; summary: string }>()
  let owner: string | undefined

  watch(
    [enabled, () => auth.user?.id, () => auth.isAuthenticated, () => favorites.items],
    async ([active, userId, authenticated], _, onCleanup) => {
      const controller = new AbortController()
      onCleanup(() => controller.abort())
      if (owner !== userId) {
        details.clear()
        owner = userId
      }
      const activePosts = new Map<string, string>(
        favorites.items.map((item) => [item.post_id, postSummaryKey(item.post)])
      )
      for (const [id, summary] of activePosts) {
        const cached = details.get(id)
        if (cached && cached.summary !== summary) details.delete(id)
      }
      function trimDetails() {
        const limit = Math.max(300, activePosts.size)
        if (details.size <= limit) return
        for (const id of details.keys()) {
          if (details.size <= limit) break
          if (!activePosts.has(id)) details.delete(id)
        }
      }
      trimDetails()
      if (!active || !authenticated) {
        posts.value = []
        return
      }
      const current = () => !controller.signal.aborted && auth.user?.id === userId
      const render = () => {
        if (current()) {
          posts.value = favorites.items.map((item) =>
            favoriteModel(item, details.get(item.post_id)?.detail)
          )
        }
      }
      render()
      const queue = [...activePosts].filter(([id]) => !details.has(id))
      async function worker() {
        while (current()) {
          const next = queue.shift()
          if (!next) return
          const [id, summary] = next
          try {
            const detail = await postService.getPost(id, {
              signal: controller.signal,
              skipErrorToast: true,
            })
            if (!current()) return
            details.set(id, { detail, summary })
            trimDetails()
            const item = favorites.items.find((favorite) => favorite.post_id === id)
            if (item) {
              posts.value = posts.value.map((post) =>
                post.id === id ? favoriteModel(item, detail) : post
              )
            }
          } catch {
            // Keep a saved entry available when its public detail cannot be loaded.
          }
        }
      }
      await Promise.all([worker(), worker()])
    },
    { immediate: true, deep: true }
  )
  return posts
}
