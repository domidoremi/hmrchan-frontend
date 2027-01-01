import { onScopeDispose, provide, type InjectionKey, type Ref } from 'vue'
import type { Router } from 'vue-router'
import { subscribeAuthSessionScope } from '@/services/authSessionScope'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { publicIdKey } from '@/types/publicId'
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

function readList(root: HTMLElement | undefined) {
  const list = root?.querySelector<HTMLElement>('.archive-result-list')
  const selectedId = list?.querySelector<HTMLElement>('[data-select-post][aria-pressed="true"]')
    ?.dataset['selectPost']
  return list && selectedId ? { selectedId, scrollTop: list.scrollTop } : undefined
}

export function useExploreReturnState(
  router: Router,
  root: Ref<HTMLElement | undefined>,
  readFeed: () => ExploreFeed
): ExploreFeed | undefined {
  const history = router.options.history
  let sourcePosition = history.state['position']
  const snapshot = saved
  clear()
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
        sourcePosition = position
        return
      }
      // Back can lead to a detail with the same list URL, and replace() can leave
      // the detail's back URL stale. Only save on a one-entry move forward.
      const id = to.params['id']
      if (
        to.name !== 'post-detail' ||
        typeof id !== 'string' ||
        current !== to.fullPath ||
        typeof sourcePosition !== 'number' ||
        position !== sourcePosition + 1
      )
        return
      if (import.meta.env.DEV && from.query['journal-fixture'] === 'reference') return
      const feed = readFeed()
      if (!feed.posts.length || feed.generation !== generation) return
      saved = {
        path: from.fullPath,
        detail: to.fullPath,
        // A second detail can invalidate another result before Back reaches the list.
        unsubscribe: subscribePostEntityInvalidation((key) => {
          if (publicIdKey(id) === key || includesPost(feed, key)) clear()
        }),
        position: sourcePosition,
        expires: Date.now() + lifetime,
        feed,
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
