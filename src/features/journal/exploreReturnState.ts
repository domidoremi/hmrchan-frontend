import { onScopeDispose, provide, type InjectionKey, type Ref } from 'vue'
import type { Router } from 'vue-router'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { isUuidV7String, matchesPublicId, publicIdKey } from '@/types/publicId'
import { subscribePostEntityInvalidation } from '@/utils/cache/postEntityRefresh'
import type { JournalPost } from './models'

export type ExploreFeed = {
  generation: symbol
  posts: JournalPost[]
  cursor: string | null
  cursors: Set<string>
  failed: boolean
}

type ListPosition = { selectedId: string; scrollTop: number }
export const exploreListPositionKey: InjectionKey<ListPosition> = Symbol('explore-list-position')

type ExploreReturn = {
  path: string
  detail: string
  unsubscribe: () => void
  position: number
  expires: number
  feed: ExploreFeed
  order: string[]
  list: ListPosition | undefined
}

// Only the last Explore → post transition can be resumed. Never put results in history.
const lifetime = 5 * 60 * 1000
let saved: ExploreReturn | undefined
let expiry: ReturnType<typeof setTimeout> | undefined
let generation = Symbol()
export function currentExploreGeneration() {
  return generation
}
function clear() {
  saved?.unsubscribe()
  saved = undefined
  clearTimeout(expiry)
  expiry = undefined
}
function invalidate() {
  generation = Symbol()
  clear()
}
subscribeAuthSessionScope(invalidate)
registerPrivateSessionReset(invalidate)

function includesPost(feed: ExploreFeed, key: string) {
  return feed.posts.some((post) => publicIdKey(post.id) === key)
}

// Only the originating history position travels with a detail. A marked entry without
// a live list must stop here, not borrow a previous search or author's reading order.
export function explorePostNavigation(router: Router, id: string) {
  const { exploreFrom, position } = router.options.history.state
  if (typeof exploreFrom !== 'number') return undefined
  if (
    !saved ||
    saved.position !== exploreFrom ||
    typeof position !== 'number' ||
    position <= exploreFrom ||
    saved.expires <= Date.now()
  )
    return null
  const ids = saved.order
  const index = ids.findIndex((item) => matchesPublicId(item, id))
  return index < 0 ? null : { ids, index, state: { exploreFrom } }
}

function readList(root: HTMLElement | undefined) {
  const list = root?.querySelector<HTMLElement>('.archive-result-list')
  const selectedId = list?.querySelector<HTMLElement>('[data-select-post][aria-pressed="true"]')
    ?.dataset['selectPost']
  return list && selectedId ? { selectedId, scrollTop: list.scrollTop } : undefined
}

export function useExploreReturnState(
  router: Router,
  root: Ref<HTMLElement | undefined>,
  readFeed: () => ExploreFeed,
  visiblePosts: () => JournalPost[]
): ExploreFeed | undefined {
  const history = router.options.history
  let source = history.state
  const snapshot = saved
  clear()
  // afterEach sees the destination query, so read the filtered order before leaving.
  let order: string[] = []
  onScopeDispose(
    router.beforeResolve((to, from) => {
      if (from.name === 'explore' && to.name === 'post-detail')
        order = visiblePosts()
          .map((post) => post.id)
          .filter(isUuidV7String)
    })
  )
  // A preview can discover that a card is unavailable before we leave the list.
  onScopeDispose(
    subscribePostEntityInvalidation((key) => {
      if (includesPost(readFeed(), key)) invalidate()
    })
  )
  onScopeDispose(
    router.afterEach((to, from, failure) => {
      if (failure || from.name !== 'explore') return
      const { current, position } = history.state
      if (to.name === 'explore') {
        source = history.state
        return
      }
      // Back can lead to a detail with the same list URL. Only resume forward trips.
      const { position: sourcePosition, forward } = source
      const id = to.params['id']
      if (
        to.name !== 'post-detail' ||
        typeof id !== 'string' ||
        current !== to.fullPath ||
        typeof sourcePosition !== 'number' ||
        typeof position !== 'number' ||
        position <= sourcePosition
      )
        return
      if (import.meta.env.DEV && from.query['journal-fixture'] === 'reference') return
      const feed = readFeed()
      if (!feed.posts.length || feed.generation !== generation) return
      const linked =
        history.state['exploreFrom'] === sourcePosition &&
        order.some((item) => matchesPublicId(item, id))
      // A history-menu jump can skip the first detail. Back to the list still
      // points to that first detail, which must belong to the same filtered feed.
      let detail = to.fullPath
      if (position > sourcePosition + 1) {
        if (!linked || typeof forward !== 'string') return
        const entry = router.resolve(forward)
        if (
          entry.name !== 'post-detail' ||
          !order.some((item) => matchesPublicId(item, entry.params['id']))
        )
          return
        detail = forward
      }
      saved = {
        path: from.fullPath,
        detail,
        // A second detail can invalidate another result before Back reaches the list.
        unsubscribe: subscribePostEntityInvalidation((key) => {
          if (publicIdKey(id) === key || includesPost(feed, key)) clear()
        }),
        position: sourcePosition,
        expires: Date.now() + lifetime,
        feed,
        order: linked ? order : [],
        list: readList(root.value),
      }
      expiry = setTimeout(clear, lifetime)
    })
  )
  if (
    snapshot &&
    snapshot.expires > Date.now() &&
    snapshot.path === router.currentRoute.value.fullPath &&
    snapshot.path === history.state['current'] &&
    snapshot.position === history.state['position'] &&
    snapshot.detail === history.state['forward']
  ) {
    if (snapshot.list) provide(exploreListPositionKey, snapshot.list)
    return snapshot.feed
  }
  return undefined
}
