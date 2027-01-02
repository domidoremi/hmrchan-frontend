import { nextTick } from 'vue'
import type { RouteLocationNormalizedLoaded, RouteMeta } from 'vue-router'
import { matchesPublicId } from '@/types/publicId'

// Router creates a fresh meta object per navigation, even when revisiting the same URL.
// Either the push or the detail can finish first. Keep neither a URL nor a global "last click".
const visits = new WeakMap<RouteMeta, (() => void) | 'ready'>()

export function whenNotificationOpens(
  route: RouteLocationNormalizedLoaded,
  acknowledge: () => void
) {
  if (
    (route.name === 'post-detail' || route.name === 'discussion-detail') &&
    visits.get(route.meta) !== 'ready'
  ) {
    visits.set(route.meta, acknowledge)
    return
  }
  acknowledge()
}

export async function notificationDetailReady(
  route: RouteLocationNormalizedLoaded,
  page: 'post-detail' | 'discussion-detail',
  id: string,
  signal: AbortSignal
) {
  const visit = route.meta
  await nextTick()
  if (
    signal.aborted ||
    route.meta !== visit ||
    route.name !== page ||
    !matchesPublicId(route.params['id'], id)
  )
    return
  const pending = visits.get(visit)
  visits.set(visit, 'ready')
  if (typeof pending === 'function') pending()
}
