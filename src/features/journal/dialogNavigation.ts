import { inject, onScopeDispose } from 'vue'
import {
  matchedRouteKey,
  onBeforeRouteLeave,
  type RouteLocationNormalized,
  type RouteLocationRaw,
  type Router,
} from 'vue-router'

type Link = { path: string; canLeave: () => boolean; target?: RouteLocationNormalized }
const dialogLinks = new WeakMap<RouteLocationNormalized, Link>()
const shellCaptures = new WeakMap<Router, (to: RouteLocationNormalized) => void>()

// The shell is outside RouterView. Bind its link to the exact navigation before
// asynchronous guards can let a second visit to the same address overtake it.
export function registerDialogNavigation(router: Router) {
  router.beforeEach((to) => shellCaptures.get(router)?.(to))
}

export function canFollowDialogLink(to: RouteLocationNormalized) {
  return dialogLinks.get(to)?.canLeave() ?? true
}

export function canCloseDialog(dialog: HTMLDialogElement | null) {
  return (
    !dialog?.open || dialog.dispatchEvent(new Event('journalbeforeclose', { cancelable: true }))
  )
}

export function useDialogLink(router: Router, owner: 'page' | 'shell' = 'page') {
  const pending = new Set<Link>()
  // Capture the exact navigation before lazy view imports.
  // History traversal or another click can open the same URL while that first push is waiting.
  function capture(to: RouteLocationNormalized) {
    for (const link of pending) {
      if (link.path !== to.fullPath) continue
      pending.delete(link)
      link.target = to
      dialogLinks.set(to, link)
      break
    }
  }
  if (owner === 'shell') {
    shellCaptures.set(router, capture)
    onScopeDispose(() => shellCaptures.delete(router))
  } else if (inject(matchedRouteKey, null)) {
    onBeforeRouteLeave(capture)
  }
  return async (target: RouteLocationRaw, canLeave: () => boolean) => {
    const link: Link = { path: router.resolve(target).fullPath, canLeave }
    pending.add(link)
    try {
      return await router.push(target)
    } finally {
      pending.delete(link)
      if (link.target) dialogLinks.delete(link.target)
    }
  }
}
