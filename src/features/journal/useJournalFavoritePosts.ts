import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { postService, type PostDetailResponse } from '@/api/postService'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { favoriteModel, type JournalPost } from './models'

const INACTIVE_DETAIL_LIMIT = 300

export function useJournalFavoritePosts(enabled: Ref<boolean>) {
  const auth = useAuthStore(),
    favorites = useFavoritesStore()
  const posts = ref<JournalPost[]>([])
  const details = new Map<string, PostDetailResponse>()
  let owner: string | undefined
  let generation = 0
  let activeController: AbortController | undefined
  const unregister = registerPrivateSessionReset(() => {
    generation++
    activeController?.abort()
    details.clear()
    posts.value = []
  })
  onScopeDispose(unregister)

  watch(
    [enabled, () => auth.user?.id, () => auth.isAuthenticated, () => favorites.items],
    async ([active, userId, authenticated], _, onCleanup) => {
      const controller = new AbortController()
      activeController = controller
      const session = generation
      onCleanup(() => controller.abort())
      if (owner !== userId || !authenticated) {
        details.clear()
        owner = userId
      }
      const items = active && authenticated ? [...favorites.items] : []
      const positions = new Map<string, number[]>()
      const rows = items.map((item, index) => {
        const id = item.post_id
        const indices = positions.get(id)
        if (indices) indices.push(index)
        else positions.set(id, [index])
        return favoriteModel(item, details.get(id))
      })
      if (details.size > INACTIVE_DETAIL_LIMIT) {
        const unused = [...details.keys()].filter((id) => !positions.has(id))
        for (const id of unused.slice(0, -INACTIVE_DETAIL_LIMIT)) details.delete(id)
      }
      posts.value = rows.slice()
      if (!items.length) return
      const current = () =>
        !controller.signal.aborted && generation === session && auth.user?.id === userId
      const queue = positions.entries()
      async function worker() {
        for (const [id, indices] of queue) {
          if (!current()) return
          if (details.has(id)) continue
          try {
            const detail = await postService.getPost(id, {
              signal: controller.signal,
              skipErrorToast: true,
            })
            if (!current()) return
            details.set(id, detail)
            for (const index of indices) rows[index] = favoriteModel(items[index]!, detail)
            posts.value = rows.slice()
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
