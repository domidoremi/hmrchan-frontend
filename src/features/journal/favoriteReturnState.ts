import { onScopeDispose, provide, type Ref } from 'vue'
import { onBeforeRouteLeave, type Router } from 'vue-router'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { isUuidV7String, publicIdKey } from '@/types/publicId'
import { subscribePostEntityInvalidation } from '@/utils/cache/postEntityRefresh'
import {
  isCurrentEntry,
  listPositionKey,
  readList,
  returnLifetime,
  type ListEntry,
} from './listReturnState'
import type { JournalPost } from './models'
import type { FavoriteDetails } from './useJournalFavoritePosts'

type CollectionOrder = {
  owner: string
  generation: symbol
  order: Map<string, string>
}
type FavoriteReturn = ListEntry & CollectionOrder & { details: FavoriteDetails }

// Pinia owns the current favorites, notes, and pagination. Keep this visit's
// visible order and public details in memory, never in the shared link or history.
let saved: FavoriteReturn | undefined
let expiry: ReturnType<typeof setTimeout> | undefined
function clear() {
  saved = undefined
  clearTimeout(expiry)
  expiry = undefined
}
registerPrivateSessionReset(clear)
subscribeAuthSessionScope(clear)
subscribePostEntityInvalidation((key) => {
  saved?.details.delete(key)
  saved?.order.delete(key)
})

function currentCollection(snapshot: CollectionOrder) {
  const auth = useAuthStore()
  const favorites = useFavoritesStore()
  if (
    auth.isAuthenticated &&
    snapshot.owner === auth.user?.id &&
    snapshot.generation === favorites.currentListGeneration() &&
    (!favorites.error || favorites.hasPaginationError)
  )
    return favorites
  return undefined
}

export function favoritePostNavigation(router: Router, id: string) {
  const { favoriteFrom, position } = router.options.history.state
  if (typeof favoriteFrom !== 'number') return undefined
  if (
    !saved ||
    saved.position !== favoriteFrom ||
    typeof position !== 'number' ||
    position <= favoriteFrom ||
    saved.expires <= Date.now()
  )
    return null

  const favorites = currentCollection(saved)
  if (!favorites) return null
  // An unsaved post may still be open. Keep it as the starting point but
  // never offer it again when stepping from a different post.
  const current = publicIdKey(id)
  const remaining = new Set(favorites.items.map((item) => publicIdKey(item.post_id)))
  const ids: string[] = []
  let index = -1
  for (const [key, postId] of saved.order) {
    if (key === current) index = ids.length
    else if (!remaining.has(key) || saved.details.get(key)?.detail === null) continue
    ids.push(postId)
  }
  return index < 0 ? null : { ids, index, state: { favoriteFrom } }
}

export function useFavoriteReturnState(
  router: Router,
  root: Ref<HTMLElement | undefined>,
  visiblePosts: () => JournalPost[]
) {
  const auth = useAuthStore()
  const favorites = useFavoritesStore()
  const history = router.options.history
  let source = history.state
  const snapshot = saved
  clear()
  const restored = snapshot && currentCollection(snapshot) && isCurrentEntry(snapshot, router)
  if (restored && snapshot.list) provide(listPositionKey, snapshot.list)
  const details: FavoriteDetails = restored ? snapshot.details : new Map()

  // Capture the visit before global guards can wait for a session or list change.
  let leaving: CollectionOrder | undefined
  let previousTrip = restored ? snapshot : undefined
  const cancel = () => {
    leaving = undefined
    previousTrip = undefined
  }
  onScopeDispose(subscribeAuthSessionScope(cancel))
  onScopeDispose(registerPrivateSessionReset(cancel))
  onScopeDispose(
    subscribePostEntityInvalidation((key) => {
      previousTrip?.order.delete(key)
      leaving?.order.delete(key)
    })
  )
  onBeforeRouteLeave((to, from) => {
    leaving = undefined
    const owner = auth.user?.id
    if (from.name !== 'profile-favorites' || to.name !== 'post-detail' || !owner) return
    let order = new Map<string, string>()
    // Forward has already moved the browser, unlike a new push. A matching
    // numeric position alone cannot attach an old trip to a replacement list.
    if (history.state['position'] === source['position']) {
      for (const { id } of visiblePosts()) {
        if (isUuidV7String(id)) order.set(publicIdKey(id), id)
      }
    } else if (
      previousTrip &&
      previousTrip.path === from.fullPath &&
      previousTrip.detail === source['forward'] &&
      previousTrip.expires > Date.now() &&
      currentCollection(previousTrip)
    ) {
      order = previousTrip.order
    }
    leaving = { owner, generation: favorites.currentListGeneration(), order }
  })
  onScopeDispose(
    router.afterEach((to, from, failure) => {
      if (failure || from.name !== 'profile-favorites') return
      if (to.name === 'profile-favorites') {
        source = history.state
        return
      }
      const { position, forward } = source
      const { current, position: target } = history.state
      if (
        to.name !== 'post-detail' ||
        current !== to.fullPath ||
        typeof position !== 'number' ||
        typeof target !== 'number' ||
        target <= position ||
        !leaving ||
        !currentCollection(leaving)?.items.length
      )
        return
      if (import.meta.env.DEV && from.query['journal-fixture'] === 'reference') return
      const id = to.params['id']
      let linked =
        history.state['favoriteFrom'] === position &&
        typeof id === 'string' &&
        leaving.order.has(publicIdKey(id))
      // A history-menu jump across linked posts still points back through the first detail.
      let detail = to.fullPath
      if (target > position + 1) {
        if (typeof forward !== 'string') return
        const entry = router.resolve(forward)
        if (entry.name !== 'post-detail') return
        const first = entry.params['id']
        // The landing page can be unrelated. Keep the verified trip for Back;
        // favoritePostNavigation separately checks each entry's source and id.
        linked = typeof first === 'string' && leaving.order.has(publicIdKey(first))
        detail = forward
      }
      saved = {
        path: from.fullPath,
        detail,
        position,
        list: readList(root.value),
        expires: Date.now() + returnLifetime,
        owner: leaving.owner,
        generation: leaving.generation,
        details,
        order: linked ? leaving.order : new Map(),
      }
      expiry = setTimeout(clear, returnLifetime)
    })
  )
  return { details, restored: Boolean(restored) }
}
