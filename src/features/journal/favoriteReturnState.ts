import { onScopeDispose, provide, type Ref } from 'vue'
import type { Router } from 'vue-router'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { subscribePostEntityInvalidation } from '@/utils/cache/postEntityRefresh'
import {
  isCurrentEntry,
  listPositionKey,
  readList,
  returnLifetime,
  type ListEntry,
} from './listReturnState'
import type { FavoriteDetails } from './useJournalFavoritePosts'

type FavoriteReturn = ListEntry & {
  owner: string
  generation: symbol
  details: FavoriteDetails
}

// Pinia owns the current favorites, notes, and pagination. Only carry across
// the public details already loaded for this particular visit to the list.
let saved: FavoriteReturn | undefined
let expiry: ReturnType<typeof setTimeout> | undefined
function clear() {
  saved = undefined
  clearTimeout(expiry)
  expiry = undefined
}
registerPrivateSessionReset(clear)
subscribeAuthSessionScope(clear)
subscribePostEntityInvalidation((key) => saved?.details.delete(key))

export function useFavoriteReturnState(router: Router, root: Ref<HTMLElement | undefined>) {
  const auth = useAuthStore()
  const favorites = useFavoritesStore()
  const history = router.options.history
  let source = history.state
  const snapshot = saved
  clear()
  const canResume = () => auth.isAuthenticated && (!favorites.error || favorites.hasPaginationError)
  const restored =
    snapshot &&
    canResume() &&
    snapshot.owner === auth.user?.id &&
    snapshot.generation === favorites.currentListGeneration() &&
    isCurrentEntry(snapshot, router)
  if (restored && snapshot.list) provide(listPositionKey, snapshot.list)
  const details: FavoriteDetails = restored ? snapshot.details : new Map()

  onScopeDispose(
    router.afterEach((to, from, failure) => {
      if (failure || from.name !== 'profile-favorites') return
      if (to.name === 'profile-favorites') {
        source = history.state
        return
      }
      const { position, forward } = source
      const { current, position: target } = history.state
      const owner = auth.user?.id
      if (
        to.name !== 'post-detail' ||
        current !== to.fullPath ||
        typeof position !== 'number' ||
        typeof target !== 'number' ||
        target <= position ||
        !owner ||
        !canResume() ||
        !favorites.items.length
      )
        return
      if (import.meta.env.DEV && from.query['journal-fixture'] === 'reference') return
      // A history-menu jump across linked posts still points back through the first detail.
      let detail = to.fullPath
      if (target > position + 1) {
        if (typeof forward !== 'string' || router.resolve(forward).name !== 'post-detail') return
        detail = forward
      }
      saved = {
        path: from.fullPath,
        detail,
        position,
        list: readList(root.value),
        expires: Date.now() + returnLifetime,
        owner,
        generation: favorites.currentListGeneration(),
        details,
      }
      expiry = setTimeout(clear, returnLifetime)
    })
  )
  return { details, restored: Boolean(restored) }
}
