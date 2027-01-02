import { inject } from 'vue'
import {
  matchedRouteKey,
  onBeforeRouteLeave,
  type RouteLocationNormalized,
  type RouteLocationRaw,
  type Router,
} from 'vue-router'

type Link = { path: string; canLeave: () => boolean; target?: RouteLocationNormalized }
const dialogLinks = new WeakMap<RouteLocationNormalized, Link>()

export function canFollowDialogLink(to: RouteLocationNormalized) {
  return dialogLinks.get(to)?.canLeave() ?? true
}

export function canCloseDialog(dialog: HTMLDialogElement | null) {
  return (
    !dialog?.open || dialog.dispatchEvent(new Event('journalbeforeclose', { cancelable: true }))
  )
}

export function useDialogLink(router: Router) {
  const pending = new Set<Link>()
  // Capture the exact navigation before asynchronous global guards and lazy view imports.
  // History traversal or another click can open the same URL while that first push is waiting.
  if (inject(matchedRouteKey, null)) {
    onBeforeRouteLeave((to) => {
      for (const link of pending) {
        if (link.path !== to.fullPath) continue
        pending.delete(link)
        link.target = to
        dialogLinks.set(to, link)
        break
      }
    })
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
